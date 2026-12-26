import { SCREEN_HEIGHT, SCREEN_WIDTH } from '../domain/constants';
import type { TextPosition, Wallpaper } from '../domain/types';
import { renderProceduralFrame } from '../procedural/templates';
import { findGifFrame } from './gif';
import { loadGifAsset, loadImage } from './mediaCache';

const SAMPLE_W = 106;
const SAMPLE_H = 260;

interface RegionDef {
  position: TextPosition;
  label: string;
  y0: number;
  y1: number;
}

const REGION_DEFS: RegionDef[] = [
  { position: 'top', label: '顶部', y0: Math.round(0.04 * SAMPLE_H), y1: Math.round(0.32 * SAMPLE_H) },
  { position: 'center', label: '中部', y0: Math.round(0.37 * SAMPLE_H), y1: Math.round(0.65 * SAMPLE_H) },
  { position: 'bottom', label: '底部', y0: Math.round(0.70 * SAMPLE_H), y1: Math.round(0.96 * SAMPLE_H) },
];

export interface RegionMetric {
  position: TextPosition;
  label: string;
  /** 平均边缘梯度强度（越低越简洁）。 */
  edgeComplexity: number;
  /** 亮度方差（越低越干净）。 */
  luminanceVariance: number;
  /** 区域平均 WCAG 相对亮度 0–1。 */
  meanLuminance: number;
  /** 归一化后的纹理复杂度评分，越低越适合放文字。 */
  score: number;
}

export interface LayoutSuggestion {
  position: TextPosition;
  timeColor: string;
  dateColor: string;
  aodColor: string;
  /** 主屏时间色与区域背景的 WCAG 对比度。 */
  contrastRatio: number;
  /** AOD 字色与纯黑底的 WCAG 对比度。 */
  aodContrastRatio: number;
  needsStroke: boolean;
  explanation: string;
  regions: RegionMetric[];
}

interface HueInfo {
  h: number;
  s: number;
}

interface Bucket {
  count: number;
  r: number;
  g: number;
  b: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function srgbToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function hexToRgb(hex: string): [number, number, number] {
  const normalized = hex.replace('#', '').trim();
  const full =
    normalized.length === 3
      ? normalized
          .split('')
          .map((c) => c + c)
          .join('')
      : normalized;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if ([r, g, b].some((value) => Number.isNaN(value))) return [255, 255, 255];
  return [r, g, b];
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

export function contrastRatio(lumA: number, lumB: number): number {
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return { h: h * 60, s, l };
}

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp(s, 0, 1);
  const light = clamp(l, 0, 1);
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = light - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (value: number) =>
    Math.round((value + m) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function dominantHueInRegion(
  data: Uint8ClampedArray,
  width: number,
  y0: number,
  y1: number,
): HueInfo | null {
  const buckets = new Map<number, Bucket>();
  for (let y = y0; y < y1; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 128) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const bucket = buckets.get(key);
      if (bucket) {
        bucket.count += 1;
        bucket.r += r;
        bucket.g += g;
        bucket.b += b;
      } else {
        buckets.set(key, { count: 1, r, g, b });
      }
    }
  }

  let best: { h: number; s: number; score: number } | null = null;
  for (const bucket of buckets.values()) {
    const hsl = rgbToHsl(bucket.r / bucket.count, bucket.g / bucket.count, bucket.b / bucket.count);
    if (hsl.s < 0.12 || hsl.l < 0.08 || hsl.l > 0.94) continue;
    const score = Math.pow(bucket.count, 0.6) * hsl.s;
    if (!best || score > best.score) {
      best = { h: hsl.h, s: hsl.s, score };
    }
  }
  return best ? { h: best.h, s: best.s } : null;
}

/**
 * 纯前端显著性分析：把当前 212×520 画面分为上 / 中 / 下三个候选文字区，
 * 综合边缘复杂度与亮度方差找出最干净的区域，并按 WCAG 对比度推荐文字色。
 */
export function analyzeLayoutFromPixels(
  data: Uint8ClampedArray,
  width = SAMPLE_W,
  height = SAMPLE_H,
): LayoutSuggestion {
  const pixelCount = width * height;
  const gray = new Float32Array(pixelCount);
  const linearLum = new Float32Array(pixelCount);

  for (let i = 0; i < pixelCount; i += 1) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    gray[i] = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    linearLum[i] =
      0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
  }

