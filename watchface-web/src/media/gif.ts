import { decompressFrames, parseGIF } from 'gifuct-js';
import {
  MAX_GIF_DECODED_PIXELS,
  MAX_GIF_DIMENSION,
  MAX_GIF_FILE_BYTES,
  MAX_GIF_FRAMES,
} from '../domain/resourceLimits.ts';

export interface GifFrame {
  canvas: HTMLCanvasElement;
  start: number;
  end: number;
}

export interface DecodedGif {
  width: number;
  height: number;
  frames: GifFrame[];
  duration: number;
}

/**
 * 把 GIF 字节流解码为已经按 disposal 规则合成好的完整帧序列。
 * 后续裁剪、截取起点/时长、调色与缩略图都直接复用这些帧。
 */
export function decodeGif(buffer: ArrayBuffer): DecodedGif {
  if (buffer.byteLength > MAX_GIF_FILE_BYTES) {
    throw new Error(
      `GIF 文件过大（${(buffer.byteLength / 1024 / 1024).toFixed(1)} MB），上限为 ${MAX_GIF_FILE_BYTES / 1024 / 1024} MB`,
    );
  }
  const parsed = parseGIF(buffer);
  const width = parsed.lsd.width;
  const height = parsed.lsd.height;
  if (!width || !height) {
    throw new Error('无法读取 GIF 尺寸');
  }
  if (width > MAX_GIF_DIMENSION || height > MAX_GIF_DIMENSION) {
    throw new Error(
      `GIF 尺寸 ${width}×${height} 超过安全上限 ${MAX_GIF_DIMENSION}×${MAX_GIF_DIMENSION}`,
    );
  }
  const parsedFrames = parsed.frames ?? [];
  if (!parsedFrames.length) {
    throw new Error('GIF 中没有可用的帧');
  }
  if (parsedFrames.length > MAX_GIF_FRAMES) {
    throw new Error(`GIF 帧数 ${parsedFrames.length} 超过安全上限 ${MAX_GIF_FRAMES}`);
  }
  let cumulativePixels = 0;
  for (const frame of parsedFrames as Array<{
    dims?: { left: number; top: number; width: number; height: number };
    left?: number;
    top?: number;
    width?: number;
    height?: number;
  }>) {
    const dims = frame.dims ?? {
      left: frame.left ?? 0,
      top: frame.top ?? 0,
      width: frame.width ?? width,
      height: frame.height ?? height,
    };
    if (
      dims.width <= 0 ||
      dims.height <= 0 ||
      dims.left < 0 ||
      dims.top < 0 ||
      dims.left + dims.width > width ||
      dims.top + dims.height > height
    ) {
      throw new Error('GIF 图块尺寸越界或为零');
    }
    cumulativePixels += dims.width * dims.height;
    if (cumulativePixels > MAX_GIF_DECODED_PIXELS) {
      throw new Error('GIF 累计解码像素超出安全上限，请压缩或裁剪素材后重试');
    }
  }
  const rawFrames = decompressFrames(parsed, true);
  if (!rawFrames.length) {
    throw new Error('GIF 中没有可用的帧');
  }

  const work = document.createElement('canvas');
  work.width = width;
  work.height = height;
  const ctx = work.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('当前浏览器无法创建画布上下文');
  }

  let previousSnapshot: ImageData | null = null;
  let pendingDisposal: { type: number; left: number; top: number; width: number; height: number } | null =
    null;

  const frames: GifFrame[] = [];
  let cursorMs = 0;

  for (const raw of rawFrames) {
    if (pendingDisposal) {
      if (pendingDisposal.type === 2) {
        ctx.clearRect(
          pendingDisposal.left,
          pendingDisposal.top,
          pendingDisposal.width,
          pendingDisposal.height,
        );
      } else if (pendingDisposal.type === 3 && previousSnapshot) {
        ctx.putImageData(previousSnapshot, 0, 0);
      }
      pendingDisposal = null;
    }

    const disposalType = raw.disposalType ?? 0;
    if (disposalType === 3) {
      previousSnapshot = ctx.getImageData(0, 0, width, height);
    }

    const { dims, patch } = raw;
    if (dims.width > 0 && dims.height > 0 && patch && patch.length >= dims.width * dims.height * 4) {
      const patchCanvas = document.createElement('canvas');
      patchCanvas.width = dims.width;
      patchCanvas.height = dims.height;
      const patchCtx = patchCanvas.getContext('2d');
      if (patchCtx) {
        const pixels = new Uint8ClampedArray(dims.width * dims.height * 4);
        pixels.set(patch.subarray(0, pixels.length));
        patchCtx.putImageData(new ImageData(pixels, dims.width, dims.height), 0, 0);
        ctx.drawImage(patchCanvas, dims.left, dims.top);
      }
    }

    const snapshot = document.createElement('canvas');
    snapshot.width = width;
    snapshot.height = height;
    snapshot.getContext('2d')?.drawImage(work, 0, 0);

    const delayMs = Math.max(20, raw.delay || 80);
    frames.push({
      canvas: snapshot,
      start: cursorMs / 1000,
      end: (cursorMs + delayMs) / 1000,
    });
    cursorMs += delayMs;

    pendingDisposal = {
      type: disposalType,
      left: dims.left,
      top: dims.top,
      width: dims.width,
      height: dims.height,
    };
  }

  if (!frames.length) {
    throw new Error('GIF 解码失败');
  }

  return {
    width,
    height,
    frames,
    duration: Math.max(0.05, cursorMs / 1000),
  };
}

/** 按时间（秒）找到对应 GIF 帧；超出范围时钳制到首/尾帧。 */
export function findGifFrame(gif: DecodedGif, time: number): GifFrame {
  const { frames } = gif;
  if (time <= frames[0].start) return frames[0];
  const last = frames[frames.length - 1];
  if (time >= last.end) return last;

  let low = 0;
  let high = frames.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const frame = frames[mid];
    if (time < frame.start) {
      high = mid - 1;
    } else if (time >= frame.end) {
      low = mid + 1;
    } else {
      return frame;
    }
  }
  return frames[Math.min(frames.length - 1, Math.max(0, low))];
}
