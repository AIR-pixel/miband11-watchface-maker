import { MAX_ZOOM, SCREEN_ASPECT } from './constants';
import type { CropRect } from './types';

export type CropDragMode = 'move' | 'nw' | 'ne' | 'sw' | 'se';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * 212:520 裁剪框在归一化坐标系中的几何关系：
 * 源宽 srcW、源高 srcH 时，h = w * k。
 */
export function cropGeometry(srcW: number, srcH: number) {
  const safeW = Math.max(1, srcW);
  const safeH = Math.max(1, srcH);
  const k = safeW / (SCREEN_ASPECT * safeH);
  const maxW = Math.min(1, 1 / k);
  const minW = maxW / MAX_ZOOM;
  return { k, maxW, minW };
}

/** 最大取景（刚好铺满 212×520），居中放置。 */
export function defaultCrop(srcW: number, srcH: number): CropRect {
  const { k, maxW } = cropGeometry(srcW, srcH);
  const w = maxW;
  const h = Math.min(1, w * k);
  return {
    x: (1 - w) / 2,
    y: (1 - h) / 2,
    w,
    h,
  };
}

export function clampCrop(crop: CropRect, srcW: number, srcH: number): CropRect {
  const { k, maxW, minW } = cropGeometry(srcW, srcH);
  const w = clamp(crop.w, minW, maxW);
  const h = Math.min(1, w * k);
  const x = clamp(crop.x, 0, Math.max(0, 1 - w));
  const y = clamp(crop.y, 0, Math.max(0, 1 - h));
  return { x, y, w, h };
}

export function cropZoom(crop: CropRect, srcW: number, srcH: number): number {
  const { maxW } = cropGeometry(srcW, srcH);
  return clamp(maxW / Math.max(0.0001, crop.w), 1, MAX_ZOOM);
}

/** 以裁剪框中心为锚点缩放。zoom=1 为最大取景，zoom=4 为放大 4 倍。 */
export function cropForZoom(crop: CropRect, zoom: number, srcW: number, srcH: number): CropRect {
  const { k, maxW, minW } = cropGeometry(srcW, srcH);
  const z = clamp(zoom, 1, MAX_ZOOM);
  const w = clamp(maxW / z, minW, maxW);
  const h = Math.min(1, w * k);
  const centerX = crop.x + crop.w / 2;
  const centerY = crop.y + crop.h / 2;
  return clampCrop(
    {
      x: centerX - w / 2,
      y: centerY - h / 2,
      w,
      h,
    },
    srcW,
    srcH,
  );
}

/** 拖拽移动或四角缩放，dx / dy 为归一化源素材坐标下的位移。 */
export function dragCrop(
  start: CropRect,
  mode: CropDragMode,
  dx: number,
  dy: number,
  srcW: number,
  srcH: number,
): CropRect {
  if (mode === 'move') {
    return clampCrop({ ...start, x: start.x + dx, y: start.y + dy }, srcW, srcH);
  }

  const { k, maxW, minW } = cropGeometry(srcW, srcH);
  const right = start.x + start.w;
  const bottom = start.y + start.h;

  let w = start.w;
  let x = start.x;
  let y = start.y;

  if (mode === 'se') {
    const maxAllowed = Math.min(maxW, 1 - start.x, (1 - start.y) / k);
    w = clamp(start.w + dx, minW, maxAllowed);
    x = start.x;
    y = start.y;
  } else if (mode === 'nw') {
    const maxAllowed = Math.min(maxW, right, bottom / k);
    w = clamp(start.w - dx, minW, maxAllowed);
    x = right - w;
    y = bottom - w * k;
  } else if (mode === 'ne') {
    const maxAllowed = Math.min(maxW, 1 - start.x, bottom / k);
    w = clamp(start.w + dx, minW, maxAllowed);
    x = start.x;
    y = bottom - w * k;
  } else {
    const maxAllowed = Math.min(maxW, right, (1 - start.y) / k);
    w = clamp(start.w - dx, minW, maxAllowed);
    x = right - w;
    y = start.y;
  }

  return clampCrop({ x, y, w, h: Math.min(1, w * k) }, srcW, srcH);
}

/** 把源素材以 contain 方式放进舞台，返回 CSS 像素坐标。 */
export function fitContain(
  stageW: number,
  stageH: number,
  srcW: number,
  srcH: number,
  padding = 0,
): Rect {
  const safeSrcW = Math.max(1, srcW);
  const safeSrcH = Math.max(1, srcH);
  const availW = Math.max(1, stageW - padding * 2);
  const availH = Math.max(1, stageH - padding * 2);
  const scale = Math.min(availW / safeSrcW, availH / safeSrcH);
  const w = safeSrcW * scale;
  const h = safeSrcH * scale;
  return {
    x: (stageW - w) / 2,
    y: (stageH - h) / 2,
    w,
    h,
  };
}
