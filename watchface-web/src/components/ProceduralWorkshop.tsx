import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { LoaderCircle, Plus, Sparkles, WandSparkles, X } from 'lucide-react';
import { formatBytes } from '../domain/size';
import type {
  AuroraPalette,
  CountdownParams,
  PixelPalette,
  PomodoroParams,
  ProceduralParamsMap,
  ProceduralTemplateId,
} from '../domain/types';
import { exportProceduralFrames, frameSequenceBytes } from '../procedural/frames';
import {
  AURORA_PALETTE_LABELS,
  PIXEL_PALETTE_LABELS,
  PROCEDURAL_TEMPLATES,
  countdownDays,
  getProceduralTemplateInfo,
  renderProceduralFrame,
} from '../procedural/templates';
import { createProceduralWallpaper } from '../procedural/wallpapers';
import { loadTemplateParams, saveTemplateParams } from '../state/prefs';
import { useToast } from '../state/ToastContext';
import { useWorkshop } from '../state/WorkshopContext';
import { ColorPicker, Segmented, type SegmentedOption } from './Controls';

interface ProceduralWorkshopProps {
  onClose: () => void;
}

interface FrameExportResult {
  ok: boolean;
  frameCount: number;
  bytes: number;
  ms: number;
  fps: number;
  duration: number;
}

const COUNTDOWN_ACCENTS = ['#FF8A4C', '#FDE68A', '#8BE8C6', '#8CC8FF', '#FFA3BD'] as const;
const POMODORO_ACCENTS = ['#FF7A59', '#FFD166', '#8BE8C6', '#8CC8FF', '#C4B5FD'] as const;

const FPS_OPTIONS: Array<SegmentedOption<string>> = [
  { value: '8', label: '8' },
  { value: '12', label: '12' },
  { value: '15', label: '15' },
];

const DURATION_OPTIONS: Array<SegmentedOption<string>> = [
  { value: '2', label: '2s' },
  { value: '3', label: '3s' },
  { value: '4', label: '4s' },
  { value: '6', label: '6s' },
];

const AURORA_OPTIONS: Array<SegmentedOption<AuroraPalette>> = (
  Object.keys(AURORA_PALETTE_LABELS) as AuroraPalette[]
).map((value) => ({ value, label: AURORA_PALETTE_LABELS[value] }));

const PIXEL_OPTIONS: Array<SegmentedOption<PixelPalette>> = (
  Object.keys(PIXEL_PALETTE_LABELS) as PixelPalette[]
).map((value) => ({ value, label: PIXEL_PALETTE_LABELS[value] }));

function rangeStyle(percent: number): CSSProperties {
  return { '--p': `${Math.min(100, Math.max(0, percent))}%` } as CSSProperties;
}

function loadInitialParams(): ProceduralParamsMap {
  return {
    countdown: loadTemplateParams('countdown'),
    pomodoro: loadTemplateParams('pomodoro'),
    aurora: loadTemplateParams('aurora'),
    'pixel-sky': loadTemplateParams('pixel-sky'),
  };
}

