import type { MediaAsset } from '../domain/types';
import { decodeGif, type DecodedGif } from './gif';

const imageCache = new Map<string, HTMLImageElement>();
const imageLoads = new Map<string, Promise<HTMLImageElement>>();
const gifCache = new Map<string, DecodedGif>();
const gifLoads = new Map<string, Promise<DecodedGif>>();

export function loadImage(url: string): Promise<HTMLImageElement> {
  const cached = imageCache.get(url);
  if (cached) return Promise.resolve(cached);

  const pending = imageLoads.get(url);
  if (pending) return pending;

  const promise = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      imageCache.set(url, img);
      imageLoads.delete(url);
      resolve(img);
    };
    img.onerror = () => {
      imageLoads.delete(url);
      reject(new Error('图片加载失败'));
    };
    img.src = url;
  });

  imageLoads.set(url, promise);
  return promise;
}

export function getCachedImage(url: string): HTMLImageElement | null {
  return imageCache.get(url) ?? null;
}

export async function loadGifAsset(asset: MediaAsset): Promise<DecodedGif> {
  const cached = gifCache.get(asset.url);
  if (cached) return cached;

  const pending = gifLoads.get(asset.url);
  if (pending) return pending;

  const promise = (async () => {
    const response = await fetch(asset.url);
    if (!response.ok) throw new Error('GIF 读取失败');
    const buffer = await response.arrayBuffer();
    const decoded = decodeGif(buffer);
    gifCache.set(asset.url, decoded);
    return decoded;
  })();

  gifLoads.set(asset.url, promise);
  try {
    return await promise;
  } finally {
    gifLoads.delete(asset.url);
  }
}

export function primeGifCache(url: string, gif: DecodedGif): void {
  gifCache.set(url, gif);
}

export function getCachedGif(url: string): DecodedGif | null {
  return gifCache.get(url) ?? null;
}

/** 删除壁纸时释放对应的缓存与 Object URL，避免内存泄漏。 */
export function evictMedia(url: string): void {
  imageCache.delete(url);
  gifCache.delete(url);
  imageLoads.delete(url);
  gifLoads.delete(url);
  if (url.startsWith('blob:')) {
    URL.revokeObjectURL(url);
  }
}
