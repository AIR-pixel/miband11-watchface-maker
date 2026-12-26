import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  CircleX,
  Copy,
  Download,
  FileCode2,
  FileSearch,
  FolderOpen,
  HardDrive,
  Images,
  Info,
  Layers,
  Lightbulb,
  LoaderCircle,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  UploadCloud,
  WandSparkles,
  X,
} from 'lucide-react';
import { SCREEN_HEIGHT, SCREEN_WIDTH } from '../domain/constants';
import { createWallpaperFromAsset, makeId } from '../domain/defaults';
import { formatBytes, formatMegabytes } from '../domain/size';
import type { MediaAsset, Wallpaper } from '../domain/types';
import {
  analyzeFace,
  DIAGNOSIS_CATEGORY_LABELS,
  type DiagnosisCategory,
  type FaceAnalysisReport,
  type FaceDiagnosisItem,
  type FrameAnalysis,
} from '../inspect/faceAnalyzer';
import { splitLuaLines, tokenizeLuaLine } from '../inspect/luaHighlight';
import { buildSampleFace } from '../inspect/sampleFace';
import type { DecodedGif } from '../media/gif';
import { importFiles } from '../media/importMedia';
import { primeGifCache } from '../media/mediaCache';
import { makeThumbnailDataUrl } from '../media/thumbnails';
import { useToast } from '../state/ToastContext';
import { useWorkshop } from '../state/WorkshopContext';

export interface FaceInspectInput {
  bytes: Uint8Array;
  fileName: string;
  source: 'export' | 'file' | 'sample';
  id: number;
}

interface FaceInspectorProps {
  active: boolean;
  hidden: boolean;
  input: FaceInspectInput | null;
  onInputChange: (input: FaceInspectInput) => void;
  onBackToWorkshop: () => void;
}

const CATEGORY_ORDER: DiagnosisCategory[] = ['container', 'budget', 'media', 'lua'];

const CATEGORY_ICONS: Record<DiagnosisCategory, typeof ShieldCheck> = {
  container: ShieldCheck,
  budget: HardDrive,
  media: Images,
  lua: FileCode2,
};

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function baseName(name: string): string {
  return name.split('/').pop() ?? name;
}

function scoreColor(score: number): string {
  if (score >= 90) return '#1e9e77';
  if (score >= 70) return '#d89325';
  return '#d94b3f';
}

function sourceLabel(source: FaceInspectInput['source']): string {
  if (source === 'export') return '来自工坊导出';
  if (source === 'sample') return '内置示例';
  return '本地文件';
}

/** 外部无法识别帧率时，回导帧序列的默认播放帧率。 */
const FALLBACK_SEQUENCE_FPS = 8;

/** 从本工具生成的 Lua 中静态读取 FPS 配置（不执行脚本）。 */
function readGeneratedFps(lua: string | null): number | null {
  if (!lua) return null;
  const match = /^\s*local\s+FPS\s*=\s*(\d+)\s*$/m.exec(lua);
  if (!match) return null;
  const fps = Number(match[1]);
  return Number.isInteger(fps) && fps >= 1 && fps <= 60 ? fps : null;
}

function frameToFile(frame: FrameAnalysis): File {
  const mime = frame.kind === 'png' ? 'image/png' : 'image/jpeg';
  return new File([toArrayBuffer(frame.data)], baseName(frame.name), { type: mime });
}

