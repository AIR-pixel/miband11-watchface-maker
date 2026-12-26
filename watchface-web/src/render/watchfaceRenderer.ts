import {
  DATE_FONT_FAMILY,
  SCREEN_HEIGHT,
  SCREEN_WIDTH,
  TIME_FONT_FAMILY,
  TIME_FONT_SIZES,
  TIME_FONT_SIZES_WITH_SECONDS,
  ZONE_CENTERS,
} from '../domain/constants';
import type {
  AodConfig,
  DateStyle,
  PreviewMode,
  TextPosition,
  TimeStyle,
  Wallpaper,
} from '../domain/types';
import { renderProceduralFrame } from '../procedural/templates';

export interface WatchfaceFrame {
  image?: HTMLImageElement | null;
  gifFrame?: HTMLCanvasElement | null;
  video?: HTMLVideoElement | null;
  proceduralTime?: number;
}

export interface RenderWatchfaceOptions {
  mode: PreviewMode;
  now: Date;
  wallpaper: Wallpaper | null;
  frame: WatchfaceFrame | null;
  /** 全局 AOD 总开关 && 当前壁纸 AOD 开关。 */
  aodActive: boolean;
}

interface TextLine {
  kind: 'time' | 'date';
  text: string;
  x: number;
  y: number;
  fontSize: number;
  color: string;
  letterSpacing: number;
  stroke?: boolean;
}

interface TextLayoutOptions {
  forAod: boolean;
  enabledTime: boolean;
  enabledDate: boolean;
  timeColor: string;
  dateColor: string;
}

type CanvasWithSpacing = CanvasRenderingContext2D & { letterSpacing?: string };

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'] as const;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatClock(now: Date, showSeconds = false): string {
  const base = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
  return showSeconds ? `${base}:${pad2(now.getSeconds())}` : base;
}

export function formatDateText(now: Date, format: DateStyle['format']): string {
  const month = now.getMonth() + 1;
  const day = now.getDate();
  if (format === 'slash') {
    return `${pad2(month)}/${pad2(day)}`;
  }
  if (format === 'dot-week') {
    return `${pad2(month)}.${pad2(day)} 周${WEEKDAYS[now.getDay()]}`;
  }
  return `${pad2(month)}.${pad2(day)}`;
}

function isLightColor(hex: string): boolean {
  const normalized = hex.replace('#', '');
  const full =
    normalized.length === 3
      ? normalized
          .split('')
          .map((c) => c + c)
          .join('')
      : normalized;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  if ([r, g, b].some((value) => Number.isNaN(value))) return true;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.56;
}

function buildTextLayout(
  now: Date,
  timeStyle: TimeStyle,
  dateStyle: DateStyle,
  options: TextLayoutOptions,
): TextLine[] {
  const { forAod, enabledTime, enabledDate, timeColor, dateColor } = options;
  const timeOn = enabledTime;
  const dateOn = enabledDate;
  if (!timeOn && !dateOn) return [];

  const timeFontSize = forAod
    ? TIME_FONT_SIZES[timeStyle.size]
    : timeStyle.showSeconds
      ? TIME_FONT_SIZES_WITH_SECONDS[timeStyle.size]
      : TIME_FONT_SIZES[timeStyle.size];
  const dateFontSize = forAod ? 12 : 13;
  const gap = forAod ? 8 : 9;

  const timeText = formatClock(now, forAod ? false : timeStyle.showSeconds);
  const dateText = formatDateText(now, dateStyle.format);

  const lines: TextLine[] = [];
  const zones: TextPosition[] = ['top', 'center', 'bottom'];

  for (const zone of zones) {
    const timeHere = timeOn && timeStyle.position === zone;
    const dateHere = dateOn && dateStyle.position === zone;
    if (!timeHere && !dateHere) continue;

    const zoneY = ZONE_CENTERS[zone];

    if (timeHere && dateHere) {
      const total = timeFontSize + gap + dateFontSize;
      const top = zoneY - total / 2;
      lines.push({
        kind: 'time',
        text: timeText,
        x: SCREEN_WIDTH / 2,
        y: top + timeFontSize / 2,
        fontSize: timeFontSize,
        color: timeColor,
        letterSpacing: timeStyle.showSeconds && !forAod ? 0.2 : 0.6,
        stroke: !forAod && Boolean(timeStyle.stroke),
      });
      lines.push({
        kind: 'date',
        text: dateText,
        x: SCREEN_WIDTH / 2,
        y: top + timeFontSize + gap + dateFontSize / 2,
        fontSize: dateFontSize,
        color: dateColor,
        letterSpacing: forAod ? 0.6 : 0.8,
        stroke: !forAod && Boolean(dateStyle.stroke),
      });
    } else if (timeHere) {
      lines.push({
        kind: 'time',
        text: timeText,
        x: SCREEN_WIDTH / 2,
        y: zoneY,
        fontSize: timeFontSize,
        color: timeColor,
        letterSpacing: timeStyle.showSeconds && !forAod ? 0.2 : 0.6,
        stroke: !forAod && Boolean(timeStyle.stroke),
      });
    } else {
      lines.push({
        kind: 'date',
        text: dateText,
        x: SCREEN_WIDTH / 2,
        y: zoneY,
        fontSize: dateFontSize,
        color: dateColor,
        letterSpacing: forAod ? 0.6 : 0.8,
        stroke: !forAod && Boolean(dateStyle.stroke),
      });
    }
  }

  return lines;
}

