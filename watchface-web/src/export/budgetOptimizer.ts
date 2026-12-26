/** 预算寻优候选帧率集合，与导出弹层帧率按钮保持严格一致。 */
export const BUDGET_FPS_CANDIDATES = [12, 8, 6, 4, 2] as const;

export type ExportFormat = 'png' | 'jpeg';
export type ExportFormatMode = 'smart' | 'png' | 'jpeg';
export type PngColorCount = 64 | 128 | 256;
export type BudgetStrategy = 'quality' | 'smooth';

export interface ExportTier {
  id: string;
  format: ExportFormat;
  palette?: PngColorCount;
  quality?: number;
  qualityRank: number;
  label: string;
}

export interface OptimizerWallpaper {
  static: boolean;
  duration: number;
  sampleBytesByTier: Record<string, number>;
}

export interface BudgetBreakdown {
  previewBytes: number;
  framesBytes: number;
  luaBytes: number;
  /** 真二进制 AOD 子工程素材 + 描述记录开销；未启用 AOD 时为 0。 */
  aodBytes: number;
  containerBytes: number;
  totalBytes: number;
}

export interface BudgetFitInput {
  wallpapers: OptimizerWallpaper[];
  tiers: ExportTier[];
  fpsCandidates: number[];
  budgetBytes: number;
  previewBytes: number;
  luaBytes: number;
  containerOverheadBytes: number;
  /** 可选：真二进制 AOD 子工程开销（素材 + 描述记录）。 */
  aodBytes?: number;
  /** 可选：按候选帧率与档位分别计算 Lua / 容器索引开销，避免所有 FPS 共用最高帧率开销。 */
  overheadForCandidate?: (
    fps: number,
    tier: ExportTier,
  ) => { luaBytes: number; containerOverheadBytes: number };
  strategy: BudgetStrategy;
  safetyMargin?: number;
}

export interface BudgetFitResult {
  fits: boolean;
  fps: number;
  tier: ExportTier;
  totalBytes: number;
  breakdown: BudgetBreakdown;
  frameCounts: number[];
  candidatesEvaluated: number;
}

export function buildTiers(
  formatMode: ExportFormatMode,
  pngColors: PngColorCount,
  jpegQuality: number,
): ExportTier[] {
  const tiers: ExportTier[] = [];
  const paletteCounts = [...new Set<PngColorCount>([256, 128, 64, pngColors])].sort(
    (a, b) => b - a,
  );
  if (formatMode !== 'jpeg') {
    for (const palette of paletteCounts) {
      const rank = palette === 256 ? 96 : palette === 128 ? 88 : 76;
      tiers.push({
        id: `png-${palette}`,
        format: 'png',
        palette,
        qualityRank: rank,
        label: `PNG P${palette}`,
      });
    }
  }
  if (formatMode !== 'png') {
    const qualities = new Set<number>([90, 82, 75, 68, 60, Math.round(jpegQuality)]);
    const sorted = [...qualities]
      .map((value) => Math.max(60, Math.min(90, Math.round(value))))
      .filter((value, index, list) => list.indexOf(value) === index)
      .sort((a, b) => b - a);
    for (const quality of sorted) {
      tiers.push({
        id: `jpeg-${quality}`,
        format: 'jpeg',
        quality,
        qualityRank: quality + 10,
        label: `JPEG Q${quality}`,
      });
    }
  }
  return tiers;
}

export function framesForWallpaper(
  wallpaper: Pick<OptimizerWallpaper, 'static' | 'duration'>,
  fps: number,
): number {
  if (wallpaper.static) return 1;
  return Math.max(1, Math.round(wallpaper.duration * Math.max(1, fps)));
}

