import { BUDGET_BYTES } from '../domain/constants.ts';
import {
  BUDGET_FPS_CANDIDATES,
  buildTiers,
  estimateBreakdown,
  optimizeBudget,
  type BudgetBreakdown,
  type ExportFormat,
  type ExportTier,
  type OptimizerWallpaper,
  type PngColorCount,
} from './budgetOptimizer.ts';
import {
  aodRecCount,
  buildAodRecs,
  estimateAodBytes,
  makeAodImages,
  planAod,
  timeModeOf,
  type AodPlanConfig,
  type AodRecord,
} from './aod.ts';
import {
  FACE_INDEX_ENTRY_SIZE,
  FACE_INDEX_START,
  FACE_PREVIEW_BYTES,
  FACE_TAIL_HEADER_SIZE,
  faceFileName,
  inspectFace,
  packFace,
  type FaceFile,
} from './facePackager.ts';
import { encodeJpeg444 } from './jpegEncoder.ts';
import {
  generateMainLua,
  type LuaAodOptions,
  type LuaStyleOptions,
  type TapAction,
} from './luaGenerator.ts';
import { encodePalettePng } from './pngEncoder.ts';
import type {
  EstimateResult,
  ExportRequest,
  ExportResult,
  FitResult,
  LoadRequest,
  SmartResult,
  WorkerRequest,
  WorkerResponse,
  WorkerWallpaperInput,
} from './protocol.ts';

interface SessionWallpaper {
  id: string;
  name: string;
  static: boolean;
  duration: number;
  frames: Uint8Array[];
  style: LuaStyleOptions;
  aod: LuaAodOptions;
}

interface WorkerSession {
  width: number;
  height: number;
  baseFps: number;
  title: string;
  faceId: string;
  luaStyle: LuaStyleOptions;
  aodMasterEnabled: boolean;
  tap: TapAction;
  /** 最终共用的 1 个 AOD 屏参数（取第一张启用 AOD 的壁纸）；未启用时为 null。 */
  aodConfig: AodPlanConfig | null;
  wallpapers: SessionWallpaper[];
  sampleSizeCache: Map<string, number>;
  smartCache: Map<string, SmartResult>;
}

const FALLBACK_LUA_STYLE: LuaStyleOptions = {
  timeEnabled: true,
  timePosition: 'top',
  timeColor: '#FFFFFF',
  timeSize: 'md',
  timeStroke: false,
  showSeconds: false,
  dateEnabled: true,
  datePosition: 'top',
  dateColor: '#FFE8CF',
  dateStroke: false,
  dateFormat: 'dot',
};

const FALLBACK_AOD: LuaAodOptions = {
  enabled: true,
  showTime: true,
  showDate: true,
  color: '#F3EFE7',
  timeY: 200,
  dateY: 300,
  bgMode: 'none',
};

const workerScope = self as unknown as {
  postMessage: (message: WorkerResponse, transfer?: Transferable[]) => void;
  onmessage: ((event: MessageEvent) => void) | null;
};

let session: WorkerSession | null = null;

function post(message: WorkerResponse, transfer?: Transferable[]): void {
  if (transfer && transfer.length) {
    workerScope.postMessage(message, transfer);
  } else {
    workerScope.postMessage(message);
  }
}

function requireSession(): WorkerSession {
  if (!session) throw new Error('打包引擎尚未加载素材');
  return session;
}

/** AOD 语义：总开关开启且至少一张壁纸启用（时间或日期）时，取第一张启用壁纸的参数生成唯一 AOD 屏。 */
function resolveAodConfig(
  wallpapers: SessionWallpaper[],
  masterEnabled: boolean,
): AodPlanConfig | null {
  if (!masterEnabled) return null;
  const target = wallpapers.find(
    (wallpaper) => wallpaper.aod.enabled && (wallpaper.aod.showTime || wallpaper.aod.showDate),
  );
  if (!target) return null;
  const timeMode = timeModeOf(target.aod);
  if (timeMode === 'none') return null;
  return {
    enabled: true,
    timeMode,
    bgMode: target.aod.bgMode === 'black' ? 'black' : 'none',
    timeY: Math.max(0, Math.min(460, Math.round(target.aod.timeY ?? 200))),
    dateY: Math.max(0, Math.min(480, Math.round(target.aod.dateY ?? 300))),
    color: target.aod.color,
  };
}

