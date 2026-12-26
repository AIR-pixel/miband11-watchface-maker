import { MAX_TRIM_DURATION, SCREEN_HEIGHT, SCREEN_WIDTH } from '../domain/constants';
import type { Wallpaper } from '../domain/types';
import {
  exportProceduralFrames,
  type FrameSequenceOptions,
  type RgbaFrameSequence,
} from '../procedural/frames';
import { findGifFrame } from './gif';
import { loadGifAsset, loadImage } from './mediaCache';

export type { FrameSequenceOptions, RgbaFrameSequence };
export { frameSequenceBytes } from '../procedural/frames';

function normalizeOptions(options: FrameSequenceOptions): { fps: number; duration: number; frameCount: number } {
  const fps = Math.min(60, Math.max(1, Math.round(options.fps || 12)));
  const duration = Math.min(MAX_TRIM_DURATION, Math.max(0.1, options.duration || 4));
  const frameCount = Math.max(1, Math.round(fps * duration));
  return { fps, duration: frameCount / fps, frameCount };
}

function drawCroppedToCanvas(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  wallpaper: Wallpaper,
): void {
  const { asset, crop } = wallpaper;
  const sx = crop.x * asset.width;
  const sy = crop.y * asset.height;
  const sw = Math.max(1, crop.w * asset.width);
  const sh = Math.max(1, crop.h * asset.height);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
}

function waitMediaEvent(
  target: HTMLMediaElement,
  name: string,
  timeoutMs: number,
  errorMessage: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      window.clearTimeout(timer);
      target.removeEventListener(name, onOk);
      target.removeEventListener('error', onError);
    };
    const onOk = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error(errorMessage));
    };
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('视频帧读取超时'));
    }, timeoutMs);
    target.addEventListener(name, onOk, { once: true });
    target.addEventListener('error', onError, { once: true });
  });
}

async function exportVideoFrames(
  wallpaper: Wallpaper,
  options: FrameSequenceOptions,
): Promise<RgbaFrameSequence> {
  const { fps, duration, frameCount } = normalizeOptions(options);
  const canvas = document.createElement('canvas');
  canvas.width = SCREEN_WIDTH;
  canvas.height = SCREEN_HEIGHT;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D 不可用');

  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  const frames: Uint8ClampedArray[] = [];

  try {
    const ready = waitMediaEvent(video, 'loadeddata', 10000, '视频加载失败');
    video.src = wallpaper.asset.url;
    video.load();
    await ready;

    const total = Number.isFinite(video.duration) && video.duration > 0
      ? video.duration
      : wallpaper.asset.duration ?? wallpaper.trimStart + duration;
    const maxTime = Math.max(0, total - 0.02);

    for (let i = 0; i < frameCount; i += 1) {
      const target = Math.min(maxTime, Math.max(0, wallpaper.trimStart + i / fps));
      if (Math.abs(video.currentTime - target) > 0.002) {
        const seeked = waitMediaEvent(video, 'seeked', 6000, '视频帧定位失败');
        video.currentTime = target;
        await seeked;
      }
      ctx.clearRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
      drawCroppedToCanvas(ctx, video, wallpaper);
      const imageData = ctx.getImageData(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
      frames.push(new Uint8ClampedArray(imageData.data));
    }
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }

  return { width: SCREEN_WIDTH, height: SCREEN_HEIGHT, fps, duration, frameCount, frames };
}

async function exportStaticSourceFrames(
  wallpaper: Wallpaper,
  source: CanvasImageSource,
  options: FrameSequenceOptions,
): Promise<RgbaFrameSequence> {
  const { fps, duration, frameCount } = normalizeOptions(options);
  const canvas = document.createElement('canvas');
  canvas.width = SCREEN_WIDTH;
  canvas.height = SCREEN_HEIGHT;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D 不可用');

  drawCroppedToCanvas(ctx, source, wallpaper);
  const pixels = new Uint8ClampedArray(
    ctx.getImageData(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT).data,
  );
  const frames: Uint8ClampedArray[] = [];
  for (let i = 0; i < frameCount; i += 1) {
    frames.push(new Uint8ClampedArray(pixels));
  }
  return { width: SCREEN_WIDTH, height: SCREEN_HEIGHT, fps, duration, frameCount, frames };
}

/**
 * 与 GIF / 视频 / 程序化模板统一的下阶段打包帧序列接口：
 * 对任意壁纸输出严格 212×520 RGBA 帧数组。
 */
export async function exportWallpaperFrames(
  wallpaper: Wallpaper,
  options: FrameSequenceOptions,
): Promise<RgbaFrameSequence> {
  const { asset } = wallpaper;

  if (asset.kind === 'procedural' && wallpaper.procedural) {
    return exportProceduralFrames(
      wallpaper.procedural.templateId,
      wallpaper.procedural.params,
      options,
    );
  }

  if (asset.kind === 'image') {
    const image = await loadImage(asset.url);
    return exportStaticSourceFrames(wallpaper, image, options);
  }

  if (asset.kind === 'gif') {
    const gif = await loadGifAsset(asset);
    const { fps, duration, frameCount } = normalizeOptions(options);
    const canvas = document.createElement('canvas');
    canvas.width = SCREEN_WIDTH;
    canvas.height = SCREEN_HEIGHT;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D 不可用');
    const total = Math.max(0.05, gif.duration);
    const frames: Uint8ClampedArray[] = [];
    for (let i = 0; i < frameCount; i += 1) {
      const time = Math.min(
        Math.max(0, total - 0.001),
        Math.max(0, wallpaper.trimStart + i / fps),
      );
      const frame = findGifFrame(gif, time);
      ctx.clearRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
      drawCroppedToCanvas(ctx, frame.canvas, wallpaper);
      const imageData = ctx.getImageData(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
      frames.push(new Uint8ClampedArray(imageData.data));
    }
    return { width: SCREEN_WIDTH, height: SCREEN_HEIGHT, fps, duration, frameCount, frames };
  }

  return exportVideoFrames(wallpaper, options);
}
