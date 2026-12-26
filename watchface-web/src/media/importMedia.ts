import { createWallpaperFromAsset, makeId } from '../domain/defaults';
import type { AssetKind, MediaAsset, Wallpaper } from '../domain/types';
import { decodeGif } from './gif';
import { primeGifCache } from './mediaCache';
import {
  makeThumbnailDataUrl,
  makeVideoPlaceholderThumbnail,
} from './thumbnails';

export interface ImportResult {
  wallpapers: Wallpaper[];
  errors: string[];
}

const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const IMAGE_EXT = /\.(png|jpe?g|webp)$/i;
const GIF_EXT = /\.gif$/i;
const VIDEO_EXT = /\.(mp4|webm|mov)$/i;

export function detectAssetKind(file: File): AssetKind | null {
  const type = file.type.toLowerCase();
  const name = file.name;
  if (type === 'image/gif' || GIF_EXT.test(name)) return 'gif';
  if (IMAGE_MIMES.has(type) || IMAGE_EXT.test(name)) return 'image';
  if (VIDEO_MIMES.has(type) || VIDEO_EXT.test(name)) return 'video';
  return null;
}

export async function importFiles(files: File[]): Promise<ImportResult> {
  const wallpapers: Wallpaper[] = [];
  const errors: string[] = [];

  for (const file of files) {
    try {
      const wallpaper = await importSingleFile(file);
      wallpapers.push(wallpaper);
    } catch (error) {
      const reason = error instanceof Error ? error.message : '解析失败';
      errors.push(`${file.name}：${reason}`);
    }
  }

  return { wallpapers, errors };
}

async function importSingleFile(file: File): Promise<Wallpaper> {
  const kind = detectAssetKind(file);
  if (!kind) {
    throw new Error('不支持的文件格式');
  }

  const url = URL.createObjectURL(file);
  try {
    if (kind === 'image') {
      return await importImage(file, url);
    }
    if (kind === 'gif') {
      return await importGif(file, url);
    }
    return await importVideo(file, url);
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

async function importImage(file: File, url: string): Promise<Wallpaper> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = () => reject(new Error('图片解码失败，请检查文件是否损坏'));
    element.src = url;
  });

  if (!img.naturalWidth || !img.naturalHeight) {
    throw new Error('无法读取图片尺寸');
  }

  const thumbnail = makeThumbnailDataUrl(img, img.naturalWidth, img.naturalHeight);
  const asset: MediaAsset = {
    id: makeId('asset'),
    name: file.name,
    kind: 'image',
    mime: file.type || 'image/*',
    size: file.size,
    url,
    width: img.naturalWidth,
    height: img.naturalHeight,
    duration: null,
  };

  return createWallpaperFromAsset(asset, thumbnail);
}

async function importGif(file: File, url: string): Promise<Wallpaper> {
  const buffer = await file.arrayBuffer();
  const gif = decodeGif(buffer);
  primeGifCache(url, gif);

  const thumbnail = makeThumbnailDataUrl(gif.frames[0].canvas, gif.width, gif.height);
  const asset: MediaAsset = {
    id: makeId('asset'),
    name: file.name,
    kind: 'gif',
    mime: 'image/gif',
    size: file.size,
    url,
    width: gif.width,
    height: gif.height,
    duration: gif.duration,
  };

  return createWallpaperFromAsset(asset, thumbnail);
}

async function importVideo(file: File, url: string): Promise<Wallpaper> {
  const meta = await probeVideo(url);
  const thumbnail = await captureVideoThumbnail(url, meta.duration);

  const asset: MediaAsset = {
    id: makeId('asset'),
    name: file.name,
    kind: 'video',
    mime: file.type || 'video/mp4',
    size: file.size,
    url,
    width: meta.width,
    height: meta.height,
    duration: meta.duration,
  };

  return createWallpaperFromAsset(asset, thumbnail);
}

function waitForMediaEvent(
  media: HTMLMediaElement,
  eventName: string,
  timeoutMs: number,
  timeoutMessage: string,
  errorMessage: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      window.clearTimeout(timer);
      media.removeEventListener(eventName, onSuccess);
      media.removeEventListener('error', onError);
    };
    const onSuccess = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error(errorMessage));
    };
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error(timeoutMessage));
    }, timeoutMs);

    media.addEventListener(eventName, onSuccess, { once: true });
    media.addEventListener('error', onError, { once: true });
  });
}

async function probeVideo(url: string): Promise<{ width: number; height: number; duration: number }> {
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  video.playsInline = true;

  try {
    const metadataReady = waitForMediaEvent(
      video,
      'loadedmetadata',
      12000,
      '视频解析超时',
      '当前浏览器无法解码该视频编码，建议转为 H.264 MP4 后重试',
    );
    video.src = url;
    video.load();
    await metadataReady;

    let duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      // 部分 WebM 文件头不写时长，跳到末尾迫使浏览器解析出 duration。
      duration = await new Promise<number>((resolve) => {
        const finish = (value: number) => {
          window.clearTimeout(timer);
          video.removeEventListener('durationchange', onUpdate);
          video.removeEventListener('timeupdate', onUpdate);
          resolve(value);
        };
        const onUpdate = () => {
          if (Number.isFinite(video.duration) && video.duration > 0) {
            finish(video.duration);
          }
        };
        const timer = window.setTimeout(() => finish(0), 4000);
        video.addEventListener('durationchange', onUpdate);
        video.addEventListener('timeupdate', onUpdate);
        try {
          video.currentTime = 1e7;
        } catch {
          finish(0);
        }
      });
    }

    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error('无法读取视频时长');
    }
    if (!video.videoWidth || !video.videoHeight) {
      throw new Error('无法读取视频尺寸');
    }

    return {
      width: video.videoWidth,
      height: video.videoHeight,
      duration,
    };
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

async function captureVideoThumbnail(url: string, duration: number): Promise<string> {
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;

  try {
    const frameReady = waitForMediaEvent(
      video,
      'loadeddata',
      10000,
      '视频首帧读取超时',
      '视频首帧读取失败',
    );
    video.src = url;
    video.load();
    await frameReady;

    const seekTarget = Math.min(0.1, Math.max(0, duration / 2));
    if (seekTarget > 0.001) {
      const seeked = waitForMediaEvent(
        video,
        'seeked',
        6000,
        '视频首帧定位超时',
        '视频首帧定位失败',
      );
      video.currentTime = seekTarget;
      await seeked;
    }

    if (video.videoWidth && video.videoHeight) {
      return makeThumbnailDataUrl(video, video.videoWidth, video.videoHeight);
    }
    return makeVideoPlaceholderThumbnail();
  } catch {
    return makeVideoPlaceholderThumbnail();
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}