/** 估算 AOD 子工程开销：素材模型 + 描述记录（含哨兵）+ 额外元数据 88B。 */
function aodEstimateBytes(current: WorkerSession): number {
  if (!current.aodConfig) return 0;
  const ws = planAod(current.aodConfig);
  if (!ws.length) return 0;
  return estimateAodBytes(current.aodConfig) + (aodRecCount(ws) + 1) * FACE_INDEX_ENTRY_SIZE;
}

function normalizePalette(value: number): PngColorCount {
  if (value === 64 || value === 256) return value;
  return 128;
}

function normalizeQuality(value: number): number {
  return Math.max(60, Math.min(90, Math.round(value)));
}

function tierFor(format: ExportFormat, pngColors: PngColorCount, jpegQuality: number): ExportTier {
  if (format === 'png') {
    const palette = normalizePalette(pngColors);
    const rank = palette === 256 ? 96 : palette === 128 ? 88 : 76;
    return {
      id: `png-${palette}`,
      format: 'png',
      palette,
      qualityRank: rank,
      label: `PNG P${palette}`,
    };
  }
  const quality = normalizeQuality(jpegQuality);
  return {
    id: `jpeg-${quality}`,
    format: 'jpeg',
    quality,
    qualityRank: quality + 10,
    label: `JPEG Q${quality}`,
  };
}

function extensionFor(format: ExportFormat): string {
  return format === 'png' ? 'png' : 'jpg';
}

function padWidthForFrames(frameCount: number): number {
  return frameCount > 99 ? 3 : 2;
}

function frameFileName(
  wallpaperIndex: number,
  frameIndex: number,
  frameCount: number,
  ext: string,
): string {
  const pad = padWidthForFrames(frameCount);
  const number = String(frameIndex + 1).padStart(pad, '0');
  if (wallpaperIndex === 0) {
    return `lua/face_${number}.${ext}`;
  }
  return `lua/w${wallpaperIndex + 1}_${number}.${ext}`;
}

function targetFrameCount(wallpaper: SessionWallpaper, fps: number): number {
  if (wallpaper.static) return 1;
  const count = Math.max(1, Math.round(wallpaper.duration * Math.max(1, fps)));
  return Math.min(wallpaper.frames.length, count);
}

function frameCountsForFps(current: WorkerSession, fps: number): number[] {
  return current.wallpapers.map((wallpaper) => targetFrameCount(wallpaper, fps));
}

function selectFrame(wallpaper: SessionWallpaper, targetCount: number, index: number): Uint8Array {
  if (targetCount >= wallpaper.frames.length) {
    return wallpaper.frames[Math.min(wallpaper.frames.length - 1, index)];
  }
  const baseIndex = Math.floor((index * wallpaper.frames.length) / targetCount);
  return wallpaper.frames[Math.min(wallpaper.frames.length - 1, baseIndex)];
}

function luaBytesFor(
  current: WorkerSession,
  fps: number,
  format: ExportFormat,
  frameCounts: number[],
  tapOverride?: TapAction,
): Uint8Array {
  const ext = extensionFor(format);
  const script = generateMainLua({
    wallpapers: current.wallpapers.map((wallpaper, index) => ({
      frameCount: frameCounts[index],
      ext,
      framePad: padWidthForFrames(frameCounts[index]),
      style: wallpaper.style,
      aod: wallpaper.aod,
    })),
    fps,
    style: current.luaStyle,
    aodMasterEnabled: current.aodMasterEnabled,
    faceId: current.faceId,
    tap: tapOverride ?? current.tap,
  });
  return new TextEncoder().encode(script);
}