export function ProceduralWorkshop({ onClose }: ProceduralWorkshopProps) {
  const { dispatch } = useWorkshop();
  const { notify } = useToast();
  const [templateId, setTemplateId] = useState<ProceduralTemplateId>('countdown');
  const [paramsMap, setParamsMap] = useState<ProceduralParamsMap>(loadInitialParams);
  const [fps, setFps] = useState(12);
  const [duration, setDuration] = useState(4);
  const [exporting, setExporting] = useState(false);
  const [exportResult, setExportResult] = useState<FrameExportResult | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const params = paramsMap[templateId];
  const info = getProceduralTemplateInfo(templateId);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  useEffect(() => {
    saveTemplateParams(templateId, paramsMap[templateId]);
    setExportResult(null);
  }, [templateId, paramsMap]);

  const latestRef = useRef({ templateId, params });
  latestRef.current = { templateId, params };

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        const current = latestRef.current;
        renderProceduralFrame(
          ctx,
          current.templateId,
          current.params,
          performance.now() / 1000,
        );
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const updateCountdown = (patch: Partial<CountdownParams>) => {
    setParamsMap((prev) => ({ ...prev, countdown: { ...prev.countdown, ...patch } }));
  };
  const updatePomodoro = (patch: Partial<PomodoroParams>) => {
    setParamsMap((prev) => ({ ...prev, pomodoro: { ...prev.pomodoro, ...patch } }));
  };
  const updateAurora = (patch: Partial<ProceduralParamsMap['aurora']>) => {
    setParamsMap((prev) => ({ ...prev, aurora: { ...prev.aurora, ...patch } }));
  };
  const updatePixelSky = (patch: Partial<ProceduralParamsMap['pixel-sky']>) => {
    setParamsMap((prev) => ({ ...prev, 'pixel-sky': { ...prev['pixel-sky'], ...patch } }));
  };

  const handleAdd = () => {
    const wallpaper = createProceduralWallpaper(templateId, params, { duration });
    dispatch({ type: 'addWallpapers', wallpapers: [wallpaper] });
    notify(
      `已将「${info.name}」添加到壁纸列表（循环时长 ${duration}s），可直接参与预览与导出`,
      'success',
    );
    onClose();
  };

  const handleExportFrames = () => {
    if (exporting) return;
    setExporting(true);
    window.setTimeout(() => {
      try {
        const started = performance.now();
        const sequence = exportProceduralFrames(templateId, params, { fps, duration });
        const ms = Math.round(performance.now() - started);
        const bytes = frameSequenceBytes(sequence);
        const expectedLength = 212 * 520 * 4;
        const ok =
          sequence.width === 212 &&
          sequence.height === 520 &&
          sequence.frames.length === sequence.frameCount &&
          sequence.frames.every((frame) => frame.length === expectedLength);
        setExportResult({
          ok,
          frameCount: sequence.frameCount,
          bytes,
          ms,
          fps: sequence.fps,
          duration: sequence.duration,
        });
        notify(
          ok
            ? `帧序列已输出：${sequence.frameCount} 帧 · 212×520 RGBA`
            : '帧序列校验异常，请重试',
          ok ? 'success' : 'error',
        );
      } catch {
        notify('帧序列输出失败，请重试', 'error');
      } finally {
        setExporting(false);
      }
    }, 24);
  };

  const countdownParams = paramsMap.countdown;
  const countdown = countdownDays(countdownParams);
  const pomodoroParams = paramsMap.pomodoro;
  const auroraParams = paramsMap.aurora;
  const pixelParams = paramsMap['pixel-sky'];

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="modal-card procedural-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="procedural-title"
      >
        <button type="button" className="modal-close" onClick={onClose} aria-label="关闭程序化工坊">
          <X size={18} aria-hidden="true" />
        </button>

        <div className="modal-head">
          <span className="modal-icon" aria-hidden="true">
            <WandSparkles size={24} />
          </span>
          <div>
            <div className="modal-eyebrow">PROCEDURAL STUDIO · 零素材创作</div>
            <h2 id="procedural-title">程序化动态表盘工坊</h2>
          </div>
        </div>

        <p className="modal-desc">
          纯 Canvas 2D 逐帧生成，不依赖任何 GIF / 视频或外部资源。调整参数即可实时预览，一键加入壁纸列表并参与后续导出；
          同时暴露统一的 212×520 RGBA 帧序列输出接口，与 GIF / 视频共用同一套打包契约。
        </p>

        <div className="proc-layout">
          <div className="proc-preview-col">
            <div className="proc-phone">
              <canvas
                ref={canvasRef}
                width={212}
                height={520}
                className="proc-canvas"
                aria-label={`${info.name} 动态模板实时预览`}
              />
              <span className="proc-phone-glare" aria-hidden="true" />
            </div>
            <div className="proc-preview-meta">
              <strong>{info.name}</strong>
              <span>212 × 520 · 实时 Canvas 2D</span>
            </div>
            <div className="proc-preview-tags">
              <span>零外部资源</span>
              <span>本地逐帧</span>
              <span>统一 RGBA 接口</span>
            </div>
          </div>

          <div className="proc-control-col">
            <div className="proc-templates" role="tablist" aria-label="选择程序化模板">
              {PROCEDURAL_TEMPLATES.map((template) => {
                const active = template.id === templateId;
                return (
                  <button
                    key={template.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`proc-template-btn ${active ? 'is-active' : ''}`}
                    onClick={() => setTemplateId(template.id)}
                  >
                    <span className="proc-template-name">
                      <Sparkles size={12} aria-hidden="true" />
                      {template.name}
                    </span>
                    <span className="proc-template-desc">{template.tagline}</span>
                  </button>
                );
              })}
            </div>

            <div className="proc-params">
              {templateId === 'countdown' && (
                <>
                  <div className="proc-field">
                    <label htmlFor="proc-event-name">事件名称</label>
                    <input
                      id="proc-event-name"
                      type="text"
                      className="text-input"
                      maxLength={16}
                      value={countdownParams.eventName}
                      placeholder="如：考研 / 四六级 / 期末 / 放假"
                      onChange={(event) => updateCountdown({ eventName: event.target.value })}
                    />
                  </div>
                  <div className="proc-field-row">
                    <div className="proc-field">
                      <label htmlFor="proc-target-date">目标日期</label>
                      <input
                        id="proc-target-date"
                        type="date"
                        className="text-input"
                        value={countdownParams.targetDate}
                        onChange={(event) => updateCountdown({ targetDate: event.target.value })}
                      />
                    </div>
                    <div className="proc-field">
                      <label htmlFor="proc-start-date">起始日期</label>
                      <input
                        id="proc-start-date"
                        type="date"
                        className="text-input"
                        value={countdownParams.startDate}
                        onChange={(event) => updateCountdown({ startDate: event.target.value })}
                      />
                    </div>
                  </div>
                  <div className="proc-field">
                    <span className="proc-label">强调色</span>
                    <ColorPicker
                      label="倒计时强调色"
                      value={countdownParams.accent}
                      presets={COUNTDOWN_ACCENTS}
                      onChange={(accent) => updateCountdown({ accent })}
                    />
                  </div>
                  <p className="proc-hint">
                    剩余 <b>{countdown.remaining}</b> 天 · 光环进度 {Math.round(countdown.progress * 100)}%
                    （按本地日期实时计算）
                  </p>
                </>
              )}

              {templateId === 'pomodoro' && (
                <>
                  <div className="proc-field">
                    <div className="proc-range-head">
                      <label htmlFor="proc-focus">专注时长</label>
                      <span>{pomodoroParams.focusMinutes} 分钟</span>
                    </div>
                    <input
                      id="proc-focus"
                      type="range"
                      className="range"
                      min={5}
                      max={90}
                      step={5}
                      value={pomodoroParams.focusMinutes}
                      style={rangeStyle(((pomodoroParams.focusMinutes - 5) / (90 - 5)) * 100)}
                      onChange={(event) =>
                        updatePomodoro({ focusMinutes: Number(event.target.value) })
                      }
                    />
                  </div>
                  <div className="proc-field">
                    <div className="proc-range-head">
                      <label htmlFor="proc-break">休息时长</label>
                      <span>{pomodoroParams.breakMinutes} 分钟</span>
                    </div>
                    <input
                      id="proc-break"
                      type="range"
                      className="range"
                      min={1}
                      max={30}
                      step={1}
                      value={pomodoroParams.breakMinutes}
                      style={rangeStyle(((pomodoroParams.breakMinutes - 1) / (30 - 1)) * 100)}
                      onChange={(event) =>
                        updatePomodoro({ breakMinutes: Number(event.target.value) })
                      }
                    />
                  </div>
                  <div className="proc-field">
                    <span className="proc-label">呼吸光圈色</span>
                    <ColorPicker
                      label="番茄钟强调色"
                      value={pomodoroParams.accent}
                      presets={POMODORO_ACCENTS}
                      onChange={(accent) => updatePomodoro({ accent })}
                    />
                  </div>
                  <p className="proc-hint">
                    6 秒一次完整呼吸节奏，专注 / 休息阶段自动切换光圈色彩，适合自习室与图书馆看时间。
                  </p>
                </>
              )}

              {templateId === 'aurora' && (
                <>
                  <div className="proc-field">
                    <span className="proc-label">主色系</span>
                    <Segmented
                      size="sm"
                      ariaLabel="极光主色系"
                      options={AURORA_OPTIONS}
                      value={auroraParams.palette}
                      onChange={(palette) => updateAurora({ palette })}
                    />
                  </div>
                  <div className="proc-field">
                    <div className="proc-range-head">
                      <label htmlFor="proc-aurora-speed">流动速度</label>
                      <span>{auroraParams.speed.toFixed(1)}×</span>
                    </div>
                    <input
                      id="proc-aurora-speed"
                      type="range"
                      className="range"
                      min={0.4}
                      max={2.4}
                      step={0.1}
                      value={auroraParams.speed}
                      style={rangeStyle(((auroraParams.speed - 0.4) / (2.4 - 0.4)) * 100)}
                      onChange={(event) => updateAurora({ speed: Number(event.target.value) })}
                    />
                  </div>
                  <p className="proc-hint">多层流动极光帘幕与柔光叠加，速度实时作用于预览与帧序列输出。</p>
                </>
              )}

              {templateId === 'pixel-sky' && (
                <>
                  <div className="proc-field">
                    <span className="proc-label">夜空配色</span>
                    <Segmented
                      size="sm"
                      ariaLabel="像素夜空配色"
                      options={PIXEL_OPTIONS}
                      value={pixelParams.palette}
                      onChange={(palette) => updatePixelSky({ palette })}
                    />
                  </div>
                  <div className="proc-field">
                    <div className="proc-range-head">
                      <label htmlFor="proc-pixel-density">星星密度</label>
                      <span>{Math.round(pixelParams.density * 100)}%</span>
                    </div>
                    <input
                      id="proc-pixel-density"
                      type="range"
                      className="range"
                      min={0.3}
                      max={1}
                      step={0.05}
                      value={pixelParams.density}
                      style={rangeStyle(((pixelParams.density - 0.3) / (1 - 0.3)) * 100)}
                      onChange={(event) =>
                        updatePixelSky({ density: Number(event.target.value) })
                      }
                    />
                  </div>
                  <div className="proc-field">
                    <div className="proc-range-head">
                      <label htmlFor="proc-pixel-speed">动画速度</label>
                      <span>{pixelParams.speed.toFixed(1)}×</span>
                    </div>
                    <input
                      id="proc-pixel-speed"
                      type="range"
                      className="range"
                      min={0.4}
                      max={2}
                      step={0.1}
                      value={pixelParams.speed}
                      style={rangeStyle(((pixelParams.speed - 0.4) / (2 - 0.4)) * 100)}
                      onChange={(event) => updatePixelSky({ speed: Number(event.target.value) })}
                    />
                  </div>
                  <p className="proc-hint">复古像素星空、月亮与周期性流星，扫描线与像素山脉均由 Canvas 逐帧绘制。</p>
                </>
              )}
            </div>

            <div className="proc-actions">
              <button type="button" className="btn btn-primary" onClick={handleAdd}>
                <Plus size={16} aria-hidden="true" />
                添加到壁纸列表
              </button>
            </div>

            <div className="proc-export">
              <div className="proc-export-head">
                <strong>帧生成性能自检</strong>
                <span>统一 RGBA 接口 · 已接入纯前端 .face 打包引擎</span>
              </div>
              <div className="proc-export-row">
                <div className="proc-export-control">
                  <span>FPS</span>
                  <Segmented
                    size="sm"
                    ariaLabel="帧率"
                    options={FPS_OPTIONS}
                    value={String(fps)}
                    onChange={(value) => setFps(Number(value))}
                  />
                </div>
                <div className="proc-export-control">
                  <span>时长</span>
                  <Segmented
                    size="sm"
                    ariaLabel="输出时长"
                    options={DURATION_OPTIONS}
                    value={String(duration)}
                    onChange={(value) => setDuration(Number(value))}
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-dark btn-xs proc-export-btn"
                  onClick={handleExportFrames}
                  disabled={exporting}
                >
                  {exporting ? (
                    <LoaderCircle size={13} className="spin" aria-hidden="true" />
                  ) : (
                    <Sparkles size={13} aria-hidden="true" />
                  )}
                  {exporting ? '生成中…' : '测试帧生成性能'}
                </button>
              </div>
              {exportResult ? (
                <div
                  className={`proc-export-result ${exportResult.ok ? 'is-ok' : 'is-error'}`}
                  role="status"
                >
                  {exportResult.ok ? '校验通过' : '校验异常'} · {exportResult.frameCount} 帧 · 212×520 RGBA ·{' '}
                  {formatBytes(exportResult.bytes)} · {exportResult.ms} ms
                </div>
              ) : (
                <p className="proc-export-hint">
                  仅用于校验 212×520 RGBA 帧生成性能（每帧 {212 * 520 * 4} 字节）；正式导出的帧率由导出弹层控制，循环时长使用上方选择值。
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
