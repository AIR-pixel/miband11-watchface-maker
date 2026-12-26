import {
  BASE_EXPORT_FPS,
  GIF_PREP_FPS,
  PROCEDURAL_LOOP_SECONDS,
  SCREEN_HEIGHT,
  SCREEN_WIDTH,
} from '../domain/constants.ts';
import type { Wallpaper } from '../domain/types.ts';
import { exportWallpaperFrames } from '../media/frameSequence.ts';

export { BASE_EXPORT_FPS } from '../domain/constants.ts';

export interface PreparedWallpaper {
  id: string;
  name: string;
  static: boolean;
  duration: number;
  frames: ArrayBuffer[];
}

export interface PreparedFrames {
  width: number;
  height: number;
  baseFps: number;
  wallpapers: PreparedWallpaper[];
}

function toTransferableBuffer(frame: Uint8ClampedArray): ArrayBuffer {
  const buffer = frame.buffer;
  if (
    buffer instanceof ArrayBuffer &&
    frame.byteOffset === 0 &&
    frame.byteLength === buffer.byteLength
  ) {
    return buffer;
  }
  const copy = new Uint8Array(frame.byteLength);
  copy.set(frame);
  return copy.buffer;
}

/**
 * 在主线程抽取 212×520 RGBA 帧序列，随后零拷贝转移给 Web Worker 编码打包。
 * 静态图片固定 1 帧；GIF / 视频按截取时长；程序化模板按完整循环时长。
 */
export async function prepareExportFrames(
  wallpapers: Wallpaper[],
  baseFps = BASE_EXPORT_FPS,
  onProgress?: (done: number, total: number) => void,
): Promise<PreparedFrames> {
  const result: PreparedWallpaper[] = [];
  const total = wallpapers.length;
  for (let index = 0; index < wallpapers.length; index += 1) {
    const wallpaper = wallpapers[index];
    const isStatic = wallpaper.asset.kind === 'image';
    const duration = isStatic
      ? 0
      : wallpaper.asset.kind === 'procedural'
        ? wallpaper.procedural?.duration ?? PROCEDURAL_LOOP_SECONDS
        : Math.max(0.1, wallpaper.trimDuration || 4);
    // GIF / 回导帧序列以更高内部帧率准备，避免 8 fps 等离散源在导出时被二次降采样丢帧。
    const prepFps =
      wallpaper.asset.kind === 'gif' ? Math.max(baseFps, GIF_PREP_FPS) : baseFps;
    const sequence = await exportWallpaperFrames(wallpaper, {
      fps: isStatic ? 1 : prepFps,
      duration: isStatic ? 1 : duration,
    });
    result.push({
      id: wallpaper.id,
      name: wallpaper.asset.name,
      static: isStatic,
      duration: isStatic ? 0 : sequence.duration,
      frames: sequence.frames.map((frame) => toTransferableBuffer(frame)),
    });
    onProgress?.(index + 1, total);
  }
  return {
    width: SCREEN_WIDTH,
    height: SCREEN_HEIGHT,
    baseFps: Math.max(baseFps, wallpapers.some((item) => item.asset.kind === 'gif') ? GIF_PREP_FPS : baseFps),
    wallpapers: result,
  };
}