function estimateContainerOverhead(
  current: WorkerSession,
  format: ExportFormat,
  frameCounts: number[],
): number {
  const ext = extensionFor(format);
  let totalFiles = 0;
  let itemBytes = 0;
  current.wallpapers.forEach((_, wallpaperIndex) => {
    const count = frameCounts[wallpaperIndex];
    for (let i = 0; i < count; i += 1) {
      const name = frameFileName(wallpaperIndex, i, count, ext);
      // 20 B 文件项头 + 文件名 + 平均 2 B 对齐填充
      itemBytes += 20 + name.length + 2;
      totalFiles += 1;
    }
  });
  itemBytes += 20 + 'lua/main.lua'.length + 2;
  totalFiles += 1;
  // 文件头 + Title + 元数据 (272 B) + (N+1) 条索引
  return FACE_INDEX_START + (totalFiles + 1) * FACE_INDEX_ENTRY_SIZE + itemBytes;
}

async function encodeFrameWithTier(
  frame: Uint8Array,
  width: number,
  height: number,
  tier: ExportTier,
): Promise<Uint8Array> {
  if (tier.format === 'png') {
    const result = await encodePalettePng(frame, width, height, tier.palette ?? 128);
    return result.bytes;
  }
  return encodeJpeg444(frame, width, height, tier.quality ?? 82).bytes;
}

async function getSampleBytes(
  current: WorkerSession,
  wallpaperIndex: number,
  tier: ExportTier,
): Promise<number> {
  const key = `${tier.id}:${wallpaperIndex}`;
  const cached = current.sampleSizeCache.get(key);
  if (cached !== undefined) return cached;
  const wallpaper = current.wallpapers[wallpaperIndex];
  const total = wallpaper.frames.length;
  const indices =
    total <= 1
      ? [0]
      : [...new Set([0, Math.floor(total / 2), total - 1])].filter(
          (index) => index >= 0 && index < total,
        );
  // 动态壁纸取首 / 中 / 尾采样帧的最大字节数，避免首帧过于简单导致预算低估。
  let worstCase = 0;
  for (const index of indices) {
    const encoded = await encodeFrameWithTier(
      wallpaper.frames[index],
      current.width,
      current.height,
      tier,
    );
    if (encoded.length > worstCase) worstCase = encoded.length;
  }
  current.sampleSizeCache.set(key, worstCase);
  return worstCase;
}

async function runSmart(
  current: WorkerSession,
  pngColors: PngColorCount,
  jpegQuality: number,
  targetFps: number,
): Promise<SmartResult> {
  const fps = Math.max(1, Math.min(current.baseFps, Math.round(targetFps)));
  const cacheKey = `${normalizePalette(pngColors)}:${normalizeQuality(jpegQuality)}:${fps}`;
  const cached = current.smartCache.get(cacheKey);
  if (cached) return cached;

  if (!current.wallpapers.length) throw new Error('没有可用于智能择优的帧');

  const pngTier = tierFor('png', pngColors, jpegQuality);
  const jpegTier = tierFor('jpeg', pngColors, jpegQuality);
  let pngBytes = 0;
  let jpegBytes = 0;
  for (let index = 0; index < current.wallpapers.length; index += 1) {
    const wallpaper = current.wallpapers[index];
    const count = wallpaper.static
      ? 1
      : Math.max(1, Math.round(wallpaper.duration * fps));
    // getSampleBytes 会对首 / 中 / 尾帧取最大编码字节，避免首帧过于简单导致低估。
    const pngSample = await getSampleBytes(current, index, pngTier);
    const jpegSample = await getSampleBytes(current, index, jpegTier);
    pngBytes += pngSample * count;
    jpegBytes += jpegSample * count;
  }
  const frameSummary = `${current.wallpapers.length} 张壁纸`;
  let result: SmartResult;
  if (pngBytes <= jpegBytes) {
    const savings = jpegBytes > 0 ? Math.round((1 - pngBytes / jpegBytes) * 100) : 0;
    result = {
      pngBytes,
      jpegBytes,
      chosenFormat: 'png',
      chosenLabel: pngTier.label,
      savingsPercent: savings,
      message: `已抽样试编码 ${frameSummary}：预计 PNG 比 JPEG 省 ${savings}%，已自动选用 ${pngTier.label}`,
    };
  } else {
    const savings = pngBytes > 0 ? Math.round((1 - jpegBytes / pngBytes) * 100) : 0;
    result = {
      pngBytes,
      jpegBytes,
      chosenFormat: 'jpeg',
      chosenLabel: jpegTier.label,
      savingsPercent: savings,
      message: `已抽样试编码 ${frameSummary}：预计 JPEG 比 PNG 省 ${savings}%，已自动选用 ${jpegTier.label}`,
    };
  }
  current.smartCache.set(cacheKey, result);
  return result;
}

