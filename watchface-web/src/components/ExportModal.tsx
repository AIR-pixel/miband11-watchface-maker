import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  HardDrive,
  LoaderCircle,
  PackageOpen,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  X,
} from 'lucide-react';
import {
  BUDGET_BYTES,
  FIXED_OVERHEAD_BYTES,
  SCREEN_HEIGHT,
  SCREEN_WIDTH,
} from '../domain/constants';
import { estimatePreparation, formatBytes, formatMegabytes } from '../domain/size';
import type { Wallpaper } from '../domain/types';
import {
  BUDGET_FPS_CANDIDATES,
  type BudgetBreakdown,
  type BudgetStrategy,
  type ExportFormat,
  type ExportFormatMode,
  type PngColorCount,
} from '../export/budgetOptimizer';
import { FaceExportClient } from '../export/faceClient';
import type { FaceInspection } from '../export/facePackager';
import { BASE_EXPORT_FPS, prepareExportFrames } from '../export/framePrep';
import { MAX_PREP_BYTES } from '../domain/resourceLimits';
import type { LuaAodOptions, LuaStyleOptions, TapAction } from '../export/luaGenerator';
import type { ExportResult, FitResult, SmartResult } from '../export/protocol';
import { useToast } from '../state/ToastContext';
import { useWorkshop } from '../state/WorkshopContext';
import { Segmented } from './Controls';

interface ExportModalProps {
  onClose: () => void;
  onInspect: (bytes: Uint8Array, fileName: string) => void;
}

type ModalPhase = 'preparing' | 'analyzing' | 'ready' | 'fitting' | 'exporting' | 'error';

interface ExportedInfo {
  fileName: string;
  bytes: number;
  faceBytes: Uint8Array;
  report: FaceInspection;
  breakdown: BudgetBreakdown;
  fps: number;
  tierLabel: string;
  totalFrames: number;
  durationMs: number;
}

const FORMAT_OPTIONS: Array<{ value: ExportFormatMode; label: string }> = [
  { value: 'smart', label: '智能择优' },
  { value: 'png', label: 'PNG' },
  { value: 'jpeg', label: 'JPEG' },
];

const PALETTE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '256', label: '256 色' },
  { value: '128', label: '128 色' },
  { value: '64', label: '64 色' },
];

const FPS_OPTIONS: Array<{ value: string; label: string }> = BUDGET_FPS_CANDIDATES.map(
  (value) => ({ value: String(value), label: `${value} fps` }),
);

const STRATEGY_OPTIONS: Array<{ value: BudgetStrategy; label: string }> = [
  { value: 'quality', label: '画质优先' },
  { value: 'smooth', label: '流畅优先' },
];

const TAP_OPTIONS: Array<{ value: TapAction; label: string }> = [
  { value: 'auto', label: '自动' },
  { value: 'cycle', label: '切壁纸' },
  { value: 'info', label: '显隐信息' },
  { value: 'anim', label: '暂停动画' },
  { value: 'none', label: '无' },
];

function randomFaceId(): string {
  const first = String(1 + Math.floor(Math.random() * 9));
  let rest = '';
  for (let i = 0; i < 9; i += 1) rest += String(Math.floor(Math.random() * 10));
  return `${first}${rest}`;
}

function rangeStyle(percent: number): CSSProperties {
  return { '--p': `${Math.min(100, Math.max(0, percent))}%` } as CSSProperties;
}

function buildLuaStyle(wallpaper: Wallpaper | undefined): LuaStyleOptions {
  const time = wallpaper?.style.time;
  const date = wallpaper?.style.date;
  return {
    timeEnabled: time?.enabled ?? true,
    timePosition: time?.position ?? 'top',
    timeColor: time?.color ?? '#FFFFFF',
    timeSize: time?.size ?? 'md',
    timeStroke: Boolean(time?.stroke),
    showSeconds: time?.showSeconds ?? false,
    dateEnabled: date?.enabled ?? true,
    datePosition: date?.position ?? 'top',
    dateColor: date?.color ?? '#FFE8CF',
    dateStroke: Boolean(date?.stroke),
    dateFormat: date?.format ?? 'dot',
  };
}

