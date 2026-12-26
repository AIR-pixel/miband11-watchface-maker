import { SCREEN_HEIGHT, SCREEN_WIDTH } from '../domain/constants';
import type { ProceduralParamsMap, ProceduralTemplateId } from '../domain/types';
import { renderProceduralFrame } from './templates';

export interface FrameSequenceOptions {
  /** 每秒帧数。 */
  fps: number;
  /** 总时长（秒）。 */
  duration: number;
}

/**
 * 与 GIF / 视频统一的下阶段打包帧序列接口。
 * 每帧严格为 212×520 的 RGBA 像素数组（长度 212 * 520 * 4）。
 */
export interface RgbaFrameSequence {
  width: number;
  height: number;
  fps: number;
  duration: number;
  frameCount: number;
  frames: Uint8ClampedArray[];
}

export const FRAME_RGBA_BYTES = SCREEN_WIDTH * SCREEN_HEIGHT * 4;

function normalizeOptions(options: FrameSequenceOptions): { fps: number; duration: number; frameCount: number } {
  const fps = Math.min(60, Math.max(1, Math.round(options.fps || 12)));
  const duration = Math.min(30, Math.max(0.1, options.duration || 4));
  const frameCount = Math.max(1, Math.round(fps * duration));
  return { fps, duration: frameCount / fps, frameCount };
}

/**
 * 程序化动态模板统一帧序列导出函数：
 * 按指定 fps 与时长逐帧渲染，输出严格的 212×520 RGBA 帧数组。
 */
export function exportProceduralFrames<T extends ProceduralTemplateId>(
  templateId: T,
  params: ProceduralParamsMap[T],
  options: FrameSequenceOptions,
): RgbaFrameSequence {
  const { fps, duration, frameCount } = normalizeOptions(options);

  const canvas = document.createElement('canvas');
  canvas.width = SCREEN_WIDTH;
  canvas.height = SCREEN_HEIGHT;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Canvas 2D 不可用，无法导出帧序列');
  }

  const frames: Uint8ClampedArray[] = [];
  for (let i = 0; i < frameCount; i += 1) {
    const time = i / fps;
    ctx.clearRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
    renderProceduralFrame(ctx, templateId, params, time);
    const imageData = ctx.getImageData(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
    frames.push(new Uint8ClampedArray(imageData.data));
  }

  return {
    width: SCREEN_WIDTH,
    height: SCREEN_HEIGHT,
    fps,
    duration,
    frameCount,
    frames,
  };
}

export function frameSequenceBytes(sequence: RgbaFrameSequence): number {
  return sequence.frames.reduce((sum, frame) => sum + frame.byteLength, 0);
}