async function handleLoad(request: LoadRequest): Promise<void> {
  const fallbackStyle = request.luaStyle ?? FALLBACK_LUA_STYLE;
  const wallpapers: SessionWallpaper[] = request.wallpapers.map((item: WorkerWallpaperInput) => ({
    id: item.id,
    name: item.name,
    static: item.static,
    duration: item.duration,
    frames: item.frames.map((buffer) => new Uint8Array(buffer)),
    style: item.style ?? fallbackStyle,
    aod: { ...FALLBACK_AOD, ...(item.aod ?? {}) },
  }));
  const title = (request.title || '').trim().slice(0, 16) || 'MyFace';
  const faceId = (request.faceId || '').replace(/\D/g, '').slice(0, 10) || '1000000001';
  const aodMasterEnabled = request.aodMasterEnabled ?? true;
  session = {
    width: request.width,
    height: request.height,
    baseFps: Math.max(1, Math.round(request.baseFps)),
    title,
    faceId,
    luaStyle: fallbackStyle,
    aodMasterEnabled,
    tap: request.tap ?? 'auto',
    aodConfig: resolveAodConfig(wallpapers, aodMasterEnabled),
    wallpapers,
    sampleSizeCache: new Map(),
    smartCache: new Map(),
  };
  post({ type: 'loaded', requestId: request.requestId });
}

async function handleSmart(request: Extract<WorkerRequest, { type: 'smart' }>): Promise<void> {
  const current = requireSession();
  const result = await runSmart(
    current,
    normalizePalette(request.pngColors),
    normalizeQuality(request.jpegQuality),
    request.fps,
  );
  post({ type: 'smart-result', requestId: request.requestId, result });
}

async function handleEstimate(request: Extract<WorkerRequest, { type: 'estimate' }>): Promise<void> {
  const current = requireSession();
  const fps = Math.max(1, Math.min(current.baseFps, Math.round(request.fps)));
  const tier = tierFor(request.format, request.pngColors, request.jpegQuality);
  const frameCounts = frameCountsForFps(current, fps);
  const tap = request.tap ?? current.tap;
  const luaBytes = luaBytesFor(current, fps, request.format, frameCounts, tap).length;
  const containerOverheadBytes = estimateContainerOverhead(
    current,
    request.format,
    frameCounts,
  );
  const optimizerWallpapers: OptimizerWallpaper[] = [];
  for (let i = 0; i < current.wallpapers.length; i += 1) {
    const wallpaper = current.wallpapers[i];
    const sampleBytes = await getSampleBytes(current, i, tier);
    optimizerWallpapers.push({
      static: wallpaper.static,
      duration: wallpaper.duration,
      sampleBytesByTier: { [tier.id]: sampleBytes },
    });
  }
  const { breakdown, frameCounts: counts } = estimateBreakdown(
    {
      wallpapers: optimizerWallpapers,
      previewBytes: FACE_TAIL_HEADER_SIZE + FACE_PREVIEW_BYTES,
      luaBytes,
      aodBytes: aodEstimateBytes(current),
      containerOverheadBytes,
    },
    fps,
    tier.id,
  );
  const result: EstimateResult = {
    fps,
    tier,
    breakdown,
    frameCounts: counts,
    totalFrames: counts.reduce((sum, value) => sum + value, 0),
  };
  post({ type: 'estimate-result', requestId: request.requestId, result });
}

