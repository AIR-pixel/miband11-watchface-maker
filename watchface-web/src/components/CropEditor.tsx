import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Crop,
  LoaderCircle,
  Move,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Timer,
} from 'lucide-react';
import {
  KIND_SHORT_LABELS,
  MAX_ZOOM,
  MAX_TRIM_DURATION,
  MIN_TRIM_DURATION,
} from '../domain/constants';
import { getProceduralTemplateInfo, renderProceduralFrame } from '../procedural/templates';
import {
  cropForZoom,
  cropZoom,
  dragCrop,
  fitContain,
  type CropDragMode,
} from '../domain/crop';
import { useElementSize } from '../hooks/useElementSize';
import { useVideoPlayer } from '../hooks/useVideoPlayer';
import { findGifFrame, type DecodedGif } from '../media/gif';
import { loadGifAsset, loadImage } from '../media/mediaCache';
import { useToast } from '../state/ToastContext';
import { useWorkshop } from '../state/WorkshopContext';

const STAGE_PAD = 18;

function rangeStyle(percent: number): CSSProperties {
  return { '--p': `${Math.min(100, Math.max(0, percent))}%` } as CSSProperties;
}

export function CropEditor() {
  const { active, dispatch } = useWorkshop();
  const { notify } = useToast();
  const [stageRef, stageSize] = useElementSize<HTMLDivElement>();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const playStartRef = useRef(0);

  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [gif, setGif] = useState<DecodedGif | null>(null);
  const [playing, setPlaying] = useState(false);

  const asset = active?.asset ?? null;
  const activeId = active?.id ?? null;

  useEffect(() => {
    setPlaying(false);
  }, [activeId]);

  useEffect(() => {
    let cancelled = false;
    setImage(null);
    setGif(null);
    if (!asset || asset.kind === 'procedural') return;

    if (asset.kind === 'image') {
      loadImage(asset.url)
        .then((loaded) => {
          if (!cancelled) setImage(loaded);
        })
        .catch(() => {
          if (!cancelled) notify(`${asset.name} 加载失败`, 'error');
        });
    } else if (asset.kind === 'gif') {
      loadGifAsset(asset)
        .then((decoded) => {
          if (!cancelled) setGif(decoded);
        })
        .catch(() => {
          if (!cancelled) notify(`${asset.name} 解码失败`, 'error');
        });
    }

    return () => {
      cancelled = true;
    };
  }, [asset, notify]);

  const videoAsset = asset?.kind === 'video' ? asset : null;
  const { videoRef, ready: videoReady } = useVideoPlayer(videoAsset, {
    playing,
    start: active?.trimStart ?? 0,
    duration: active?.trimDuration ?? 0,
  });

  useEffect(() => {
    playStartRef.current = performance.now();
  }, [activeId, playing, active?.trimStart, active?.trimDuration]);

  const latestRef = useRef({ active, image, gif, stageSize, playing });
  latestRef.current = { active, image, gif, stageSize, playing };

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        const current = latestRef.current;
        const size = current.stageSize;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const targetW = Math.max(1, Math.round(size.width * dpr));
        const targetH = Math.max(1, Math.round(size.height * dpr));
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, targetW, targetH);

        const wallpaper = current.active;
        if (wallpaper && size.width > 1 && size.height > 1) {
          const rect = fitContain(
            size.width,
            size.height,
            wallpaper.asset.width,
            wallpaper.asset.height,
            STAGE_PAD,
          );

          if (wallpaper.asset.kind === 'procedural' && wallpaper.procedural) {
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.save();
            ctx.translate(rect.x, rect.y);
            ctx.scale(rect.w / wallpaper.asset.width, rect.h / wallpaper.asset.height);
            renderProceduralFrame(
              ctx,
              wallpaper.procedural.templateId,
              wallpaper.procedural.params,
              performance.now() / 1000,
            );
            ctx.restore();
          } else {
            let source: CanvasImageSource | null = null;

            if (wallpaper.asset.kind === 'image') {
              source = current.image;
            } else if (wallpaper.asset.kind === 'gif') {
              if (current.gif) {
                const trimDuration = Math.max(0.05, wallpaper.trimDuration);
                const total = wallpaper.asset.duration ?? trimDuration;
                let time = wallpaper.trimStart;
                if (current.playing) {
                  const elapsed = ((performance.now() - playStartRef.current) / 1000) % trimDuration;
                  time = wallpaper.trimStart + elapsed;
                }
                time = Math.min(Math.max(0, total - 0.001), Math.max(0, time));
                source = findGifFrame(current.gif, time).canvas;
              }
            } else {
              const video = videoRef.current;
              if (video && video.readyState >= 2 && video.videoWidth > 0) {
                source = video;
              }
            }

            if (source) {
              ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
              ctx.drawImage(source, rect.x, rect.y, rect.w, rect.h);
            }
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [videoRef]);

  const contentRect = useMemo(() => {
    if (!active) return { x: 0, y: 0, w: 0, h: 0 };
    return fitContain(
      stageSize.width,
      stageSize.height,
      active.asset.width,
      active.asset.height,
      STAGE_PAD,
    );
  }, [active, stageSize.width, stageSize.height]);

  const beginDrag = (event: ReactPointerEvent<HTMLElement>, mode: CropDragMode) => {
    if (!active || contentRect.w <= 0 || contentRect.h <= 0) return;
    event.preventDefault();
    event.stopPropagation();

    const startX = event.clientX;
    const startY = event.clientY;
    const startCrop = active.crop;
    const srcW = active.asset.width;
    const srcH = active.asset.height;
    const id = active.id;
    const rect = contentRect;

    const handleMove = (moveEvent: PointerEvent) => {
      const dx = (moveEvent.clientX - startX) / rect.w;
      const dy = (moveEvent.clientY - startY) / rect.h;
      dispatch({
        type: 'updateCrop',
        id,
        crop: dragCrop(startCrop, mode, dx, dy, srcW, srcH),
      });
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
      document.body.classList.remove('is-cropping');
    };

    document.body.classList.add('is-cropping');
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  const handleCropKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!active) return;
    const step = event.shiftKey ? 0.04 : 0.01;
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = delta[event.key];
    if (!move) return;
    event.preventDefault();
    dispatch({
      type: 'updateCrop',
      id: active.id,
      crop: dragCrop(active.crop, 'move', move[0], move[1], active.asset.width, active.asset.height),
    });
  };

  if (!active) return null;

  const { asset: currentAsset, crop } = active;
  const isProcedural = currentAsset.kind === 'procedural';
  const isDynamic = currentAsset.kind === 'gif' || currentAsset.kind === 'video';
  const duration = currentAsset.duration ?? 0;
  const trimStart = active.trimStart;
  const trimDuration = active.trimDuration;
  const trimEnd = Math.min(duration, trimStart + trimDuration);
  const minDuration = Math.min(MIN_TRIM_DURATION, duration);
  const maxStartRange = Math.max(0, duration - minDuration);
  const maxDuration = Math.max(
    minDuration,
    Math.min(MAX_TRIM_DURATION, duration - trimStart),
  );
  const zoom = cropZoom(crop, currentAsset.width, currentAsset.height);
  const zoomPercent = Math.round(zoom * 100);

  const mediaReady =
    currentAsset.kind === 'procedural'
      ? true
      : currentAsset.kind === 'image'
        ? Boolean(image)
        : currentAsset.kind === 'gif'
          ? Boolean(gif)
          : videoReady;

  const cropBoxStyle: CSSProperties = {
    left: contentRect.x + crop.x * contentRect.w,
    top: contentRect.y + crop.y * contentRect.h,
    width: crop.w * contentRect.w,
    height: crop.h * contentRect.h,
  };

  const handleZoom = (nextPercent: number) => {
    dispatch({
      type: 'updateCrop',
      id: active.id,
      crop: cropForZoom(active.crop, nextPercent / 100, currentAsset.width, currentAsset.height),
    });
  };

  const handleTrimStart = (value: number) => {
    setPlaying(false);
    // 起点右移超出总时长时，保持终点贴住素材末尾并自动收短截取时长。
    const nextStart = Math.min(Math.max(0, value), maxStartRange);
    const nextDuration = Math.max(minDuration, Math.min(trimDuration, duration - nextStart));
    dispatch({
      type: 'updateTrim',
      id: active.id,
      trimStart: nextStart,
      trimDuration: nextDuration,
    });
  };

  const handleTrimDuration = (value: number) => {
    setPlaying(false);
    dispatch({
      type: 'updateTrim',
      id: active.id,
      trimStart,
      trimDuration: value,
    });
  };

  const startPercent = maxStartRange > 0 ? (trimStart / maxStartRange) * 100 : 0;
  const durationPercent =
    maxDuration > minDuration
      ? ((trimDuration - minDuration) / (maxDuration - minDuration)) * 100
      : 100;

  return (
    <section className="crop-card" aria-label="自由裁剪">
      <div className="crop-head">
        <div className="crop-title-group">
          <span className="section-icon" aria-hidden="true">
            <Crop size={15} />
          </span>
          <div>
            <div className="crop-title-row">
              <h2>自由裁剪</h2>
              <span className="ratio-badge">212 : 520</span>
            </div>
            <p className="crop-subtitle">
              {KIND_SHORT_LABELS[currentAsset.kind]} · 原始 {currentAsset.width} ×{' '}
              {currentAsset.height}
              {isDynamic ? ` · ${duration.toFixed(1)}s` : ''}
            </p>
          </div>
        </div>
        {!isProcedural && (
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={() => dispatch({ type: 'resetCrop', id: active.id })}
            title="恢复最大居中取景"
          >
            <RotateCcw size={13} aria-hidden="true" />
            重置构图
          </button>
        )}
      </div>

      <div
        ref={stageRef}
        className={`crop-stage ${playing && isDynamic ? 'is-playing' : ''}`}
      >
        <canvas ref={canvasRef} className="crop-canvas" aria-hidden="true" />

        {!mediaReady && (
          <div className="stage-loading" role="status">
            <LoaderCircle size={20} className="spin" aria-hidden="true" />
            <span>正在解码素材…</span>
          </div>
        )}

        {mediaReady && contentRect.w > 0 && !isProcedural && (
          <div
            className="crop-box"
            style={cropBoxStyle}
            role="group"
            tabIndex={0}
            aria-label="212 比 520 裁剪框：拖动移动，拖拽四角缩放，方向键微调"
            onPointerDown={(event) => beginDrag(event, 'move')}
            onKeyDown={handleCropKeyDown}
          >
            <span className="crop-grid crop-grid-v1" />
            <span className="crop-grid crop-grid-v2" />
            <span className="crop-grid crop-grid-h1" />
            <span className="crop-grid crop-grid-h2" />
            <span
              className="crop-handle handle-nw"
              onPointerDown={(event) => beginDrag(event, 'nw')}
            />
            <span
              className="crop-handle handle-ne"
              onPointerDown={(event) => beginDrag(event, 'ne')}
            />
            <span
              className="crop-handle handle-sw"
              onPointerDown={(event) => beginDrag(event, 'sw')}
            />
            <span
              className="crop-handle handle-se"
              onPointerDown={(event) => beginDrag(event, 'se')}
            />
          </div>
        )}

        <div className="stage-zoom-chip" aria-hidden="true">
          {Math.round(crop.w * currentAsset.width)} × {Math.round(crop.h * currentAsset.height)} px
        </div>

        <video
          ref={videoRef}
          className="video-engine"
          muted
          playsInline
          preload="auto"
          aria-hidden="true"
          tabIndex={-1}
        />
      </div>

      {!isProcedural && (
        <div className="zoom-row">
          <span className="control-label">缩放</span>
          <input
            type="range"
            className="range"
            min={100}
            max={MAX_ZOOM * 100}
            step={1}
            value={zoomPercent}
            style={rangeStyle(((zoomPercent - 100) / (MAX_ZOOM * 100 - 100)) * 100)}
            aria-label="裁剪缩放"
            onChange={(event) => handleZoom(Number(event.target.value))}
          />
          <span className="range-value">{zoomPercent}%</span>
        </div>
      )}

      {isProcedural ? (
        <div className="static-panel procedural-panel">
          <span className="static-icon" aria-hidden="true">
            <Sparkles size={16} />
          </span>
          <div>
            <strong>
              程序化动态模板 · {active.procedural ? getProceduralTemplateInfo(active.procedural.templateId).name : ''}
            </strong>
            <span>
              Canvas 2D 原生 212×520 实时逐帧绘制，无需裁剪；可在「程序化工坊」调整参数并输出统一 RGBA 帧序列。
            </span>
          </div>
        </div>
      ) : isDynamic ? (
        <div className="trim-panel">
          <div className="trim-head">
            <button
              type="button"
              className={`play-button ${playing ? 'is-playing' : ''}`}
              onClick={() => setPlaying((value) => !value)}
              aria-label={playing ? '暂停动态预览' : '播放动态预览'}
              title={playing ? '暂停预览' : '播放截取区间'}
            >
              {playing ? (
                <Pause size={14} aria-hidden="true" />
              ) : (
                <Play size={14} aria-hidden="true" />
              )}
            </button>
            <div className="trim-copy">
              <strong>动态截取</strong>
              <span>
                {trimStart.toFixed(1)}s – {trimEnd.toFixed(1)}s / 共 {duration.toFixed(1)}s
              </span>
            </div>
            <span className={`trim-state ${playing ? 'is-playing' : ''}`}>
              <Timer size={12} aria-hidden="true" />
              {playing ? '循环预览中' : '已暂停'}
            </span>
          </div>

          <div className="slider-row">
            <label htmlFor="trim-start">截取起点</label>
            <input
              id="trim-start"
              type="range"
              className="range"
              min={0}
              max={Math.max(0.01, maxStartRange)}
              step={0.05}
              value={Math.min(trimStart, maxStartRange)}
              disabled={maxStartRange <= 0.001}
              style={rangeStyle(startPercent)}
              onChange={(event) => handleTrimStart(Number(event.target.value))}
            />
            <span className="range-value">{trimStart.toFixed(1)}s</span>
          </div>

          <div className="slider-row">
            <label htmlFor="trim-duration">截取时长</label>
            <input
              id="trim-duration"
              type="range"
              className="range"
              min={minDuration}
              max={maxDuration}
              step={0.05}
              value={Math.min(Math.max(trimDuration, minDuration), maxDuration)}
              disabled={maxDuration - minDuration <= 0.001}
              style={rangeStyle(durationPercent)}
              onChange={(event) => handleTrimDuration(Number(event.target.value))}
            />
            <span className="range-value">{trimDuration.toFixed(1)}s</span>
          </div>
        </div>
      ) : (
        <div className="static-panel">
          <span className="static-icon" aria-hidden="true">
            <Move size={16} />
          </span>
          <div>
            <strong>自由构图，不做死板居中</strong>
            <span>拖动画框移动取景，拖拽四角或滑杆缩放；体积按 212×520 转码后体积预估。</span>
          </div>
        </div>
      )}
    </section>
  );
}