function buildLuaAod(wallpaper: Wallpaper | undefined): LuaAodOptions {
  const aod = wallpaper?.aod;
  return {
    enabled: aod?.enabled ?? true,
    showTime: aod?.showTime ?? true,
    showDate: aod?.showDate ?? true,
    color: aod?.color ?? '#F3EFE7',
    timeY: aod?.timeY ?? 200,
    dateY: aod?.dateY ?? 300,
    bgMode: aod?.bgMode ?? 'none',
  };
}

export function ExportModal({ onClose, onInspect }: ExportModalProps) {
  const { state } = useWorkshop();
  const { notify } = useToast();

  const [reloadKey, setReloadKey] = useState(0);
  const [phase, setPhase] = useState<ModalPhase>('preparing');
  const [statusText, setStatusText] = useState('正在抽取 212×520 RGBA 帧序列…');
  const [prepProgress, setPrepProgress] = useState({ done: 0, total: state.wallpapers.length });
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [formatMode, setFormatMode] = useState<ExportFormatMode>('smart');
  const [lockedFormat, setLockedFormat] = useState<ExportFormat | null>(null);
  const [pngColors, setPngColors] = useState<PngColorCount>(128);
  const [jpegQuality, setJpegQuality] = useState(82);
  const [fps, setFps] = useState(BASE_EXPORT_FPS);
  const [strategy, setStrategy] = useState<BudgetStrategy>('quality');
  const [title, setTitle] = useState('BandCraft');
  const [faceId, setFaceId] = useState('1000000001');
  const [tap, setTap] = useState<TapAction>('auto');

  const [smartResult, setSmartResult] = useState<SmartResult | null>(null);
  const [breakdown, setBreakdown] = useState<BudgetBreakdown | null>(null);
  const [tierLabel, setTierLabel] = useState('');
  const [totalFrames, setTotalFrames] = useState(0);
  const [fitInfo, setFitInfo] = useState<{
    fits: boolean;
    fps: number;
    tierLabel: string;
    totalBytes: number;
    strategy: BudgetStrategy;
    candidates: number;
  } | null>(null);
  const [progress, setProgress] = useState<{
    phase: 'encode' | 'pack';
    done: number;
    total: number;
    label?: string;
  }>({ phase: 'encode', done: 0, total: 0 });
  const [exported, setExported] = useState<ExportedInfo | null>(null);

  const clientRef = useRef<FaceExportClient | null>(null);
  const estimateSeq = useRef(0);
  const wallpapersSnapshot = useMemo(() => state.wallpapers, [state.wallpapers]);
  const dynamicCount = wallpapersSnapshot.filter((item) => item.asset.kind !== 'image').length;

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setExported(null);
    setFitInfo(null);
    setBreakdown(null);
    if (!wallpapersSnapshot.length) {
      setError('请先添加壁纸');
      setPhase('error');
      setStatusText('');
      return;
    }
    const client = new FaceExportClient();
    clientRef.current = client;
    setError(null);
    setPhase('preparing');

    const run = async () => {
      try {
        const plan = estimatePreparation(wallpapersSnapshot, BASE_EXPORT_FPS);
        if (plan.bytes > MAX_PREP_BYTES) {
          throw new Error(
            `预计需准备 ${plan.frames} 帧 RGBA（约 ${(plan.bytes / 1024 / 1024).toFixed(1)} MiB），超过浏览器安全上限 ${MAX_PREP_BYTES / 1024 / 1024} MiB；请缩短动态素材截取时长或减少壁纸数量后重试`,
          );
        }
        setStatusText('正在抽取 212×520 RGBA 帧序列…');
        setPrepProgress({ done: 0, total: wallpapersSnapshot.length });
        const prepared = await prepareExportFrames(
          wallpapersSnapshot,
          BASE_EXPORT_FPS,
          (done, total) => {
            if (cancelled) return;
            setPrepProgress({ done, total });
            setStatusText(`正在抽取帧序列 ${done}/${total}…`);
          },
        );
        if (cancelled) return;

        setStatusText('正在启动纯前端编码引擎…');
        await client.load({
          width: prepared.width,
          height: prepared.height,
          baseFps: prepared.baseFps,
          title: title.trim() || 'MyFace',
          faceId: faceId.replace(/\D/g, '').slice(0, 10) || '1000000001',
          luaStyle: buildLuaStyle(wallpapersSnapshot[0]),
          aodMasterEnabled: state.aodMasterEnabled,
          tap,
          wallpapers: prepared.wallpapers.map((item, index) => {
            const wallpaper = wallpapersSnapshot[index];
            return {
              ...item,
              style: buildLuaStyle(wallpaper),
              aod: buildLuaAod(wallpaper),
            };
          }),
        });
        if (cancelled) return;

        setPhase('analyzing');
        setStatusText('正在对比首帧 PNG 与 4:4:4 JPEG 体积…');
        const smart = await client.smart({ pngColors: 128, jpegQuality: 82, fps });
        if (cancelled) return;
        setSmartResult(smart);
        setLoaded(true);
        setPhase('ready');
        setStatusText('');
      } catch (caught) {
        if (cancelled) return;
        const message = caught instanceof Error ? caught.message : String(caught);
        setError(message);
        setPhase('error');
        setStatusText('');
      }
    };

    void run();
    return () => {
      cancelled = true;
      client.terminate();
      if (clientRef.current === client) clientRef.current = null;
    };
  }, [wallpapersSnapshot, reloadKey]);

  const effectiveFormat: ExportFormat =
    lockedFormat ??
    (formatMode === 'smart' ? smartResult?.chosenFormat ?? 'png' : formatMode);

  // 智能择优：在智能模式下随 PNG 调色板 / JPEG 质量参数实时重测首帧。
  useEffect(() => {
    if (!loaded || formatMode !== 'smart') return;
    const client = clientRef.current;
    if (!client) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      client
        .smart({ pngColors, jpegQuality, fps })
        .then((result) => {
          if (!cancelled) setSmartResult(result);
        })
        .catch(() => {
          // 智能对比失败时保留上一次结果，不阻断手动导出。
        });
    }, 160);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [loaded, formatMode, pngColors, jpegQuality, fps]);

  // 实时体积构成估算：固定 431 KB 预览 + 帧图 + Lua + 容器索引。
  useEffect(() => {
    if (!loaded || phase === 'fitting' || phase === 'exporting' || exported) return;
    const client = clientRef.current;
    if (!client) return;
    const seq = estimateSeq.current + 1;
    estimateSeq.current = seq;
    const timer = window.setTimeout(() => {
      client
        .estimate({
          format: effectiveFormat,
          pngColors,
          jpegQuality,
          fps,
          tap,
        })
        .then((result) => {
          if (estimateSeq.current !== seq) return;
          setBreakdown(result.breakdown);
          setTierLabel(result.tier.label);
          setTotalFrames(result.totalFrames);
        })
        .catch((caught) => {
          if (estimateSeq.current !== seq) return;
          const message = caught instanceof Error ? caught.message : String(caught);
          setError(message);
        });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [loaded, phase, effectiveFormat, pngColors, jpegQuality, fps, tap, exported]);

  const busy = phase === 'preparing' || phase === 'analyzing' || phase === 'fitting' || phase === 'exporting';

  const handleFormatChange = (value: ExportFormatMode) => {
    setFormatMode(value);
    setLockedFormat(null);
    setExported(null);
    setFitInfo(null);
  };

  const handlePaletteChange = (value: string) => {
    setPngColors(Number(value) as PngColorCount);
    setLockedFormat(null);
    setExported(null);
    setFitInfo(null);
  };

  const handleQualityChange = (value: number) => {
    setJpegQuality(value);
    setLockedFormat(null);
    setExported(null);
    setFitInfo(null);
  };

  const handleFpsChange = (value: string) => {
    setFps(Number(value));
    setLockedFormat(null);
    setExported(null);
    setFitInfo(null);
  };

  const handleFit = async () => {
    const client = clientRef.current;
    if (!client || !loaded || busy) return;
    setPhase('fitting');
    setError(null);
    setExported(null);
    setFitInfo(null);
    try {
      const result: FitResult = await client.fit({
        formatMode,
        pngColors,
        jpegQuality,
        strategy,
        tap,
      });
      // 不把用户格式模式改成单一格式，保证重复寻优仍使用相同候选空间。
      setLockedFormat(result.tier.format);
      if (result.tier.format === 'png' && result.tier.palette) {
        setPngColors(result.tier.palette);
      }
      if (result.tier.format === 'jpeg' && result.tier.quality) {
        setJpegQuality(result.tier.quality);
      }
      setFps(result.fps);
      setBreakdown(result.breakdown);
      setTierLabel(result.tier.label);
      setTotalFrames(result.totalFrames);
      setFitInfo({
        fits: result.fits,
        fps: result.fps,
        tierLabel: result.tier.label,
        totalBytes: result.breakdown.totalBytes,
        strategy: result.strategy,
        candidates: result.candidatesEvaluated,
      });
      setPhase('ready');
      if (result.fits) {
        notify(
          `已适配预算：${result.tier.label} · ${result.fps} fps · ${formatMegabytes(result.breakdown.totalBytes)}`,
          'success',
        );
      } else {
        notify('当前素材在最低档位仍超出预算，建议缩短动态素材时长', 'error');
      }
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      setError(message);
      setPhase('ready');
    }
  };

  const handleExport = async () => {
    const client = clientRef.current;
    if (!client || !loaded || busy) return;
    setPhase('exporting');
    setError(null);
    setExported(null);
    setProgress({ phase: 'encode', done: 0, total: 0 });
    try {
      const result: ExportResult = await client.exportFace(
        {
          formatMode: lockedFormat ?? formatMode,
          chosenFormat:
            lockedFormat ?? (formatMode === 'smart' ? smartResult?.chosenFormat : undefined),
          pngColors,
          jpegQuality,
          fps,
          title: title.trim() || 'MyFace',
          faceId: faceId.replace(/\D/g, '').slice(0, 10) || '1000000001',
          tap,
        },
        (next) => setProgress(next),
      );

      if (!result.report.ok) {
        setError(`导出文件结构自检失败，已阻止下载：${result.report.errors.join('；')}`);
        setPhase('ready');
        notify('导出文件结构自检失败，已阻止下载', 'error');
        return;
      }

      const blob = new Blob([result.buffer], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = result.fileName;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);

      setBreakdown(result.breakdown);
      setTierLabel(result.tier.label);
      setTotalFrames(result.totalFrames);
      setFps(result.fps);
      setExported({
        fileName: result.fileName,
        bytes: result.bytes,
        faceBytes: new Uint8Array(result.buffer),
        report: result.report,
        breakdown: result.breakdown,
        fps: result.fps,
        tierLabel: result.tier.label,
        totalFrames: result.totalFrames,
        durationMs: result.durationMs,
      });
      setPhase('ready');
      notify(`已导出 ${result.fileName}（${formatBytes(result.bytes)}）`, 'success');
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      setError(message);
      setPhase('ready');
      notify(`导出失败：${message}`, 'error');
    }
  };

  const hasBreakdown = breakdown !== null;
  const totalBytes = breakdown?.totalBytes ?? 0;
  const ratio = totalBytes / BUDGET_BYTES;
  const status = totalBytes > BUDGET_BYTES ? 'over' : ratio >= 0.85 ? 'near' : 'ok';
  const statusLabel = status === 'over' ? '超出预算' : status === 'near' ? '接近上限' : '预算充足';
  const progressPercent =
    progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;
  const exportedOverBudget = exported ? exported.bytes > BUDGET_BYTES : false;
  const emptyWallpapers = wallpapersSnapshot.length === 0;

  const selectedTierLabel =
    tierLabel ||
    (formatMode === 'smart'
      ? smartResult?.chosenLabel ?? '智能择优'
      : formatMode === 'png'
        ? `PNG P${pngColors}`
        : `JPEG Q${jpegQuality}`);

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="modal-card export-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-title"
      >
        <button type="button" className="modal-close" onClick={onClose} aria-label="关闭导出窗口">
          <X size={18} aria-hidden="true" />
        </button>

        <div className="modal-head">
          <span className="modal-icon" aria-hidden="true">
            <PackageOpen size={24} />
          </span>
          <div>
            <div className="modal-eyebrow">纯前端打包引擎 · WEB WORKER</div>
            <h2 id="export-title">导出 .face 表盘包</h2>
          </div>
        </div>

        <p className="modal-desc">
          纯前端二进制打包引擎在 Web Worker 中逐帧编码并封装标准 <strong>.face</strong> 容器，
          <strong>零上传、零后端、不依赖官方编译器</strong>；打包完成后自动执行内存自检并触发浏览器下载。
        </p>

        {!loaded && (
          <div className="export-loading" role="status" data-testid="export-loading">
            {phase === 'error' ? (
              <>
                <AlertTriangle size={18} aria-hidden="true" />
                <div>
                  <strong>{emptyWallpapers ? '请先添加壁纸' : '打包引擎初始化失败'}</strong>
                  <p>{emptyWallpapers ? '当前壁纸列表为空，请先导入素材或添加程序化模板后再导出。' : error ?? '未知错误'}</p>
                  {!emptyWallpapers && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setReloadKey((key) => key + 1)}
                    >
                      重新加载
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                <LoaderCircle size={18} className="spin" aria-hidden="true" />
                <div className="export-loading-body">
                  <strong>{statusText}</strong>
                  {phase === 'preparing' && (
                    <div className="export-progress-track">
                      <span
                        style={{
                          width: `${
                            prepProgress.total > 0
                              ? Math.round((prepProgress.done / prepProgress.total) * 100)
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {loaded && (
          <>
            <div className="spec-grid">
              <div className="spec-item">
                <span>目标设备</span>
                <strong>Xiaomi Band 11</strong>
                <em>
                  {SCREEN_WIDTH} × {SCREEN_HEIGHT} · Vela OS
                </em>
              </div>
              <div className="spec-item">
                <span>壁纸数量</span>
                <strong>
                  {wallpapersSnapshot.length} 张
                  {dynamicCount > 0 && <em>{dynamicCount} 张动态</em>}
                </strong>
              </div>
              <div className="spec-item">
                <span>编码档位</span>
                <strong>{selectedTierLabel}</strong>
                <em>
                  {fps} fps · {totalFrames} 帧
                </em>
              </div>
              <div className="spec-item">
                <span>实时体积</span>
                <strong className={hasBreakdown && status === 'over' ? 'is-over' : ''}>
                  {hasBreakdown ? formatMegabytes(totalBytes) : '估算中…'}
                  <em>预算 {formatMegabytes(BUDGET_BYTES)}</em>
                </strong>
              </div>
            </div>

            <div className="export-config">
              <div className="export-config-row">
                <span className="export-config-label">图像格式</span>
                <Segmented
                  size="sm"
                  ariaLabel="图像编码格式"
                  options={FORMAT_OPTIONS}
                  value={formatMode}
                  onChange={handleFormatChange}
                  disabled={busy}
                />
                {formatMode === 'png' && (
                  <Segmented
                    size="sm"
                    ariaLabel="PNG 调色板色数"
                    options={PALETTE_OPTIONS}
                    value={String(pngColors)}
                    onChange={handlePaletteChange}
                    disabled={busy}
                  />
                )}
                {formatMode === 'jpeg' && (
                  <div className="export-quality">
                    <input
                      type="range"
                      className="range"
                      min={60}
                      max={90}
                      step={1}
                      value={jpegQuality}
                      style={rangeStyle(((jpegQuality - 60) / 30) * 100)}
                      aria-label="JPEG 质量"
                      disabled={busy}
                      onChange={(event) => handleQualityChange(Number(event.target.value))}
                    />
                    <span className="range-value">Q{jpegQuality}</span>
                  </div>
                )}
              </div>

              <div className="export-config-row">
                <span className="export-config-label">帧率</span>
                <Segmented
                  size="sm"
                  ariaLabel="导出帧率"
                  options={FPS_OPTIONS}
                  value={String(fps)}
                  onChange={handleFpsChange}
                  disabled={busy}
                />
                <span className="export-config-label export-config-label-gap">预算策略</span>
                <Segmented
                  size="sm"
                  ariaLabel="预算适配策略"
                  options={STRATEGY_OPTIONS}
                  value={strategy}
                  disabled={busy}
                  onChange={(value) => {
                    setStrategy(value);
                    setFitInfo(null);
                  }}
                />
              </div>

              <div className="export-config-row">
                <span className="export-config-label">表盘信息</span>
                <input
                  type="text"
                  className="text-input export-meta-input"
                  value={title}
                  maxLength={16}
                  placeholder="标题（≤16 字符）"
                  aria-label="表盘标题"
                  data-testid="export-title-input"
                  disabled={busy}
                  onChange={(event) => setTitle(event.target.value)}
                />
                <input
                  type="text"
                  className="text-input export-id-input"
                  value={faceId}
                  maxLength={10}
                  inputMode="numeric"
                  placeholder="10 位数字 ID"
                  aria-label="表盘 ID"
                  data-testid="export-id-input"
                  disabled={busy}
                  onChange={(event) => setFaceId(event.target.value.replace(/\D/g, '').slice(0, 10))}
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm export-random-id"
                  title="随机生成 10 位表盘 ID"
                  aria-label="随机生成表盘 ID"
                  disabled={busy}
                  onClick={() => setFaceId(randomFaceId())}
                >
                  <RefreshCw size={12} aria-hidden="true" />
                  随机
                </button>
              </div>

              <div className="export-config-row">
                <span className="export-config-label">点击交互</span>
                <Segmented
                  size="sm"
                  ariaLabel="点击交互"
                  options={TAP_OPTIONS}
                  value={tap}
                  onChange={(value) => {
                    setTap(value);
                    setFitInfo(null);
                  }}
                  disabled={busy}
                />
                <span className="export-hint-inline">
                  {tap === 'auto'
                    ? wallpapersSnapshot.length > 1
                      ? '多壁纸：短按切换壁纸'
                      : '单壁纸：不绑定点击事件'
                    : tap === 'none'
                      ? '不绑定短按事件'
                      : tap === 'cycle'
                        ? '短按切换到下一张壁纸'
                        : tap === 'info'
                          ? '短按显示 / 隐藏时间日期'
                          : '短按暂停 / 继续帧动画'}
                </span>
              </div>

              {formatMode === 'smart' && (
                <div className="export-config-row">
                  <span className="export-config-label">PNG 色数</span>
                  <Segmented
                    size="sm"
                    ariaLabel="PNG 对比色数"
                    options={PALETTE_OPTIONS}
                    value={String(pngColors)}
                    onChange={handlePaletteChange}
                    disabled={busy}
                  />
                  <div className="export-quality">
                    <span className="export-config-label">JPEG</span>
                    <input
                      type="range"
                      className="range"
                      min={60}
                      max={90}
                      step={1}
                      value={jpegQuality}
                      style={rangeStyle(((jpegQuality - 60) / 30) * 100)}
                      aria-label="JPEG 对比质量"
                      disabled={busy}
                      onChange={(event) => handleQualityChange(Number(event.target.value))}
                    />
                    <span className="range-value">Q{jpegQuality}</span>
                  </div>
                </div>
              )}
            </div>

            {smartResult && (
              <div className="export-smart-hint" role="status" data-testid="smart-hint">
                <Sparkles size={15} aria-hidden="true" />
                <div>
                  <strong>{smartResult.message}</strong>
                  <span>
                    整包抽样预估：PNG {formatBytes(smartResult.pngBytes)} vs 4:4:4 JPEG{' '}
                    {formatBytes(smartResult.jpegBytes)}
                    {formatMode !== 'smart' && '（当前为手动格式）'}
                  </span>
                </div>
              </div>
            )}

            <div className={`export-composition ${status === 'over' ? 'is-over' : ''}`}>
              <div className="export-composition-head">
                <div className="export-composition-title">
                  <HardDrive size={14} aria-hidden="true" />
                  <strong>体积构成</strong>
                  <span>固定 431 KB 预览 + 帧图 + AOD + Lua + 容器索引</span>
                </div>
                <div className="storage-numbers">
                  <span className="storage-usage">
                    {hasBreakdown ? formatMegabytes(totalBytes) : '—'}
                  </span>
                  <span className="storage-budget">/ {formatMegabytes(BUDGET_BYTES)}</span>
                  {hasBreakdown ? (
                    <span className={`storage-pill pill-${status}`}>
                      <i aria-hidden="true" />
                      {statusLabel} · {Math.round(ratio * 100)}%
                    </span>
                  ) : (
                    <span className="storage-pill pill-near">
                      <i aria-hidden="true" />
                      估算中
                    </span>
                  )}
                </div>
              </div>
              <div
                className={`storage-bar ${status === 'over' ? 'is-over' : ''}`}
                role="progressbar"
                aria-label="导出体积构成"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.min(999, Math.round(ratio * 100))}
              >
                <div
                  className="storage-seg storage-seg-base"
                  style={{ width: `${(FIXED_OVERHEAD_BYTES / BUDGET_BYTES) * 100}%` }}
                  title={`固定预览 ${formatBytes(FIXED_OVERHEAD_BYTES)}`}
                />
                <div
                  className="storage-seg export-seg-frames"
                  style={{
                    width: `${((breakdown?.framesBytes ?? 0) / BUDGET_BYTES) * 100}%`,
                  }}
                  title={`帧图 ${formatBytes(breakdown?.framesBytes ?? 0)}`}
                />
                <div
                  className="storage-seg export-seg-aod"
                  style={{ width: `${((breakdown?.aodBytes ?? 0) / BUDGET_BYTES) * 100}%` }}
                  title={`AOD ${formatBytes(breakdown?.aodBytes ?? 0)}`}
                />
                <div
                  className="storage-seg export-seg-lua"
                  style={{ width: `${((breakdown?.luaBytes ?? 0) / BUDGET_BYTES) * 100}%` }}
                  title={`Lua ${formatBytes(breakdown?.luaBytes ?? 0)}`}
                />
                <div
                  className="storage-seg export-seg-container"
                  style={{
                    width: `${((breakdown?.containerBytes ?? 0) / BUDGET_BYTES) * 100}%`,
                  }}
                  title={`容器索引 ${formatBytes(breakdown?.containerBytes ?? 0)}`}
                />
                {status === 'over' && <div className="storage-overflow" aria-hidden="true" />}
              </div>
              <div className="export-legend">
                <span>
                  <i className="legend-dot dot-base" aria-hidden="true" />
                  固定预览 {formatBytes(breakdown?.previewBytes ?? FIXED_OVERHEAD_BYTES)}
                </span>
                <span>
                  <i className="legend-dot export-dot-frames" aria-hidden="true" />
                  帧图 {formatBytes(breakdown?.framesBytes ?? 0)}
                </span>
                <span>
                  <i className="legend-dot export-dot-aod" aria-hidden="true" />
                  AOD {formatBytes(breakdown?.aodBytes ?? 0)}
                </span>
                <span>
                  <i className="legend-dot export-dot-lua" aria-hidden="true" />
                  Lua {formatBytes(breakdown?.luaBytes ?? 0)}
                </span>
                <span>
                  <i className="legend-dot export-dot-container" aria-hidden="true" />
                  容器索引 {formatBytes(breakdown?.containerBytes ?? 0)}
                </span>
              </div>

              <div className="export-budget-row">
                <button
                  type="button"
                  className="btn btn-soft btn-sm"
                  onClick={handleFit}
                  disabled={busy}
                  data-testid="fit-button"
                >
                  {phase === 'fitting' ? (
                    <LoaderCircle size={13} className="spin" aria-hidden="true" />
                  ) : (
                    <Sparkles size={13} aria-hidden="true" />
                  )}
                  {phase === 'fitting' ? '正在寻优…' : '一键适配 3.5 MB 预算'}
                </button>
                {fitInfo && (
                  <span
                    className={`export-fit-result ${fitInfo.fits ? 'is-ok' : 'is-over'}`}
                    data-testid="fit-result"
                  >
                    {fitInfo.fits ? (
                      <>
                        已按{fitInfo.strategy === 'quality' ? '画质优先' : '流畅优先'}选定{' '}
                        {fitInfo.tierLabel} · {fitInfo.fps} fps ·{' '}
                        {formatMegabytes(fitInfo.totalBytes)}（评估 {fitInfo.candidates} 组）
                      </>
                    ) : (
                      <>最低档位仍为 {formatMegabytes(fitInfo.totalBytes)}，建议缩短动态时长</>
                    )}
                  </span>
                )}
              </div>
            </div>

            {phase === 'exporting' && (
              <div className="export-progress" role="status" data-testid="export-progress">
                <div className="export-progress-head">
                  <span>
                    {progress.phase === 'encode'
                      ? progress.total > 0
                        ? `正在编码第 ${progress.done} / ${progress.total} 帧`
                        : '正在准备编码…'
                      : '正在封装 .face 并执行内存自检…'}
                  </span>
                  <strong>{progressPercent}%</strong>
                </div>
                <div className="export-progress-track">
                  <span style={{ width: `${progressPercent}%` }} />
                </div>
                {progress.label && progress.phase === 'encode' && (
                  <span className="export-progress-file">{progress.label}</span>
                )}
              </div>
            )}

            {error && phase !== 'error' && (
              <div className="modal-warning" role="alert">
                <AlertTriangle size={16} aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            {exported && (
              <div className="export-report" data-testid="export-report">
                <div className="export-report-head">
                  <span className="export-report-icon" aria-hidden="true">
                    {exported.report.ok && !exportedOverBudget ? (
                      <ShieldCheck size={20} />
                    ) : (
                      <AlertTriangle size={20} />
                    )}
                  </span>
                  <div>
                    <strong>
                      {exportedOverBudget
                        ? '导出完成 · 超出 3.5 MB 建议上限（风险提示）'
                        : exported.report.ok
                          ? '导出完成 · 自检全部通过'
                          : '导出完成 · 自检存在异常'}
                    </strong>
                    <span>
                      {exported.fileName} · 真实大小 {formatBytes(exported.bytes)}（
                      {exported.bytes.toLocaleString('en-US')} B）· {exported.tierLabel} ·{' '}
                      {exported.fps} fps · {exported.totalFrames} 帧 · 耗时{' '}
                      {exported.durationMs} ms
                    </span>
                  </div>
                </div>
                <div className="export-checks">
                  {exportedOverBudget && (
                    <div className="export-check is-fail" data-testid="export-budget-warning">
                      <AlertTriangle size={13} aria-hidden="true" />
                      <div>
                        <strong>3.5 MB 体积预算（风险提示）</strong>
                        <span>
                          导出文件 {formatMegabytes(exported.bytes)}（
                          {exported.bytes.toLocaleString('en-US')} B）超出 3.5 MB 建议上限（风险提示）
                        </span>
                      </div>
                    </div>
                  )}
                  {exported.report.checks.map((check) => (
                    <div
                      key={check.id}
                      className={`export-check ${check.ok ? 'is-ok' : 'is-fail'}`}
                    >
                      {check.ok ? (
                        <CheckCircle2 size={13} aria-hidden="true" />
                      ) : (
                        <AlertTriangle size={13} aria-hidden="true" />
                      )}
                      <div>
                        <strong>{check.label}</strong>
                        <span>{check.detail}</span>
                      </div>
                    </div>
                  ))}
                </div>
                {exported.report.errors.length > 0 && (
                  <ul className="export-report-errors">
                    {exported.report.errors.map((message) => (
                      <li key={message}>{message}</li>
                    ))}
                  </ul>
                )}
                <div className="export-report-actions">
                  <button
                    type="button"
                    className="btn btn-dark btn-sm"
                    data-testid="open-inspector"
                    onClick={() => {
                      onInspect(exported.faceBytes, exported.fileName);
                      onClose();
                    }}
                  >
                    <Stethoscope size={14} aria-hidden="true" />
                    立即用体检器打开验证
                  </button>
                  <span>把刚导出的真实 .face 字节送入体检器，完成「制作 → 打包 → 拆包体检」闭环</span>
                </div>
              </div>
            )}

            <div className="modal-actions">
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                继续编辑
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleExport}
                disabled={busy}
                data-testid="export-button"
              >
                {phase === 'exporting' ? (
                  <LoaderCircle size={15} className="spin" aria-hidden="true" />
                ) : (
                  <Download size={15} aria-hidden="true" />
                )}
                {phase === 'exporting' ? '正在打包…' : '导出 .face'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