async function handleFit(request: Extract<WorkerRequest, { type: 'fit' }>): Promise<void> {
  const current = requireSession();
  const tiers = buildTiers(request.formatMode, normalizePalette(request.pngColors), normalizeQuality(request.jpegQuality));
  const fpsCandidates: number[] = BUDGET_FPS_CANDIDATES.filter(
    (fps) => fps <= current.baseFps,
  );
  if (!fpsCandidates.length) fpsCandidates.push(current.baseFps);

  const tap = request.tap ?? current.tap;
  const overheadForCandidate = (fps: number, tier: ExportTier) => {
    const counts = frameCountsForFps(current, fps);
    return {
      luaBytes: luaBytesFor(current, fps, tier.format, counts, tap).length,
      containerOverheadBytes: estimateContainerOverhead(current, tier.format, counts),
    };
  };

  const optimizerWallpapers: OptimizerWallpaper[] = current.wallpapers.map((wallpaper) => ({
    static: wallpaper.static,
    duration: wallpaper.duration,
    sampleBytesByTier: {},
  }));
  for (const tier of tiers) {
    for (let i = 0; i < current.wallpapers.length; i += 1) {
      optimizerWallpapers[i].sampleBytesByTier[tier.id] = await getSampleBytes(current, i, tier);
    }
  }

  const aodBytes = aodEstimateBytes(current);
  const optimized = optimizeBudget({
    wallpapers: optimizerWallpapers,
    tiers,
    fpsCandidates,
    budgetBytes: BUDGET_BYTES,
    previewBytes: FACE_TAIL_HEADER_SIZE + FACE_PREVIEW_BYTES,
    luaBytes: 0,
    aodBytes,
    containerOverheadBytes: 0,
    overheadForCandidate,
    strategy: request.strategy,
    safetyMargin: 1,
  });

  const selectedCounts = frameCountsForFps(current, optimized.fps);
  const selectedFormat = optimized.tier.format;
  const selectedLuaBytes = luaBytesFor(current, optimized.fps, selectedFormat, selectedCounts, tap).length;
  const selectedContainerOverhead = estimateContainerOverhead(
    current,
    selectedFormat,
    selectedCounts,
  );
  const selectedBreakdown = estimateBreakdown(
    {
      wallpapers: optimizerWallpapers,
      previewBytes: FACE_TAIL_HEADER_SIZE + FACE_PREVIEW_BYTES,
      luaBytes: selectedLuaBytes,
      aodBytes,
      containerOverheadBytes: selectedContainerOverhead,
    },
    optimized.fps,
    optimized.tier.id,
  );

  const result: FitResult = {
    fits: optimized.fits,
    strategy: request.strategy,
    fps: optimized.fps,
    tier: optimized.tier,
    breakdown: selectedBreakdown.breakdown,
    frameCounts: optimized.frameCounts,
    totalFrames: optimized.frameCounts.reduce((sum, value) => sum + value, 0),
    candidatesEvaluated: optimized.candidatesEvaluated,
  };
  post({ type: 'fit-result', requestId: request.requestId, result });
}