  const rawMetrics = REGION_DEFS.map((def) => {
    const y0 = Math.max(1, def.y0);
    const y1 = Math.min(height - 1, def.y1);

    let edgeSum = 0;
    let edgeCount = 0;
    for (let y = y0; y < y1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const idx = y * width + x;
        const gx =
          gray[idx - width + 1] +
          2 * gray[idx + 1] +
          gray[idx + width + 1] -
          gray[idx - width - 1] -
          2 * gray[idx - 1] -
          gray[idx + width - 1];
        const gy =
          gray[idx + width - 1] +
          2 * gray[idx + width] +
          gray[idx + width + 1] -
          gray[idx - width - 1] -
          2 * gray[idx - width] -
          gray[idx - width + 1];
        edgeSum += Math.sqrt(gx * gx + gy * gy) / 4;
        edgeCount += 1;
      }
    }
    const edgeComplexity = edgeCount > 0 ? edgeSum / edgeCount : 0;

    let lumSum = 0;
    let graySum = 0;
    let count = 0;
    for (let y = def.y0; y < def.y1; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = y * width + x;
        lumSum += linearLum[idx];
        graySum += gray[idx];
        count += 1;
      }
    }
    const meanLuminance = count > 0 ? lumSum / count : 0;
    const meanGray = count > 0 ? graySum / count : 0;
    let varianceSum = 0;
    for (let y = def.y0; y < def.y1; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const diff = gray[y * width + x] - meanGray;
        varianceSum += diff * diff;
      }
    }
    const luminanceVariance = count > 0 ? varianceSum / count : 0;

    return {
      def,
      edgeComplexity,
      luminanceVariance,
      meanLuminance,
    };
  });

  const maxEdge = Math.max(...rawMetrics.map((item) => item.edgeComplexity), 1e-6);
  const maxVariance = Math.max(...rawMetrics.map((item) => item.luminanceVariance), 1e-6);

  const regions: RegionMetric[] = rawMetrics.map((item) => {
    const score =
      (item.edgeComplexity / maxEdge) * 0.58 + (item.luminanceVariance / maxVariance) * 0.42;
    return {
      position: item.def.position,
      label: item.def.label,
      edgeComplexity: item.edgeComplexity,
      luminanceVariance: item.luminanceVariance,
      meanLuminance: item.meanLuminance,
      score,
    };
  });

  let best = regions[0];
  for (const region of regions) {
    if (region.score < best.score) best = region;
  }

  const def = REGION_DEFS.find((item) => item.position === best.position) ?? REGION_DEFS[0];
  const hue = dominantHueInRegion(data, width, def.y0, def.y1);
  const bgLum = best.meanLuminance;

  const whiteContrast = contrastRatio(1, bgLum);
  const blackContrast = contrastRatio(0, bgLum);
  const darkBackground = whiteContrast >= blackContrast;

  let timeColor: string;
  let dateColor: string;
  let aodColor: string;

  if (darkBackground) {
    timeColor =
      hue && hue.s > 0.28 ? hslToHex(hue.h, 0.32, 0.95) : '#F8FAFC';
    if (contrastRatio(relativeLuminance(timeColor), bgLum) < 4.5) {
      timeColor = '#FFFFFF';
    }
    dateColor = hue && hue.s > 0.2 ? hslToHex(hue.h, 0.24, 0.85) : '#CBD5E1';
    if (contrastRatio(relativeLuminance(dateColor), bgLum) < 4.5) {
      dateColor = timeColor;
    }
    aodColor = hue && hue.s > 0.18 ? hslToHex(hue.h, clamp(hue.s, 0.45, 0.82), 0.72) : '#F3EFE7';
  } else {
    timeColor = hue && hue.s > 0.28 ? hslToHex(hue.h, 0.38, 0.14) : '#111827';
    if (contrastRatio(relativeLuminance(timeColor), bgLum) < 4.5) {
      timeColor = '#000000';
    }
    dateColor = hue && hue.s > 0.2 ? hslToHex(hue.h, 0.26, 0.26) : '#334155';
    if (contrastRatio(relativeLuminance(dateColor), bgLum) < 4.5) {
      dateColor = timeColor;
    }
    aodColor = hue && hue.s > 0.18 ? hslToHex(hue.h, clamp(hue.s, 0.45, 0.82), 0.72) : '#FFE3BD';
  }

  if (contrastRatio(relativeLuminance(aodColor), 0) < 7) {
    aodColor = darkBackground ? '#F3EFE7' : '#FFE3BD';
  }

  const finalContrast = contrastRatio(relativeLuminance(timeColor), bgLum);
  const aodContrast = contrastRatio(relativeLuminance(aodColor), 0);
  const needsStroke = finalContrast < 4.5 || best.score > 0.55;

  const explanation = `${best.label}区域纹理最简洁，已自动将时间移至${best.label}并匹配 ${timeColor}，对比度 ${finalContrast.toFixed(1)}:1${
    needsStroke ? '，并叠加极轻描边' : ''
  }`;

  return {
    position: best.position,
    timeColor,
    dateColor,
    aodColor,
    contrastRatio: finalContrast,
    aodContrastRatio: aodContrast,
    needsStroke,
    explanation,
    regions,
  };
}