export function estimateBreakdown(
  input: Pick<
    BudgetFitInput,
    'wallpapers' | 'previewBytes' | 'luaBytes' | 'containerOverheadBytes'
  > & { aodBytes?: number },
  fps: number,
  tierId: string,
): { breakdown: BudgetBreakdown; frameCounts: number[] } {
  const frameCounts: number[] = [];
  let framesBytes = 0;
  for (const wallpaper of input.wallpapers) {
    const count = framesForWallpaper(wallpaper, fps);
    frameCounts.push(count);
    const sample = wallpaper.sampleBytesByTier[tierId] ?? 0;
    framesBytes += count * sample;
  }
  const previewBytes = input.previewBytes;
  const luaBytes = input.luaBytes;
  const aodBytes = input.aodBytes ?? 0;
  const containerBytes = input.containerOverheadBytes;
  const totalBytes = previewBytes + luaBytes + aodBytes + containerBytes + framesBytes;
  return {
    breakdown: { previewBytes, framesBytes, luaBytes, aodBytes, containerBytes, totalBytes },
    frameCounts,
  };
}

function isBetterQualityFirst(
  candidate: { fps: number; tier: ExportTier; totalBytes: number },
  best: { fps: number; tier: ExportTier; totalBytes: number },
): boolean {
  if (candidate.tier.qualityRank !== best.tier.qualityRank) {
    return candidate.tier.qualityRank > best.tier.qualityRank;
  }
  if (candidate.fps !== best.fps) {
    return candidate.fps > best.fps;
  }
  return candidate.totalBytes < best.totalBytes;
}

function isBetterSmoothFirst(
  candidate: { fps: number; tier: ExportTier; totalBytes: number },
  best: { fps: number; tier: ExportTier; totalBytes: number },
): boolean {
  if (candidate.fps !== best.fps) {
    return candidate.fps > best.fps;
  }
  if (candidate.tier.qualityRank !== best.tier.qualityRank) {
    return candidate.tier.qualityRank > best.tier.qualityRank;
  }
  return candidate.totalBytes < best.totalBytes;
}

/**
 * 一键适配 3.5 MB 预算：枚举 fps × 压缩档位，按画质优先 / 流畅优先策略选出最优组合。
 */
export function optimizeBudget(input: BudgetFitInput): BudgetFitResult {
  const fpsList = [...new Set(input.fpsCandidates.map((fps) => Math.max(1, Math.round(fps))))].sort(
    (a, b) => b - a,
  );
  const usableBudget = input.budgetBytes * (input.safetyMargin ?? 1);
  const tiers = input.tiers;
  if (!tiers.length || !fpsList.length || !input.wallpapers.length) {
    throw new Error('预算寻优参数为空');
  }

  interface Candidate {
    fps: number;
    tier: ExportTier;
    totalBytes: number;
    breakdown: BudgetBreakdown;
    frameCounts: number[];
  }

  let bestFit: Candidate | null = null;
  let bestFallback: Candidate | null = null;
  let evaluated = 0;

  for (const tier of tiers) {
    for (const fps of fpsList) {
      const overhead = input.overheadForCandidate?.(fps, tier);
      const candidateInput = overhead
        ? { ...input, luaBytes: overhead.luaBytes, containerOverheadBytes: overhead.containerOverheadBytes }
        : input;
      const { breakdown, frameCounts } = estimateBreakdown(candidateInput, fps, tier.id);
      const candidate: Candidate = { fps, tier, totalBytes: breakdown.totalBytes, breakdown, frameCounts };
      evaluated += 1;
      if (breakdown.totalBytes <= usableBudget) {
        if (!bestFit) {
          bestFit = candidate;
        } else if (input.strategy === 'quality') {
          if (isBetterQualityFirst(candidate, bestFit)) bestFit = candidate;
        } else if (isBetterSmoothFirst(candidate, bestFit)) {
          bestFit = candidate;
        }
      }
      if (!bestFallback || candidate.totalBytes < bestFallback.totalBytes) {
        bestFallback = candidate;
      }
    }
  }

  const chosen = bestFit ?? bestFallback!;
  return {
    fits: bestFit !== null,
    fps: chosen.fps,
    tier: chosen.tier,
    totalBytes: chosen.totalBytes,
    breakdown: chosen.breakdown,
    frameCounts: chosen.frameCounts,
    candidatesEvaluated: evaluated,
  };
}

export function tierDisplayName(tier: ExportTier): string {
  return tier.label;
}