function drawTextLine(
  ctx: CanvasRenderingContext2D,
  line: TextLine,
  options: { shadow: boolean; alpha?: number; glowColor?: string },
): void {
  const { shadow, alpha = 1, glowColor } = options;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = line.color;

  const canvasCtx = ctx as CanvasWithSpacing;
  if ('letterSpacing' in canvasCtx) {
    canvasCtx.letterSpacing = `${line.letterSpacing}px`;
  }

  if (line.kind === 'time') {
    ctx.font = `700 ${line.fontSize}px ${TIME_FONT_FAMILY}`;
  } else {
    ctx.font = `600 ${line.fontSize}px ${DATE_FONT_FAMILY}`;
  }

  if (glowColor) {
    ctx.shadowColor = glowColor;
    ctx.shadowBlur = 10;
  } else if (shadow) {
    if (isLightColor(line.color)) {
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = line.kind === 'time' ? 12 : 8;
      ctx.shadowOffsetY = line.kind === 'time' ? 3 : 2;
    } else {
      ctx.shadowColor = 'rgba(255,255,255,0.28)';
      ctx.shadowBlur = 8;
    }
  }

  if (line.stroke && !glowColor) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = line.kind === 'time' ? 2 : 1.2;
    ctx.strokeStyle = isLightColor(line.color)
      ? 'rgba(0,0,0,0.42)'
      : 'rgba(255,255,255,0.55)';
    ctx.strokeText(line.text, line.x, line.y);
  }

  ctx.fillText(line.text, line.x, line.y);
  if ('letterSpacing' in canvasCtx) {
    canvasCtx.letterSpacing = '0px';
  }
  ctx.restore();
}

function drawCroppedFrame(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  wallpaper: Wallpaper,
): void {
  const { asset, crop } = wallpaper;
  const sx = crop.x * asset.width;
  const sy = crop.y * asset.height;
  const sw = Math.max(1, crop.w * asset.width);
  const sh = Math.max(1, crop.h * asset.height);
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
}

function drawFallbackScreen(ctx: CanvasRenderingContext2D, mode: PreviewMode, now: Date): void {
  ctx.save();
  if (mode === 'aod') {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
    ctx.fillStyle = 'rgba(255,138,76,0.55)';
    ctx.beginPath();
    ctx.arc(SCREEN_WIDTH / 2, 118, 3, 0, Math.PI * 2);
    ctx.fill();
    drawTextLine(
      ctx,
      {
        kind: 'time',
        text: formatClock(now, false),
        x: SCREEN_WIDTH / 2,
        y: 260,
        fontSize: 46,
        color: '#FF8A4C',
        letterSpacing: 0.6,
      },
      { shadow: false, alpha: 0.72 },
    );
    drawTextLine(
      ctx,
      {
        kind: 'date',
        text: formatDateText(now, 'dot'),
        x: SCREEN_WIDTH / 2,
        y: 306,
        fontSize: 12,
        color: '#FF8A4C',
        letterSpacing: 0.6,
      },
      { shadow: false, alpha: 0.5 },
    );
    ctx.restore();
    return;
  }

  const bg = ctx.createRadialGradient(160, 120, 10, 106, 260, 420);
  bg.addColorStop(0, '#26332E');
  bg.addColorStop(0.5, '#121816');
  bg.addColorStop(1, '#080B0A');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);

  ctx.strokeStyle = 'rgba(255,138,76,0.22)';
  ctx.lineWidth = 1.2;
  for (const radius of [120, 160, 204]) {
    ctx.beginPath();
    ctx.arc(196, 52, radius, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.fillStyle = '#FF6A3D';
  ctx.beginPath();
  ctx.roundRect(SCREEN_WIDTH / 2 - 8, 78, 16, 4, 2);
  ctx.fill();

  drawTextLine(
    ctx,
    {
      kind: 'date',
      text: 'BANDCRAFT',
      x: SCREEN_WIDTH / 2,
      y: 100,
      fontSize: 11,
      color: 'rgba(255,255,255,0.56)',
      letterSpacing: 3,
    },
    { shadow: false },
  );
  drawTextLine(
    ctx,
    {
      kind: 'time',
      text: formatClock(now, false),
      x: SCREEN_WIDTH / 2,
      y: 260,
      fontSize: 56,
      color: '#F8F5EF',
      letterSpacing: 0.6,
    },
    { shadow: true },
  );
  drawTextLine(
    ctx,
    {
      kind: 'date',
      text: formatDateText(now, 'dot'),
      x: SCREEN_WIDTH / 2,
      y: 312,
      fontSize: 13,
      color: '#FFD9B8',
      letterSpacing: 0.8,
    },
    { shadow: false, alpha: 0.92 },
  );
  drawTextLine(
    ctx,
    {
      kind: 'date',
      text: '导入素材 · 开始创作',
      x: SCREEN_WIDTH / 2,
      y: 458,
      fontSize: 11,
      color: 'rgba(255,255,255,0.42)',
      letterSpacing: 1.4,
    },
    { shadow: false },
  );
  ctx.restore();
}

function drawAodDisabled(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);

  ctx.strokeStyle = 'rgba(255,255,255,0.24)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(SCREEN_WIDTH / 2, 240, 17, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(SCREEN_WIDTH / 2 - 6, 240);
  ctx.lineTo(SCREEN_WIDTH / 2 + 6, 240);
  ctx.stroke();

  drawTextLine(
    ctx,
    {
      kind: 'date',
      text: '息屏显示已关闭',
      x: SCREEN_WIDTH / 2,
      y: 284,
      fontSize: 12,
      color: 'rgba(255,255,255,0.46)',
      letterSpacing: 0.8,
    },
    { shadow: false },
  );
  drawTextLine(
    ctx,
    {
      kind: 'date',
      text: '在右侧开启 AOD 后预览',
      x: SCREEN_WIDTH / 2,
      y: 305,
      fontSize: 10,
      color: 'rgba(255,255,255,0.26)',
      letterSpacing: 0.4,
    },
    { shadow: false },
  );
  ctx.restore();
}

