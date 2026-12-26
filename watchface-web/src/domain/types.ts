export type AssetKind = 'image' | 'gif' | 'video' | 'procedural';

export type PreviewMode = 'main' | 'aod';

export type TextPosition = 'top' | 'center' | 'bottom';

export type TimeSize = 'sm' | 'md' | 'lg';

export type DateFormat = 'dot' | 'dot-week' | 'slash';

export interface MediaAsset {
  id: string;
  name: string;
  kind: AssetKind;
  mime: string;
  /** 原始文件体积（字节），用于体积预估。 */
  size: number;
  /** 本地 Object URL 或内置素材的 Blob URL，永不上传；程序化模板为空字符串。 */
  url: string;
  width: number;
  height: number;
  /** GIF / 视频总时长（秒）；静态图片为 null。 */
  duration: number | null;
  builtin?: boolean;
}

/** 归一化裁剪框：x / y / w / h 均为相对源素材宽高的 0–1 比例，宽高比恒为 212:520。 */
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TimeStyle {
  enabled: boolean;
  position: TextPosition;
  color: string;
  size: TimeSize;
  showSeconds: boolean;
  /** 高复杂度/低对比背景下的极轻描边增强。 */
  stroke?: boolean;
}

export interface DateStyle {
  enabled: boolean;
  position: TextPosition;
  color: string;
  format: DateFormat;
  /** 高复杂度/低对比背景下的极轻描边增强。 */
  stroke?: boolean;
}

export interface AodConfig {
  /** 当前壁纸是否参与息屏显示（同时受全局 AOD 总开关控制）。 */
  enabled: boolean;
  showTime: boolean;
  showDate: boolean;
  color: string;
  /** AOD 时间行 Y 偏移（画布坐标，默认 200）。 */
  timeY: number;
  /** AOD 日期行 Y 偏移（画布坐标，默认 300）。 */
  dateY: number;
  /** AOD 底图：none 不写底图（AMOLED 黑像素不发光）；black 写入 212×520 纯黑底图（+431KB）。 */
  bgMode: 'none' | 'black';
}

export interface CountdownParams {
  eventName: string;
  /** YYYY-MM-DD */
  targetDate: string;
  /** YYYY-MM-DD */
  startDate: string;
  accent: string;
}

export interface PomodoroParams {
  focusMinutes: number;
  breakMinutes: number;
  accent: string;
}

export type AuroraPalette = 'aurora' | 'violet' | 'ember' | 'ice';

export interface AuroraParams {
  palette: AuroraPalette;
  speed: number;
}

export type PixelPalette = 'midnight' | 'dusk' | 'teal';

export interface PixelSkyParams {
  density: number;
  speed: number;
  palette: PixelPalette;
}

export interface ProceduralParamsMap {
  countdown: CountdownParams;
  pomodoro: PomodoroParams;
  aurora: AuroraParams;
  'pixel-sky': PixelSkyParams;
}

export type ProceduralTemplateId = keyof ProceduralParamsMap;

export type ProceduralParams = ProceduralParamsMap[ProceduralTemplateId];

export interface ProceduralConfig {
  templateId: ProceduralTemplateId;
  params: ProceduralParams;
  /** 循环时长（秒）；缺省使用 PROCEDURAL_LOOP_SECONDS。 */
  duration?: number;
}

export interface Wallpaper {
  id: string;
  asset: MediaAsset;
  crop: CropRect;
  /** 动态素材截取起点（秒），静态图片恒为 0。 */
  trimStart: number;
  /** 动态素材截取时长（秒），静态图片恒为 0。 */
  trimDuration: number;
  style: {
    time: TimeStyle;
    date: DateStyle;
  };
  aod: AodConfig;
  /** 壁纸序列里的缩略图（data URL）。 */
  thumbnail: string;
  /** 程序化动态模板配置（仅 kind === 'procedural' 时存在）。 */
  procedural?: ProceduralConfig;
  /** 最近一次 AI 智能构图的决策说明。 */
  aiNote?: string;
}