async function handleExport(request: ExportRequest): Promise<void> {
  const current = requireSession();
  const startedAt = performance.now();
  const fps = Math.max(1, Math.min(current.baseFps, Math.round(request.fps)));
  let format: ExportFormat;
  if (request.formatMode === 'smart') {
    const smart = await runSmart(
      current,
      normalizePalette(request.pngColors),
      normalizeQuality(request.jpegQuality),
      fps,
    );
    format = smart.chosenFormat;
  } else {
    format = request.formatMode;
  }
  const tier = tierFor(format, request.pngColors, request.jpegQuality);
  const ext = extensionFor(format);
  const frameCounts = frameCountsForFps(current, fps);
  const totalFrames = frameCounts.reduce((sum, value) => sum + value, 0);

  const files: FaceFile[] = [];
  let framesBytes = 0;
  let firstFrameRgba: Uint8Array | null = null;
  let done = 0;

  for (let wallpaperIndex = 0; wallpaperIndex < current.wallpapers.length; wallpaperIndex += 1) {
    const wallpaper = current.wallpapers[wallpaperIndex];
    const count = frameCounts[wallpaperIndex];
    for (let frameIndex = 0; frameIndex < count; frameIndex += 1) {
      const frame = selectFrame(wallpaper, count, frameIndex);
      if (wallpaperIndex === 0 && frameIndex === 0) {
        firstFrameRgba = frame;
      }
      const name = frameFileName(wallpaperIndex, frameIndex, count, ext);
      const encoded = await encodeFrameWithTier(frame, current.width, current.height, tier);
      framesBytes += encoded.length;
      files.push({ name, data: encoded });
      done += 1;
      post({
        type: 'progress',
        requestId: request.requestId,
        phase: 'encode',
        done,
        total: totalFrames,
        label: name,
      });
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  post({
    type: 'progress',
    requestId: request.requestId,
    phase: 'pack',
    done: 0,
    total: 1,
    label: 'lua/main.lua',
  });

  const tap = request.tap ?? current.tap;
  const finalTitle = (request.title ?? current.title).trim().slice(0, 16) || current.title;
  const finalFaceId =
    (request.faceId ?? current.faceId).replace(/\D/g, '').slice(0, 10) || current.faceId;
  const luaBytes = luaBytesFor(current, fps, format, frameCounts, tap);
  files.push({ name: 'lua/main.lua', data: luaBytes });
  if (!firstFrameRgba) {
    throw new Error('没有可打包的帧');
  }

  // 真二进制 AOD 子工程（Shape=30/32）：总开关 + 第一张启用 AOD 的壁纸参数
  let aodRecs: AodRecord[] = [];
  let hasAod = false;
  let aodBytes = 0;
  if (current.aodConfig) {
    const ws = planAod(current.aodConfig);
    if (ws.length) {
      const images = makeAodImages(ws, { color: current.aodConfig.color });
      aodRecs = buildAodRecs(ws, images);
      hasAod = aodRecs.length > 0;
      if (hasAod) {
        const assetBytes = aodRecs.reduce((sum, rec) => sum + rec.payload.length, 0);
        // 素材区 + 描述块（记录 + 哨兵）+ 额外元数据 88B（22+25 槽比 25 槽多出的部分）
        aodBytes = assetBytes + (aodRecs.length + 1) * FACE_INDEX_ENTRY_SIZE + 88;
      }
    }
  }

  const packed = packFace({
    files,
    title: finalTitle,
    faceId: finalFaceId,
    firstFrameRgba,
    firstWallFrameCount: frameCounts[0],
    wallpaperCount: current.wallpapers.length,
    width: current.width,
    height: current.height,
    hasAod,
    recs: aodRecs,
  });
  const report = inspectFace(packed.bytes);
  if (!report.ok) {
    throw new Error(`容器自检失败：${report.errors.join('；')}`);
  }
  const previewBytes = FACE_TAIL_HEADER_SIZE + FACE_PREVIEW_BYTES;
  const luaByteLength = luaBytes.length;
  const containerBytes =
    packed.bytes.length - previewBytes - framesBytes - luaByteLength - aodBytes;
  const breakdown: BudgetBreakdown = {
    previewBytes,
    framesBytes,
    luaBytes: luaByteLength,
    aodBytes,
    containerBytes,
    totalBytes: packed.bytes.length,
  };

  post({
    type: 'progress',
    requestId: request.requestId,
    phase: 'pack',
    done: 1,
    total: 1,
  });

  const result: ExportResult = {
    buffer: packed.bytes.buffer as ArrayBuffer,
    fileName: faceFileName(finalTitle),
    bytes: packed.bytes.length,
    report,
    breakdown,
    fps,
    tier,
    frameCounts,
    totalFrames,
    durationMs: Math.round(performance.now() - startedAt),
  };
  post({ type: 'export-result', requestId: request.requestId, result }, [result.buffer]);
}

async function handleRequest(request: WorkerRequest): Promise<void> {
  try {
    switch (request.type) {
      case 'load':
        await handleLoad(request);
        break;
      case 'smart':
        await handleSmart(request);
        break;
      case 'estimate':
        await handleEstimate(request);
        break;
      case 'fit':
        await handleFit(request);
        break;
      case 'export':
        await handleExport(request);
        break;
      default:
        throw new Error('未知的打包引擎请求');
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    post({ type: 'error', requestId: request.requestId, message });
  }
}

workerScope.onmessage = (event: MessageEvent) => {
  const request = event.data as WorkerRequest;
  void handleRequest(request);
};