const AOD_TIME_DIGIT_W = 46;
const AOD_TIME_DIGIT_H = 64;
const AOD_DATE_DIGIT_W = 20;
const AOD_DATE_DIGIT_H = 28;
const AOD_COLON_W = 12;

function drawAodDigit(
  ctx: CanvasRenderingContext2D,
  ch: string,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const size = Math.round(h * 0.92);
  ctx.font = `600 ${size}px "Helvetica Neue", Arial, "PingFang SC", sans-serif`;
  ctx.fillText(ch, x + w / 2, y + h / 2 + Math.round(h * 0.02));
  ctx.restore();
}

function drawAodBlob(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  color: string,
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * AOD 预览与导出真二进制子工程（Shape=30/32）保持同一布局：
 * 时间 46×64 数字 ×4 + 12 宽冒号，日期 20×28 数字 ×4 + 句点分隔；
 * 使用 aod.timeY / aod.dateY 与 aod.color，整包共用 1 个 AOD 屏。
 */
function drawAodLayer(
  ctx: CanvasRenderingContext2D,
  _wallpaper: Wallpaper,
  aod: AodConfig,
  now: Date,
): void {
  ctx.save();
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
  if (!aod.enabled || (!aod.showTime && !aod.showDate)) {
    ctx.restore();
    return;
  }
  const color = aod.color || '#FFFFFF';
  const pad2 = (value: number) => String(value).padStart(2, '0');

  if (aod.showTime) {
    const timeY = Math.max(0, Math.min(440, Math.round(aod.timeY ?? 200)));
    const tw = AOD_TIME_DIGIT_W * 2 + AOD_COLON_W + AOD_TIME_DIGIT_W * 2;
    const x0 = Math.floor((SCREEN_WIDTH - tw) / 2);
    const hour = pad2(now.getHours());
    const minute = pad2(now.getMinutes());
    const colonR = Math.max(1, Math.round(AOD_COLON_W * 0.28));
    const colonCx = x0 + AOD_TIME_DIGIT_W * 2 + Math.floor(AOD_COLON_W / 2);
    drawAodDigit(ctx, hour[0], x0, timeY, AOD_TIME_DIGIT_W, AOD_TIME_DIGIT_H, color);
    drawAodDigit(ctx, hour[1], x0 + AOD_TIME_DIGIT_W, timeY, AOD_TIME_DIGIT_W, AOD_TIME_DIGIT_H, color);
    drawAodBlob(ctx, colonCx, timeY + Math.round(AOD_TIME_DIGIT_H * 0.34), colonR, color);
    drawAodBlob(ctx, colonCx, timeY + Math.round(AOD_TIME_DIGIT_H * 0.68), colonR, color);
    const minX = x0 + AOD_TIME_DIGIT_W * 2 + AOD_COLON_W;
    drawAodDigit(ctx, minute[0], minX, timeY, AOD_TIME_DIGIT_W, AOD_TIME_DIGIT_H, color);
    drawAodDigit(ctx, minute[1], minX + AOD_TIME_DIGIT_W, timeY, AOD_TIME_DIGIT_W, AOD_TIME_DIGIT_H, color);
  }

  if (aod.showDate) {
    const dateY = Math.max(0, Math.min(460, Math.round(aod.dateY ?? 300)));
    const dw = AOD_DATE_DIGIT_W * 2 + AOD_COLON_W + AOD_DATE_DIGIT_W * 2;
    const dx = Math.floor((SCREEN_WIDTH - dw) / 2);
    const month = pad2(now.getMonth() + 1);
    const day = pad2(now.getDate());
    const dotR = Math.max(1, Math.round(AOD_COLON_W * 0.28));
    const dotCx = dx + AOD_DATE_DIGIT_W * 2 + Math.floor(AOD_COLON_W / 2);
    drawAodDigit(ctx, month[0], dx, dateY, AOD_DATE_DIGIT_W, AOD_DATE_DIGIT_H, color);
    drawAodDigit(ctx, month[1], dx + AOD_DATE_DIGIT_W, dateY, AOD_DATE_DIGIT_W, AOD_DATE_DIGIT_H, color);
    drawAodBlob(ctx, dotCx, dateY + Math.round(AOD_DATE_DIGIT_H * 0.83), dotR, color);
    const dayX = dx + AOD_DATE_DIGIT_W * 2 + AOD_COLON_W;
    drawAodDigit(ctx, day[0], dayX, dateY, AOD_DATE_DIGIT_W, AOD_DATE_DIGIT_H, color);
    drawAodDigit(ctx, day[1], dayX + AOD_DATE_DIGIT_W, dateY, AOD_DATE_DIGIT_W, AOD_DATE_DIGIT_H, color);
  }
  ctx.restore();
}

/**
 * 唯一的主表盘渲染入口：严格绘制到 212×520 画布。
 * 主屏与 AOD 共用同一套裁剪坐标、文字布局与配色配置。
 */
export function renderWatchface(
  ctx: CanvasRenderingContext2D,
  options: RenderWatchfaceOptions,
): void {
  const { mode, now, wallpaper, frame, aodActive } = options;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);

  if (!wallpaper) {
    drawFallbackScreen(ctx, mode, now);
    ctx.restore();
    return;
  }

  const { asset } = wallpaper;
  let source: CanvasImageSource | null = null;
  if (asset.kind === 'image') {
    source = frame?.image ?? null;
  } else if (asset.kind === 'gif') {
    source = frame?.gifFrame ?? null;
  } else if (asset.kind === 'video') {
    const video = frame?.video;
    if (video && video.readyState >= 2 && video.videoWidth > 0) {
      source = video;
    }
  }

  if (mode === 'aod') {
    if (!aodActive) {
      drawAodDisabled(ctx);
    } else {
      drawAodLayer(ctx, wallpaper, wallpaper.aod, now);
    }
    ctx.restore();
    return;
  }

  ctx.fillStyle = '#0E1211';
  ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);

  if (asset.kind === 'procedural' && wallpaper.procedural) {
    renderProceduralFrame(
      ctx,
      wallpaper.procedural.templateId,
      wallpaper.procedural.params,
      frame?.proceduralTime ?? now.getTime() / 1000,
    );
  } else if (source) {
    drawCroppedFrame(ctx, source, wallpaper);
  } else {
    const placeholder = ctx.createLinearGradient(0, 0, 0, SCREEN_HEIGHT);
    placeholder.addColorStop(0, '#1C2522');
    placeholder.addColorStop(1, '#0B0F0E');
    ctx.fillStyle = placeholder;
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
  }

  const topScrim = ctx.createLinearGradient(0, 0, 0, 150);
  topScrim.addColorStop(0, 'rgba(0,0,0,0.2)');
  topScrim.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = topScrim;
  ctx.fillRect(0, 0, SCREEN_WIDTH, 150);

  const bottomScrim = ctx.createLinearGradient(0, 370, 0, SCREEN_HEIGHT);
  bottomScrim.addColorStop(0, 'rgba(0,0,0,0)');
  bottomScrim.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = bottomScrim;
  ctx.fillRect(0, 370, SCREEN_WIDTH, SCREEN_HEIGHT - 370);

  const lines = buildTextLayout(now, wallpaper.style.time, wallpaper.style.date, {
    forAod: false,
    enabledTime: wallpaper.style.time.enabled,
    enabledDate: wallpaper.style.date.enabled,
    timeColor: wallpaper.style.time.color,
    dateColor: wallpaper.style.date.color,
  });

  for (const line of lines) {
    drawTextLine(ctx, line, {
      shadow: true,
      alpha: line.kind === 'time' ? 1 : 0.96,
    });
  }

  ctx.restore();
}