function loadFrameCanvas(frame: FrameAnalysis): Promise<HTMLCanvasElement | null> {
  return new Promise((resolve) => {
    const mime = frame.kind === 'png' ? 'image/png' : 'image/jpeg';
    const url = URL.createObjectURL(new Blob([toArrayBuffer(frame.data)], { type: mime }));
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const width = img.naturalWidth || frame.width || SCREEN_WIDTH;
      const height = img.naturalHeight || frame.height || SCREEN_HEIGHT;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

/** 把同一壁纸组的多帧图像合并为一张动态帧序列壁纸（复用 GIF 动图预览与导出管线）。 */
async function buildSequenceWallpaper(
  frames: FrameAnalysis[],
  name: string,
  fps: number,
): Promise<{ wallpaper: Wallpaper; failed: number } | null> {
  const loaded: Array<{ frame: FrameAnalysis; canvas: HTMLCanvasElement }> = [];
  let failed = 0;
  for (const frame of frames) {
    const canvas = await loadFrameCanvas(frame);
    if (canvas) loaded.push({ frame, canvas });
    else failed += 1;
  }
  if (loaded.length < 2) return null;

  const width = loaded[0].canvas.width;
  const height = loaded[0].canvas.height;
  const safeFps = Math.min(60, Math.max(1, Math.round(fps)));
  const gifFrames = loaded.map(({ canvas }, index) => ({
    canvas,
    start: index / safeFps,
    end: (index + 1) / safeFps,
  }));
  const duration = loaded.length / safeFps;
  const decoded: DecodedGif = { width, height, frames: gifFrames, duration };

  const first = loaded[0].frame;
  const firstMime = first.kind === 'png' ? 'image/png' : 'image/jpeg';
  const url = URL.createObjectURL(new Blob([toArrayBuffer(first.data)], { type: firstMime }));
  primeGifCache(url, decoded);

  const thumbnail = makeThumbnailDataUrl(loaded[0].canvas, width, height);
  const asset: MediaAsset = {
    id: makeId('asset'),
    name,
    kind: 'gif',
    mime: 'image/gif',
    size: loaded.reduce((sum, item) => sum + item.frame.bytes, 0),
    url,
    width,
    height,
    duration,
  };
  const wallpaper = createWallpaperFromAsset(asset, thumbnail);
  return {
    wallpaper: {
      ...wallpaper,
      trimStart: 0,
      trimDuration: Math.max(0.1, duration),
    },
    failed,
  };
}

function fallbackCopy(text: string): boolean {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(textarea);
  return ok;
}

function TailPreviewCanvas({
  rgba,
  width,
  height,
}: {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.width = width;
    canvas.height = height;
    const imageData = new ImageData(new Uint8ClampedArray(rgba), width, height);
    ctx.putImageData(imageData, 0, 0);
  }, [rgba, width, height]);

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      className="inspector-preview-canvas"
      data-testid="inspector-preview-canvas"
      aria-label={`尾部 ${width}×${height} BGRA8888 预览位图`}
    />
  );
}

function DiagnosisRow({ item }: { item: FaceDiagnosisItem }) {
  return (
    <div className={`diag-item is-${item.status}`} data-testid={`diag-${item.id}`}>
      <span className="diag-icon" aria-hidden="true">
        {item.status === 'pass' && <CheckCircle2 size={14} />}
        {item.status === 'warn' && <AlertTriangle size={14} />}
        {item.status === 'fail' && <CircleX size={14} />}
      </span>
      <div className="diag-copy">
        <strong>{item.label}</strong>
        <span>{item.detail}</span>
        {item.status !== 'pass' && item.suggestion && (
          <p className="diag-fix">
            <Lightbulb size={11} aria-hidden="true" />
            <span>{item.suggestion}</span>
          </p>
        )}
      </div>
    </div>
  );
}

export function FaceInspector({
  active,
  hidden,
  input,
  onInputChange,
  onBackToWorkshop,
}: FaceInspectorProps) {
  const { dispatch } = useWorkshop();
  const { notify } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [sampleBusy, setSampleBusy] = useState(false);
  const [importingFrames, setImportingFrames] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [lightboxFrame, setLightboxFrame] = useState<FrameAnalysis | null>(null);
  const [frameUrls, setFrameUrls] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState(false);

  const analysis = useMemo<FaceAnalysisReport | null>(() => {
    if (!input) return null;
    try {
      return analyzeFace(input.bytes);
    } catch {
      // 不可信外部文件解析异常时隔离错误，避免整个体检页面白屏。
      return null;
    }
  }, [input]);

  const containerValid = useMemo(() => {
    if (!analysis) return false;
    const checks = new Map(analysis.inspection.checks.map((check) => [check.id, check]));
    return Boolean(checks.get('magic')?.ok && checks.get('header')?.ok);
  }, [analysis]);

  const luaLines = useMemo(
    () => (analysis?.lua.content ? splitLuaLines(analysis.lua.content) : []),
    [analysis],
  );

  // 为每个可解码图像帧创建本地 Blob URL，卸载或切换文件时统一释放。
  useEffect(() => {
    if (!analysis) {
      setFrameUrls({});
      return;
    }
    const map: Record<string, string> = {};
    for (const frame of analysis.frames) {
      if (frame.problem) continue;
      const blob = new Blob([toArrayBuffer(frame.data)], {
        type: frame.kind === 'png' ? 'image/png' : 'image/jpeg',
      });
      map[frame.name] = URL.createObjectURL(blob);
    }
    setFrameUrls(map);
    return () => {
      Object.values(map).forEach((url) => URL.revokeObjectURL(url));
    };
  }, [analysis]);

  useEffect(() => {
    setLightboxFrame(null);
    setCopied(false);
  }, [input?.id]);

  useEffect(() => {
    if (!lightboxFrame) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setLightboxFrame(null);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [lightboxFrame]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const loadFile = useCallback(
    async (file: File) => {
      if (!/\.face$/i.test(file.name)) {
        notify('仅支持 .face 表盘文件，请重新选择', 'error');
        return;
      }
      if (file.size <= 0) {
        notify('文件内容为空，请检查后重试', 'error');
        return;
      }
      if (file.size > 64 * 1024 * 1024) {
        notify('文件超过 64 MB，可能不是标准表盘包', 'error');
        return;
      }
      try {
        const buffer = await file.arrayBuffer();
        onInputChange({
          bytes: new Uint8Array(buffer),
          fileName: file.name,
          source: 'file',
          id: Date.now(),
        });
        notify(`已载入 ${file.name}，体检与拆包均在本地完成`, 'success');
      } catch {
        notify('读取文件失败，请重试', 'error');
      }
    },
    [notify, onInputChange],
  );

  // 体检器激活时，窗口任意位置拖入 .face 即可直接解析。
  useEffect(() => {
    if (!active) return;
    let depth = 0;
    const hasFiles = (event: DragEvent | globalThis.DragEvent) =>
      Array.from(event.dataTransfer?.types ?? []).includes('Files');

    const handleEnter = (event: globalThis.DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth += 1;
      setDragOver(true);
    };
    const handleOver = (event: globalThis.DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const handleLeave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragOver(false);
    };
    const handleDrop = (event: globalThis.DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragOver(false);
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length) void loadFile(files[0]);
    };

    window.addEventListener('dragenter', handleEnter);
    window.addEventListener('dragover', handleOver);
    window.addEventListener('dragleave', handleLeave);
    window.addEventListener('drop', handleDrop);
    return () => {
      window.removeEventListener('dragenter', handleEnter);
      window.removeEventListener('dragover', handleOver);
      window.removeEventListener('dragleave', handleLeave);
      window.removeEventListener('drop', handleDrop);
      setDragOver(false);
    };
  }, [active, loadFile]);

  const openPicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleSample = useCallback(async () => {
    if (sampleBusy) return;
    setSampleBusy(true);
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 30));
      const sample = await buildSampleFace();
      onInputChange({
        bytes: sample.bytes,
        fileName: sample.fileName,
        source: 'sample',
        id: Date.now(),
      });
      notify(
        `已生成内置示例 .face（${sample.wallpaperCount} 张壁纸 · ${sample.totalFrames} 帧），可直接体验体检与拆包`,
        'success',
      );
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      notify(`生成示例 .face 失败：${message}`, 'error');
    } finally {
      setSampleBusy(false);
    }
  }, [notify, onInputChange, sampleBusy]);

  const handleImportFrames = useCallback(
    async (targets?: FrameAnalysis[]) => {
      if (!analysis || importingFrames) return;
      const isImageFrame = (frame: FrameAnalysis) =>
        (frame.kind === 'jpeg' || frame.kind === 'png') && !frame.problem;
      const hasTargets = Boolean(targets);
      const list = (targets ?? analysis.frames).filter(isImageFrame);
      if (!list.length) {
        notify('没有可导入工坊的图像帧', 'error');
        return;
      }
      setImportingFrames(true);
      try {
        await new Promise((resolve) => window.setTimeout(resolve, 20));
        const wallpapers: Wallpaper[] = [];
        const errors: string[] = [];

        if (hasTargets) {
          const result = await importFiles(list.map(frameToFile));
          wallpapers.push(...result.wallpapers);
          errors.push(...result.errors);
        } else {
          const detectedFps = readGeneratedFps(analysis.lua.content) ?? FALLBACK_SEQUENCE_FPS;
          for (const group of analysis.groups) {
            const imageFrames = group.frames.filter(isImageFrame);
            if (!imageFrames.length) continue;
            if (imageFrames.length === 1) {
              const result = await importFiles([frameToFile(imageFrames[0])]);
              wallpapers.push(...result.wallpapers);
              errors.push(...result.errors);
              continue;
            }
            const sequence = await buildSequenceWallpaper(
              imageFrames,
              `${group.label}.gif`,
              detectedFps,
            );
            if (sequence) {
              wallpapers.push(sequence.wallpaper);
              if (sequence.failed > 0) {
                errors.push(`${group.label}：有 ${sequence.failed} 帧解码失败，已跳过`);
              }
            } else {
              const result = await importFiles(imageFrames.map(frameToFile));
              wallpapers.push(...result.wallpapers);
              errors.push(...result.errors);
            }
          }
        }

        if (wallpapers.length > 0) {
          dispatch({ type: 'addWallpapers', wallpapers });
          notify(
            `已把 ${wallpapers.length} 张壁纸导入创作工坊（动态壁纸已保留帧序列预览）`,
            'success',
          );
          setLightboxFrame(null);
          onBackToWorkshop();
        }
        errors.forEach((message) => notify(message, 'error'));
      } catch {
        notify('导入图像帧失败，请重试', 'error');
      } finally {
        setImportingFrames(false);
      }
    },
    [analysis, dispatch, importingFrames, notify, onBackToWorkshop],
  );

  const handleDownloadFrame = useCallback(
    (frame: FrameAnalysis) => {
      let url = frameUrls[frame.name];
      let temporary = false;
      if (!url) {
        const blob = new Blob([toArrayBuffer(frame.data)], {
          type: frame.kind === 'png' ? 'image/png' : 'image/jpeg',
        });
        url = URL.createObjectURL(blob);
        temporary = true;
      }
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = baseName(frame.name);
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      if (temporary) {
        window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      }
      notify(`已开始下载 ${baseName(frame.name)}`, 'success');
    },
    [frameUrls, notify],
  );

  const handleCopyLua = useCallback(async () => {
    const content = analysis?.lua.content;
    if (!content) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(content);
      } else if (!fallbackCopy(content)) {
        throw new Error('copy failed');
      }
      setCopied(true);
      notify('已复制 lua/main.lua 脚本', 'success');
    } catch {
      if (fallbackCopy(content)) {
        setCopied(true);
        notify('已复制 lua/main.lua 脚本', 'success');
      } else {
        notify('复制失败，请手动选择脚本内容复制', 'error');
      }
    }
  }, [analysis, notify]);

  const invalidContainer = Boolean(analysis && analysis.validity === 'invalid');
  const ringStyle = analysis
    ? ({
        '--score': invalidContainer ? '0' : `${analysis.score}`,
        '--score-color': scoreColor(invalidContainer ? 0 : analysis.score),
      } as CSSProperties)
    : undefined;

  return (
    <main className="inspector-workspace" hidden={hidden} aria-label=".face 表盘体检与拆包">
      <input
        ref={fileInputRef}
        type="file"
        accept=".face"
        className="visually-hidden"
        data-testid="face-file-input"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void loadFile(file);
        }}
      />

      {!analysis ? (
        <section className="inspector-empty" data-testid="inspector-empty">
          <span className="inspector-empty-art" aria-hidden="true">
            <Stethoscope size={30} />
          </span>
          <div className="inspector-empty-copy">
            <span className="inspector-eyebrow">纯本地解析 · 零上传 · 页面加载后本地处理</span>
            <h1>.face 表盘体检与拆包</h1>
            <p>
              把任意小米手环 11 <strong>.face</strong> 文件拖进来，立刻得到静态兼容性检查、
              体积预算拆解、容器协议检查、4:4:4 采样检测，并拆出预览位图、帧图与 Lua
              脚本。
            </p>
          </div>
          <div className="inspector-empty-tags">
            <span>容器协议合规</span>
            <span>3.5 MB 体积预算</span>
            <span>JPEG 4:4:4 检测</span>
            <span>BGRA 预览 / 帧画廊 / Lua 查看</span>
          </div>
          <div className="inspector-empty-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={openPicker}
              data-testid="pick-face-button"
            >
              <FolderOpen size={16} aria-hidden="true" />
              选择 .face 文件
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void handleSample()}
              disabled={sampleBusy}
              data-testid="sample-face-button"
            >
              {sampleBusy ? (
                <LoaderCircle size={16} className="spin" aria-hidden="true" />
              ) : (
                <Sparkles size={16} aria-hidden="true" />
              )}
              {sampleBusy ? '正在生成示例…' : '载入内置示例 .face 体验'}
            </button>
          </div>
          <div className="inspector-empty-foot">
            <span>
              <UploadCloud size={14} aria-hidden="true" />
              也可以把 .face 文件直接拖到窗口任意位置
            </span>
            <span>
              <ShieldCheck size={14} aria-hidden="true" />
              纯本地解析 · 零上传 · 本地处理
            </span>
          </div>
        </section>
      ) : (
        <>
          <div className="inspector-toolbar">
            <div className="inspector-file">
              <span className="inspector-file-icon" aria-hidden="true">
                <FileSearch size={18} />
              </span>
              <div className="inspector-file-copy">
                <div className="inspector-file-name-row">
                  <strong title={input?.fileName}>{input?.fileName ?? '未命名.face'}</strong>
                  <span className="inspector-source-chip">
                    {input ? sourceLabel(input.source) : ''}
                  </span>
                </div>
                <span className="inspector-file-meta">
                  {formatBytes(analysis.budget.totalBytes)}（
                  {analysis.budget.totalBytes.toLocaleString('en-US')} B） ·{' '}
                  {containerValid
                    ? `${analysis.inspection.fileCount} 个文件 · ID ${analysis.inspection.faceId || '—'}`
                    : '-- / 无效容器'}
                </span>
              </div>
            </div>
            <div className="inspector-toolbar-actions">
              <button type="button" className="btn btn-secondary btn-sm" onClick={openPicker}>
                <FolderOpen size={14} aria-hidden="true" />
                更换文件
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void handleSample()}
                disabled={sampleBusy}
                data-testid="sample-face-toolbar"
              >
                {sampleBusy ? (
                  <LoaderCircle size={14} className="spin" aria-hidden="true" />
                ) : (
                  <Sparkles size={14} aria-hidden="true" />
                )}
                {sampleBusy ? '生成中…' : '载入示例'}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void handleImportFrames()}
                disabled={importingFrames || invalidContainer || analysis.frames.length === 0}
                data-testid="import-frames-button"
              >
                {importingFrames ? (
                  <LoaderCircle size={14} className="spin" aria-hidden="true" />
                ) : (
                  <WandSparkles size={14} aria-hidden="true" />
                )}
                {importingFrames ? '正在导入帧…' : '导入帧到创作工坊二次编辑'}
              </button>
            </div>
          </div>

          <div className="inspector-layout">
            <aside className="inspector-side">
              <section className="inspector-preview-card">
                <div className="face-card-head">
                  <div className="face-card-title">
                    <span className="section-icon section-icon-dark" aria-hidden="true">
                      <Images size={14} />
                    </span>
                    <strong>尾部预览位图</strong>
                  </div>
                  <span className="inspector-mini-chip">212×520 · BGRA8888</span>
                </div>
                <div className="inspector-watch-stage">
                  <div className="inspector-watch">
                    {analysis.tailPreview.ok && analysis.tailPreview.rgba ? (
                      <TailPreviewCanvas
                        rgba={analysis.tailPreview.rgba}
                        width={analysis.tailPreview.width}
                        height={analysis.tailPreview.height}
                      />
                    ) : (
                      <div className="inspector-preview-broken">
                        <AlertTriangle size={20} aria-hidden="true" />
                        <span>尾部预览位图不可用</span>
                      </div>
                    )}
                    <span className="inspector-watch-glare" aria-hidden="true" />
                  </div>
                  <div className="inspector-watch-note">
                    <strong>从 .face 尾部真实解包</strong>
                    <span>BGRA → RGBA 逐像素还原，非重新渲染</span>
                  </div>
                </div>
                <dl className="inspector-meta">
                  <div>
                    <dt>表盘 ID</dt>
                    <dd title={containerValid ? analysis.inspection.faceId : '无效容器'}>
                      {containerValid ? analysis.inspection.faceId || '—' : '--'}
                    </dd>
                  </div>
                  <div>
                    <dt>Title</dt>
                    <dd title={containerValid ? analysis.inspection.title : '无效容器'}>
                      {containerValid ? analysis.inspection.title || '—' : '--'}
                    </dd>
                  </div>
                  <div>
                    <dt>文件总数</dt>
                    <dd>{containerValid ? `${analysis.inspection.fileCount} 个` : '--'}</dd>
                  </div>
                  <div>
                    <dt>data_end</dt>
                    <dd>
                      {containerValid
                        ? `${analysis.inspection.dataEnd.toLocaleString('en-US')} B`
                        : '--'}
                    </dd>
                  </div>
                </dl>
              </section>

              {invalidContainer ? (
                <section className="inspector-budget-card" data-testid="inspector-budget">
                  <div className="face-card-head">
                    <div className="face-card-title">
                      <span className="section-icon" aria-hidden="true">
                        <HardDrive size={14} />
                      </span>
                      <strong>体积预算诊断</strong>
                    </div>
                    <span className="storage-pill pill-over">
                      <i aria-hidden="true" />
                      无效容器
                    </span>
                  </div>
                  <p className="inspector-budget-note">
                    文件头或 Magic 校验失败，不评估体积预算；请更换有效的 .face 文件。
                  </p>
                </section>
              ) : (
              <section
                className={`inspector-budget-card status-${analysis.budget.status}`}
                data-testid="inspector-budget"
              >
                <div className="face-card-head">
                  <div className="face-card-title">
                    <span className="section-icon" aria-hidden="true">
                      <HardDrive size={14} />
                    </span>
                    <strong>体积预算诊断</strong>
                  </div>
                  <span className={`storage-pill pill-${analysis.budget.status}`}>
                    <i aria-hidden="true" />
                    {analysis.budget.status === 'over'
                      ? '超出预算'
                      : analysis.budget.status === 'near'
                        ? '接近上限'
                        : '预算充足'}
                  </span>
                </div>
                <div className="inspector-budget-total">
                  <strong>{formatMegabytes(analysis.budget.totalBytes)}</strong>
                  <span>/ {formatMegabytes(analysis.budget.budgetBytes)} 建议上限</span>
                </div>
                <div className="inspector-budget-margin">
                  {analysis.budget.status === 'over' ? (
                    <span className="is-over">
                      超出 3.5 MB 上限 {formatBytes(analysis.budget.overflowBytes)}（
                      {analysis.budget.overflowBytes.toLocaleString('en-US')} B）
                    </span>
                  ) : (
                    <span>
                      距离 3.5 MB 上限还有 {formatBytes(analysis.budget.marginBytes)} 余量（
                      {analysis.budget.marginBytes.toLocaleString('en-US')} B）
                    </span>
                  )}
                </div>
                <div
                  className={`storage-bar inspector-budget-bar ${analysis.budget.status === 'over' ? 'is-over' : ''}`}
                  role="progressbar"
                  aria-label=".face 体积构成"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.min(999, Math.round(analysis.budget.percentOfBudget))}
                >
                  {analysis.budget.segments.map((segment) => (
                    <div
                      key={segment.id}
                      className={`storage-seg budget-seg-${segment.id}`}
                      style={{ width: `${Math.min(100, segment.percentOfBudget)}%` }}
                      title={`${segment.label} ${formatBytes(segment.bytes)}（${segment.bytes.toLocaleString('en-US')} B）`}
                    />
                  ))}
                  {analysis.budget.status === 'over' && (
                    <div className="storage-overflow" aria-hidden="true" />
                  )}
                </div>
                <div className="budget-legend">
                  {analysis.budget.segments.map((segment) => (
                    <div key={segment.id} className="budget-legend-row">
                      <i className={`legend-dot budget-dot-${segment.id}`} aria-hidden="true" />
                      <span className="budget-legend-label">{segment.label}</span>
                      <span className="budget-legend-bytes">
                        {segment.bytes.toLocaleString('en-US')} B
                      </span>
                      <span className="budget-legend-pct">
                        {segment.percentOfTotal.toFixed(1)}%
                      </span>
                    </div>
                  ))}
                </div>
                <p className="inspector-budget-note">
                  占比按总大小计算；堆叠条按 3.5 MB 建议上限刻度绘制。
                </p>
              </section>
              )}
            </aside>

            <div className="inspector-main">
              <section
                className={`inspector-score-card grade-${analysis.grade}`}
                data-testid="inspector-score-card"
              >
                <div className="score-ring" style={ringStyle}>
                  <div className="score-ring-inner">
                    <strong data-testid="inspector-score">
                      {invalidContainer ? '--' : analysis.score}
                    </strong>
                    <span>{invalidContainer ? '不评分' : '分'}</span>
                  </div>
                </div>
                <div className="score-copy">
                  <div className="score-title-row">
                    <span className={`grade-pill grade-${analysis.grade}`}>
                      {analysis.gradeLabel}
                    </span>
                    <span className={`score-verdict ${analysis.ok ? 'is-ok' : 'is-bad'}`}>
                      {analysis.ok ? (
                        <>
                          <CheckCircle2 size={13} aria-hidden="true" /> 体检通过
                        </>
                      ) : (
                        <>
                          <AlertTriangle size={13} aria-hidden="true" /> 存在异常
                        </>
                      )}
                    </span>
                  </div>
                  <p className="score-summary">{analysis.summary}</p>
                  <div className="score-stats">
                    <span className="score-stat stat-pass">
                      <CheckCircle2 size={12} aria-hidden="true" />
                      通过 {analysis.counts.pass}
                    </span>
                    <span className="score-stat stat-warn">
                      <AlertTriangle size={12} aria-hidden="true" />
                      警告 {analysis.counts.warn}
                    </span>
                    <span className="score-stat stat-fail">
                      <CircleX size={12} aria-hidden="true" />
                      异常 {analysis.counts.fail}
                    </span>
                  </div>
                </div>
              </section>

              <section className="face-card" data-testid="inspector-diagnostics">
                <div className="face-card-head">
                  <div className="face-card-title">
                    <span className="section-icon" aria-hidden="true">
                      <Stethoscope size={14} />
                    </span>
                    <strong>兼容性分项诊断（静态检查）</strong>
                  </div>
                  <span className="inspector-mini-chip">
                    共 {analysis.diagnostics.length} 项 · 异常 {analysis.counts.fail} · 警告{' '}
                    {analysis.counts.warn}
                  </span>
                </div>
                <div className="diag-groups">
                  {CATEGORY_ORDER.map((category) => {
                    const items = analysis.diagnostics.filter(
                      (item) => item.category === category,
                    );
                    if (!items.length) return null;
                    const Icon = CATEGORY_ICONS[category];
                    const passed = items.filter((item) => item.status === 'pass').length;
                    return (
                      <div className="diag-group" key={category}>
                        <div className="diag-group-head">
                          <span className="diag-group-name">
                            <Icon size={13} aria-hidden="true" />
                            {DIAGNOSIS_CATEGORY_LABELS[category]}
                          </span>
                          <span className="diag-group-count">
                            {passed}/{items.length} 通过
                          </span>
                        </div>
                        <div className="diag-grid">
                          {items.map((item) => (
                            <DiagnosisRow key={item.id} item={item} />
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="face-card" data-testid="inspector-gallery">
                <div className="face-card-head">
                  <div className="face-card-title">
                    <span className="section-icon" aria-hidden="true">
                      <Layers size={14} />
                    </span>
                    <strong>壁纸帧缩略图画廊</strong>
                  </div>
                  <span className="inspector-mini-chip">
                    {analysis.groups.length} 组壁纸 · {analysis.frames.length} 帧
                  </span>
                </div>
                {analysis.groups.length === 0 ? (
                  <div className="inspector-empty-inline">
                    <AlertTriangle size={16} aria-hidden="true" />
                    <span>未解包到可预览的图像帧，请先检查容器结构。</span>
                  </div>
                ) : (
                  <div className="gallery-groups">
                    {analysis.groups.map((group) => (
                      <div className="gallery-group" key={group.id}>
                        <div className="gallery-group-head">
                          <div className="gallery-group-title">
                            <strong>{group.label}</strong>
                            <span>
                              {group.frameCount} 帧 · {group.formatLabel || '未知格式'}
                            </span>
                          </div>
                          <span className="gallery-group-bytes">
                            {formatBytes(group.totalBytes)}
                          </span>
                        </div>
                        <div className="frame-grid">
                          {group.frames.map((frame) => {
                            const url = frameUrls[frame.name];
                            return (
                              <button
                                type="button"
                                key={frame.name}
                                className="frame-thumb"
                                onClick={() => setLightboxFrame(frame)}
                                title={`点击查看大图：${frame.name}`}
                                data-testid="frame-thumb"
                              >
                                <span className="frame-thumb-img">
                                  {url ? (
                                    <img src={url} alt={baseName(frame.name)} loading="lazy" />
                                  ) : (
                                    <AlertTriangle size={16} aria-hidden="true" />
                                  )}
                                  {frame.kind === 'jpeg' && frame.is444 === false && (
                                    <span className="frame-bad-tag">{frame.chroma ?? '非444'}</span>
                                  )}
                                </span>
                                <span className="frame-thumb-name" title={frame.name}>
                                  {baseName(frame.name)}
                                </span>
                                <span className="frame-thumb-meta">
                                  {frame.width && frame.height
                                    ? `${frame.width}×${frame.height}`
                                    : '无法解析'}{' '}
                                  · {frame.formatLabel}
                                </span>
                                <span
                                  className="frame-thumb-bytes"
                                  title={`${frame.bytes.toLocaleString('en-US')} B`}
                                >
                                  {formatBytes(frame.bytes)}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="face-card" data-testid="inspector-lua">
                <div className="face-card-head">
                  <div className="face-card-title">
                    <span className="section-icon" aria-hidden="true">
                      <FileCode2 size={14} />
                    </span>
                    <strong>lua/main.lua 脚本查看器</strong>
                    {analysis.lua.exists && (
                      <span className="inspector-mini-chip">
                        {analysis.lua.lineCount} 行 · {formatBytes(analysis.lua.bytes)}
                      </span>
                    )}
                  </div>
                  <div className="lua-head-actions">
                    {analysis.lua.exists && (
                      <span
                        className={`lua-hook-badge ${analysis.lua.hasScreenStateHook ? 'is-ok' : 'is-bad'}`}
                      >
                        {analysis.lua.hasScreenStateHook ? (
                          <>
                            <CheckCircle2 size={12} aria-hidden="true" />
                            已检测 ScreenStateChangedCB 声明（需真机验证）
                          </>
                        ) : (
                          <>
                            <AlertTriangle size={12} aria-hidden="true" />
                            缺少 ScreenStateChangedCB
                          </>
                        )}
                      </span>
                    )}
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void handleCopyLua()}
                      disabled={!analysis.lua.exists || !analysis.lua.content}
                      data-testid="copy-lua"
                    >
                      {copied ? (
                        <Check size={13} aria-hidden="true" />
                      ) : (
                        <Copy size={13} aria-hidden="true" />
                      )}
                      {copied ? '已复制' : '一键复制'}
                    </button>
                  </div>
                </div>
                {analysis.lua.exists && analysis.lua.content ? (
                  <div className="lua-code" role="region" aria-label="lua/main.lua 脚本内容">
                    {luaLines.map((line, index) => (
                      <div className="lua-line" key={index}>
                        <span className="lua-line-no" aria-hidden="true">
                          {index + 1}
                        </span>
                        <code className="lua-line-code">
                          {line.length === 0
                            ? '\u00a0'
                            : tokenizeLuaLine(line).map((token, tokenIndex) => (
                                <span
                                  key={tokenIndex}
                                  className={`lua-token lua-token-${token.kind}`}
                                >
                                  {token.text}
                                </span>
                              ))}
                        </code>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="inspector-empty-inline is-bad">
                    <AlertTriangle size={16} aria-hidden="true" />
                    <span>
                      容器中没有 <code>lua/main.lua</code>
                      ，设备端可能无法驱动帧序列与时间显示。请重新用工坊导出，或补入带{' '}
                      <code>ScreenStateChangedCB</code> 的入口脚本。
                    </span>
                  </div>
                )}
              </section>

              <div className="inspector-footnote">
                <Info size={13} aria-hidden="true" />
                <span>
                  体检标准：小米手环 11（212×520 / Vela OS）· .face 容器协议 · 建议体积 ≤ 3.5 MB ·
                  JPEG 4:4:4 · 全部解析在浏览器本地完成。
                </span>
              </div>
            </div>
          </div>
        </>
      )}

      {active && dragOver && (
        <div className="drop-overlay" aria-live="polite">
          <div className="drop-overlay-card">
            <span className="drop-overlay-icon">
              <UploadCloud size={30} aria-hidden="true" />
            </span>
            <strong>松手导入 .face 文件</strong>
            <span>.face 体检与拆包 · 纯本地解析，不会上传</span>
          </div>
        </div>
      )}

      {lightboxFrame && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setLightboxFrame(null);
          }}
        >
          <div
            className="modal-card frame-lightbox-card"
            role="dialog"
            aria-modal="true"
            aria-label={`帧预览 ${lightboxFrame.name}`}
            data-testid="frame-lightbox"
          >
            <button
              type="button"
              className="modal-close"
              onClick={() => setLightboxFrame(null)}
              aria-label="关闭大图预览"
            >
              <X size={18} aria-hidden="true" />
            </button>
            <div className="lightbox-layout">
              <div className="lightbox-preview">
                {frameUrls[lightboxFrame.name] ? (
                  <img src={frameUrls[lightboxFrame.name]} alt={lightboxFrame.name} />
                ) : (
                  <div className="lightbox-broken">
                    <AlertTriangle size={24} aria-hidden="true" />
                    <span>该帧无法解码预览</span>
                  </div>
                )}
              </div>
              <div className="lightbox-info">
                <div className="modal-eyebrow">单帧大图预览</div>
                <h3>{baseName(lightboxFrame.name)}</h3>
                <p className="lightbox-path">{lightboxFrame.name}</p>
                <dl className="lightbox-meta">
                  <div>
                    <dt>尺寸</dt>
                    <dd>
                      {lightboxFrame.width && lightboxFrame.height
                        ? `${lightboxFrame.width} × ${lightboxFrame.height}`
                        : '无法解析'}
                    </dd>
                  </div>
                  <div>
                    <dt>格式</dt>
                    <dd>{lightboxFrame.formatLabel}</dd>
                  </div>
                  {lightboxFrame.kind === 'jpeg' && (
                    <div>
                      <dt>色度采样</dt>
                      <dd>
                        {lightboxFrame.chroma ?? '未知'}
                        {lightboxFrame.is444
                          ? ' · 4:4:4 安全'
                          : ' · 真机渐变易糊色/偏色风险'}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt>体积</dt>
                    <dd>
                      {formatBytes(lightboxFrame.bytes)}（
                      {lightboxFrame.bytes.toLocaleString('en-US')} B）
                    </dd>
                  </div>
                  <div>
                    <dt>容器偏移</dt>
                    <dd>
                      {containerValid
                        ? `${lightboxFrame.offset.toLocaleString('en-US')} B · 项大小 ${lightboxFrame.size.toLocaleString('en-US')} B`
                        : '-- / 无效容器'}
                    </dd>
                  </div>
                </dl>
                {lightboxFrame.problem && (
                  <div className="lightbox-problem">
                    <AlertTriangle size={14} aria-hidden="true" />
                    <span>{lightboxFrame.problem}</span>
                  </div>
                )}
                <div className="lightbox-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => handleDownloadFrame(lightboxFrame)}
                    data-testid="download-frame"
                  >
                    <Download size={14} aria-hidden="true" />
                    下载此帧
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void handleImportFrames([lightboxFrame])}
                    disabled={importingFrames}
                  >
                    <WandSparkles size={14} aria-hidden="true" />
                    作为壁纸导入工坊
                  </button>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm lightbox-back"
                  onClick={() => {
                    setLightboxFrame(null);
                    onBackToWorkshop();
                  }}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  返回创作工坊
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
