import type {
  BudgetBreakdown,
  BudgetStrategy,
  ExportFormat,
  ExportFormatMode,
  ExportTier,
  PngColorCount,
} from './budgetOptimizer.ts';
import type { FaceInspection } from './facePackager.ts';
import type { LuaAodOptions, LuaStyleOptions, TapAction } from './luaGenerator.ts';

export interface WorkerWallpaperInput {
  id: string;
  name: string;
  static: boolean;
  duration: number;
  /** 以 baseFps 抽取的 RGBA 帧缓冲，按时间顺序排列；静态图为 1 帧。 */
  frames: ArrayBuffer[];
  /** 当前壁纸独立的时间 / 日期样式。 */
  style?: LuaStyleOptions;
  /** 当前壁纸独立的 AOD 配置。 */
  aod?: LuaAodOptions;
}

export interface LoadRequest {
  type: 'load';
  requestId: number;
  width: number;
  height: number;
  baseFps: number;
  title: string;
  faceId: string;
  /** 兼容旧协议的默认样式；优先使用每张壁纸自己的 style。 */
  luaStyle?: LuaStyleOptions;
  aodMasterEnabled?: boolean;
  /** 点击交互：auto（多壁纸自动切壁纸）/ none / cycle / info / anim */
  tap?: TapAction;
  wallpapers: WorkerWallpaperInput[];
}

export interface SmartRequest {
  type: 'smart';
  requestId: number;
  pngColors: PngColorCount;
  jpegQuality: number;
  /** 智能择优按目标输出帧率对应的帧数计算，避免固定按基准帧率比较。 */
  fps: number;
}

export interface EstimateRequest {
  type: 'estimate';
  requestId: number;
  format: ExportFormat;
  pngColors: PngColorCount;
  jpegQuality: number;
  fps: number;
  /** 可选覆盖点击交互配置（影响 Lua 体积估算） */
  tap?: TapAction;
}

export interface FitRequest {
  type: 'fit';
  requestId: number;
  formatMode: ExportFormatMode;
  pngColors: PngColorCount;
  jpegQuality: number;
  strategy: BudgetStrategy;
  tap?: TapAction;
}

export interface ExportRequest {
  type: 'export';
  requestId: number;
  formatMode: ExportFormatMode;
  chosenFormat?: ExportFormat;
  pngColors: PngColorCount;
  jpegQuality: number;
  fps: number;
  /** 可选覆盖标题 / 表盘 ID / 点击交互（无需重新抽取帧） */
  title?: string;
  faceId?: string;
  tap?: TapAction;
}

export type WorkerRequest =
  | LoadRequest
  | SmartRequest
  | EstimateRequest
  | FitRequest
  | ExportRequest;

export interface SmartResult {
  pngBytes: number;
  jpegBytes: number;
  chosenFormat: ExportFormat;
  chosenLabel: string;
  savingsPercent: number;
  message: string;
}

export interface EstimateResult {
  fps: number;
  tier: ExportTier;
  breakdown: BudgetBreakdown;
  frameCounts: number[];
  totalFrames: number;
}

export interface FitResult extends EstimateResult {
  fits: boolean;
  strategy: BudgetStrategy;
  candidatesEvaluated: number;
}

export interface ExportResult {
  buffer: ArrayBuffer;
  fileName: string;
  bytes: number;
  report: FaceInspection;
  breakdown: BudgetBreakdown;
  fps: number;
  tier: ExportTier;
  frameCounts: number[];
  totalFrames: number;
  durationMs: number;
}

export interface ProgressMessage {
  type: 'progress';
  requestId: number;
  phase: 'encode' | 'pack';
  done: number;
  total: number;
  label?: string;
}

export type WorkerResponse =
  | { type: 'loaded'; requestId: number }
  | { type: 'smart-result'; requestId: number; result: SmartResult }
  | { type: 'estimate-result'; requestId: number; result: EstimateResult }
  | { type: 'fit-result'; requestId: number; result: FitResult }
  | { type: 'export-result'; requestId: number; result: ExportResult }
  | ProgressMessage
  | { type: 'error'; requestId: number; message: string };
