import {
  BASE_EXPORT_FPS,
  BUDGET_BYTES,
  ESTIMATED_FRAME_BYTES,
  ESTIMATED_STATIC_FRAME_BYTES,
  FIXED_OVERHEAD_BYTES,
  GIF_PREP_FPS,
  PROCEDURAL_LOOP_SECONDS,
  SCREEN_HEIGHT,
  SCREEN_WIDTH,
} from './constants.ts';
import type { Wallpaper } from './types.ts';

/** 计算按当前参数准备帧序列预计占用的 RGBA 字节数（用于导出前内存预检）。 */
export function estimatePreparation(
  wallpapers: Wallpaper[],
  baseFps = BASE_EXPORT_FPS,
): { frames: number; bytes: number } {
  let frames = 0;
  for (const wallpaper of wallpapers) {
    if (wallpaper.asset.kind === 'image') {
      frames += 1;
      continue;
    }
    const duration =
      wallpaper.asset.kind === 'procedural'
        ? wallpaper.procedural?.duration ?? PROCEDURAL_LOOP_SECONDS
        : Math.max(0.1, wallpaper.trimDuration || 4);
    const fps = wallpaper.asset.kind === 'gif' ? Math.max(baseFps, GIF_PREP_FPS) : baseFps;
    frames += Math.max(1, Math.round(duration * fps));
  }
  return { frames, bytes: frames * SCREEN_WIDTH * SCREEN_HEIGHT * 4 };
}

export type BudgetStatus = 'ok' | 'near' | 'over';

export interface StorageSummary {
  baseBytes: number;
  assetsBytes: number;
  totalBytes: number;
  budgetBytes: number;
  remainingBytes: number;
  overflowBytes: number;
  ratio: number;
  percent: number;
  status: BudgetStatus;
}

/** 按导出基准帧率估算动态壁纸的帧数（与导出弹层取帧规则一致）。 */
export function estimateWallpaperFrames(wallpaper: Wallpaper): number {
  const { asset, trimDuration } = wallpaper;
  if (asset.kind === 'image') return 1;
  if (asset.kind === 'procedural') {
    return Math.max(1, Math.round(PROCEDURAL_LOOP_SECONDS * BASE_EXPORT_FPS));
  }
  const duration = Math.max(0.1, trimDuration || 4);
  return Math.max(1, Math.round(duration * BASE_EXPORT_FPS));
}

/**
 * 预估单张壁纸转码后的体积：
 * - 静态图片：不再累加原始文件字节，统一按 212×520 单帧转码体积估算；
 * - 程序化模板：取模板预估值；
 * - GIF / 视频：按当前估算帧数 × 单帧转码估算字节计算，与导出弹层保持同一量级。
 */
export function estimateWallpaperBytes(wallpaper: Wallpaper): number {
  const { asset } = wallpaper;
  if (asset.kind === 'image') {
    return ESTIMATED_STATIC_FRAME_BYTES;
  }
  if (asset.kind === 'procedural') {
    return asset.size;
  }
  return estimateWallpaperFrames(wallpaper) * ESTIMATED_FRAME_BYTES;
}

export function summarizeStorage(wallpapers: Wallpaper[]): StorageSummary {
  const baseBytes = FIXED_OVERHEAD_BYTES;
  const assetsBytes = wallpapers.reduce((sum, item) => sum + estimateWallpaperBytes(item), 0);
  const totalBytes = baseBytes + assetsBytes;
  const ratio = totalBytes / BUDGET_BYTES;
  const status: BudgetStatus = ratio > 1 ? 'over' : ratio >= 0.85 ? 'near' : 'ok';
  return {
    baseBytes,
    assetsBytes,
    totalBytes,
    budgetBytes: BUDGET_BYTES,
    remainingBytes: Math.max(0, BUDGET_BYTES - totalBytes),
    overflowBytes: Math.max(0, totalBytes - BUDGET_BYTES),
    ratio,
    percent: Math.round(ratio * 100),
    status,
  };
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) {
    return '0 KB';
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  if (bytes >= 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${Math.max(0, Math.round(bytes))} B`;
}

export function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