function drawCroppedSample(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  wallpaper: Wallpaper,
): void {
  const { asset, crop } = wallpaper;
  const sx = crop.x * asset.width;
  const sy = crop.y * asset.height;
  const sw = Math.max(1, crop.w * asset.width);
  const sh = Math.max(1, crop.h * asset.height);
  ctx.clearRect(0, 0, SAMPLE_W, SAMPLE_H);
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, SAMPLE_W, SAMPLE_H);
}

function waitEvent(target: HTMLMediaElement, name: string, timeoutMs: number): Promise<void> {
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
      reject(new Error('视频帧读取失败'));
    };
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('视频帧读取超时'));
    }, timeoutMs);
    target.addEventListener(name, onOk, { once: true });
    target.addEventListener('error', onError, { once: true });
  });
}

async function sampleVideoFrame(wallpaper: Wallpaper): Promise<CanvasImageSource | null> {
  const { asset, trimStart, trimDuration } = wallpaper;
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  try {
    const ready = waitEvent(video, 'loadeddata', 8000);
    video.src = asset.url;
    video.load();
    await ready;
    const target = Math.min(
      Math.max(0, asset.duration ? asset.duration - 0.05 : trimStart + 0.1),
      trimStart + Math.min(0.12, trimDuration / 2),
    );
    if (target > 0.002) {
      const seeked = waitEvent(video, 'seeked', 5000);
      video.currentTime = target;
      await seeked;
    }
    return video;
  } catch {
    return null;
  }
}

function renderProceduralSample(wallpaper: Wallpaper): CanvasImageSource | null {
  if (!wallpaper.procedural) return null;
  const canvas = document.createElement('canvas');
  canvas.width = SCREEN_WIDTH;
  canvas.height = SCREEN_HEIGHT;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  renderProceduralFrame(
    ctx,
    wallpaper.procedural.templateId,
    wallpaper.procedural.params,
    1.2,
  );
  return canvas;
}

export async function suggestLayoutForWallpaper(
  wallpaper: Wallpaper,
): Promise<LayoutSuggestion | null> {
  const { asset } = wallpaper;
  let source: CanvasImageSource | null = null;
  let cleanupVideo: HTMLVideoElement | null = null;

  try {
    if (asset.kind === 'procedural') {
      source = renderProceduralSample(wallpaper);
    } else if (asset.kind === 'image') {
      source = await loadImage(asset.url);
    } else if (asset.kind === 'gif') {
      const gif = await loadGifAsset(asset);
      source = findGifFrame(gif, wallpaper.trimStart).canvas;
    } else {
      const video = await sampleVideoFrame(wallpaper);
      if (!video) return null;
      cleanupVideo = video as HTMLVideoElement;
      source = video;
    }

    if (!source) return null;

    const canvas = document.createElement('canvas');
    canvas.width = SAMPLE_W;
    canvas.height = SAMPLE_H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    drawCroppedSample(ctx, source, wallpaper);
    const imageData = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H);
    return analyzeLayoutFromPixels(imageData.data, SAMPLE_W, SAMPLE_H);
  } catch {
    return null;
  } finally {
    if (cleanupVideo) {
      cleanupVideo.pause();
      cleanupVideo.removeAttribute('src');
      cleanupVideo.load();
    }
  }
}
