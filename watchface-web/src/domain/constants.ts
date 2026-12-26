import type { AssetKind, DateFormat, TextPosition, TimeSize } from './types';

export const SCREEN_WIDTH = 212;
export const SCREEN_HEIGHT = 520;
export const SCREEN_ASPECT = SCREEN_WIDTH / SCREEN_HEIGHT;

/** 431 KB 固定预览开销（12 B 尾部位图头 + 212×520×4 BGRA 像素）。 */
export const FIXED_OVERHEAD_BYTES = 12 + SCREEN_WIDTH * SCREEN_HEIGHT * 4;
/** 目标体积预算：≤ 3.5 MB。 */
export const BUDGET_BYTES = Math.round(3.5 * 1024 * 1024);

export const MAX_ZOOM = 4;
export const DEFAULT_TRIM_LIMIT = 5;
export const MIN_TRIM_DURATION = 0.5;
/** 动态素材单次导出截取时长上限（秒），UI、Reducer、抽帧与 Worker 共用。 */
export const MAX_TRIM_DURATION = 30;

export const ACCEPTED_INPUT = [
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.mp4',
  '.webm',
  '.mov',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
].join(',');

export const TIME_FONT_SIZES: Record<TimeSize, number> = {
  sm: 36,
  md: 46,
  lg: 56,
};

export const TIME_FONT_SIZES_WITH_SECONDS: Record<TimeSize, number> = {
  sm: 26,
  md: 33,
  lg: 40,
};

/** 三个文字锚点的垂直中心（画布坐标，212×520）。 */
export const ZONE_CENTERS: Record<TextPosition, number> = {
  top: 104,
  center: 260,
  bottom: 428,
};

export const KIND_LABELS: Record<AssetKind, string> = {
  image: '静态图片',
  gif: 'GIF 动图',
  video: '短视频',
  procedural: '程序化模板',
};

export const KIND_SHORT_LABELS: Record<AssetKind, string> = {
  image: '图片',
  gif: 'GIF',
  video: '视频',
  procedural: '模板',
};

export const DATE_FORMAT_LABELS: Record<DateFormat, string> = {
  dot: 'MM.DD',
  'dot-week': 'MM.DD 周X',
  slash: 'MM/DD',
};

/** 程序化动态模板单次循环时长（秒），用于导出默认时长与体积估算。 */
export const PROCEDURAL_LOOP_SECONDS = 6;

/** 导出帧率基准（与导出弹层默认帧率一致）。 */
export const BASE_EXPORT_FPS = 12;

/** GIF / 帧序列内部准备帧率：保证 8 fps 等离散帧源降采样时不丢帧。 */
export const GIF_PREP_FPS = 24;

/** 单帧转码体积粗略估算（字节），用于主界面动态素材体积预估。 */
export const ESTIMATED_FRAME_BYTES = 24 * 1024;

/** 静态图片按 212×520 单帧转码后的体积估算（字节）。 */
export const ESTIMATED_STATIC_FRAME_BYTES = 25 * 1024;

export const COLOR_PRESETS = [
  '#FFFFFF',
  '#FFE8CF',
  '#FF8A4C',
  '#FFD166',
  '#8BE8C6',
  '#8CC8FF',
  '#18231F',
] as const;

export const AOD_COLOR_PRESETS = [
  '#FF8A4C',
  '#F3EFE7',
  '#8BE8C6',
  '#8CC8FF',
  '#FFA3BD',
] as const;

/** 体积条中每张壁纸的配色。 */
export const SEGMENT_COLORS = [
  '#FF6A3D',
  '#FFB05A',
  '#2FA37C',
  '#4C8DFF',
  '#9B6BFF',
  '#EE6AA4',
  '#22B4C2',
  '#C6A15B',
] as const;

export const TIME_FONT_FAMILY =
  '"Bahnschrift", "DIN Alternate", "Barlow Condensed", "Arial Narrow", "Segoe UI", sans-serif';

export const DATE_FONT_FAMILY =
  '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", "Segoe UI", sans-serif';

export const BRAND_FONT_FAMILY =
  '"Bahnschrift", "DIN Alternate", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
