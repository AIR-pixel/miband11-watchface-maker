import { useEffect, useRef, useState } from 'react';
import { MoonStar, MousePointerClick, Sun } from 'lucide-react';
import { SCREEN_HEIGHT, SCREEN_WIDTH } from '../domain/constants';
import { useClock } from '../hooks/useClock';
import { useVideoPlayer } from '../hooks/useVideoPlayer';
import { findGifFrame, type DecodedGif } from '../media/gif';
import { loadGifAsset, loadImage } from '../media/mediaCache';
import { formatClock, renderWatchface, type WatchfaceFrame } from '../render/watchfaceRenderer';
import { useToast } from '../state/ToastContext';
import { useWorkshop } from '../state/WorkshopContext';
import { Segmented } from './Controls';

function stripExtension(name: string): string {
  return name.replace(/\.[^./\\]+$/, '');
}

export function Simulator({ isActive = true }: { isActive?: boolean }) {
  const {
    state,
    active,
    setPreviewMode,
    selectWallpaper,
    cycleWallpaper,
  } = useWorkshop();
  const { notify } = useToast();
  const clock = useClock();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [gif, setGif] = useState<DecodedGif | null>(null);
  const [flash, setFlash] = useState<{ key: number; text: string } | null>(null);
  const flashTimer = useRef<number | null>(null);

  const asset = active?.asset ?? null;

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
  const { videoRef } = useVideoPlayer(videoAsset, {
    playing: isActive && state.previewMode === 'main',
    start: active?.trimStart ?? 0,
    duration: active?.trimDuration ?? 0,
  });

  const latestRef = useRef({ active, image, gif, mode: state.previewMode, aodMaster: state.aodMasterEnabled });
  latestRef.current = {
    active,
    image,
    gif,
    mode: state.previewMode,
    aodMaster: state.aodMasterEnabled,
  };

  useEffect(() => {
    if (!isActive) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    const draw = () => {
      const current = latestRef.current;
      const now = new Date();
      let frame: WatchfaceFrame | null = null;

      if (current.active) {
        const kind = current.active.asset.kind;
        if (kind === 'procedural') {
          frame = { proceduralTime: performance.now() / 1000 };
        } else if (kind === 'image') {
          frame = { image: current.image };
        } else if (kind === 'gif') {
          if (current.gif) {
            const trimDuration = Math.max(0.05, current.active.trimDuration);
            const elapsed = (performance.now() / 1000) % trimDuration;
            const total = current.active.asset.duration ?? trimDuration;
            const time = Math.min(Math.max(0, total - 0.001), current.active.trimStart + elapsed);
            frame = { gifFrame: findGifFrame(current.gif, time).canvas };
          } else {
            frame = {};
          }
        } else {
          frame = { video: videoRef.current };
        }
      }

      renderWatchface(ctx, {
        mode: current.mode,
        now,
        wallpaper: current.active,
        frame,
        aodActive: current.aodMaster && Boolean(current.active?.aod.enabled),
      });

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [videoRef, isActive]);

  useEffect(
    () => () => {
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
    },
    [],
  );

  const showFlash = (text: string) => {
    setFlash({ key: Date.now(), text });
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(null), 1300);
  };

  const handleScreenClick = () => {
    if (state.wallpapers.length === 0) {
      notify('还没有壁纸，先在右侧导入素材吧', 'info');
      return;
    }
    if (state.wallpapers.length === 1) {
      notify('再添加一张壁纸，轻点屏幕就能切换预览', 'info');
      return;
    }
    const next = cycleWallpaper(1);
    if (next) showFlash(stripExtension(next.asset.name));
  };

  const currentName = active ? stripExtension(active.asset.name) : '等待导入素材';

  return (
    <section className="simulator-card" aria-label="小米手环 11 真机模拟器">
      <div className="sim-head">
        <div className="sim-title">
          <span className="live-dot" aria-hidden="true" />
          设备模拟预览
        </div>
        <div className="sim-clock" title="实时本地时间，每秒跳动">
          <span className="sim-clock-dot" aria-hidden="true" />
          {formatClock(clock, true)}
        </div>
      </div>

      <Segmented
        ariaLabel="预览模式"
        className="sim-mode"
        value={state.previewMode}
        onChange={(mode) => setPreviewMode(mode)}
        options={[
          {
            value: 'main',
            label: (
              <>
                <Sun size={14} aria-hidden="true" />
                亮屏主表盘
              </>
            ),
          },
          {
            value: 'aod',
            label: (
              <>
                <MoonStar size={14} aria-hidden="true" />
                息屏 AOD
              </>
            ),
          },
        ]}
      />

      <div className="device-stage">
        <div className="stage-orb stage-orb-a" aria-hidden="true" />
        <div className="stage-orb stage-orb-b" aria-hidden="true" />

        <div className="device">
          <div className="strap strap-top" aria-hidden="true">
            <span className="strap-highlight" />
          </div>

          <div className="device-case">
            <span className="case-slit" aria-hidden="true" />
            <span className="case-button" aria-hidden="true" />
            <div className="screen-frame">
              <button
                type="button"
                className="watch-screen"
                onClick={handleScreenClick}
                aria-label={`表盘屏幕，当前壁纸 ${currentName}，轻点切换下一张壁纸`}
              >
                <canvas
                  ref={canvasRef}
                  className="watch-canvas"
                  width={SCREEN_WIDTH}
                  height={SCREEN_HEIGHT}
                />
                <span className="screen-glare" aria-hidden="true" />
                {flash && (
                  <span key={flash.key} className="screen-flash" aria-hidden="true">
                    {flash.text}
                  </span>
                )}
              </button>
            </div>
          </div>

          <div className="strap strap-bottom" aria-hidden="true">
            <span className="strap-highlight" />
            <span className="strap-hole" />
            <span className="strap-hole" />
            <span className="strap-hole" />
          </div>
        </div>

        <div className="sim-caption">
          {SCREEN_WIDTH} × {SCREEN_HEIGHT} px <i /> AMOLED <i /> Vela OS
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

      <div className="sim-footer">
        <div className="sim-dots" role="tablist" aria-label="切换预览壁纸">
          {state.wallpapers.map((wallpaper) => {
            const isActive = wallpaper.id === active?.id;
            return (
              <button
                key={wallpaper.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-label={`预览 ${stripExtension(wallpaper.asset.name)}`}
                title={stripExtension(wallpaper.asset.name)}
                className={`sim-dot ${isActive ? 'is-active' : ''}`}
                onClick={() => selectWallpaper(wallpaper.id)}
              />
            );
          })}
          {state.wallpapers.length === 0 && <span className="sim-dot is-empty" aria-hidden="true" />}
        </div>
        <div className="sim-hint">
          <span className="sim-current" title={currentName}>
            {currentName}
          </span>
          <span className="sim-click-hint">
            <MousePointerClick size={13} aria-hidden="true" />
            轻点屏幕切换
          </span>
        </div>
      </div>
    </section>
  );
}
