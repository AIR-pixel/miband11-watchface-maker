import { DATE_FONT_FAMILY, SCREEN_HEIGHT, SCREEN_WIDTH, TIME_FONT_FAMILY } from '../domain/constants';
import type {
  AuroraPalette,
  AuroraParams,
  CountdownParams,
  PixelPalette,
  PixelSkyParams,
  PomodoroParams,
  ProceduralParamsMap,
  ProceduralTemplateId,
} from '../domain/types';

const W = SCREEN_WIDTH;
const H = SCREEN_HEIGHT;

export interface ProceduralTemplateInfo {
  id: ProceduralTemplateId;
  name: string;
  tagline: string;
}

export const PROCEDURAL_TEMPLATES: ProceduralTemplateInfo[] = [
  {
    id: 'countdown',
    name: '目标纪念壁纸',
    tagline: '考研 / 四六级 / 期末 / 放假纪念日；导出时固定展示生成时刻的剩余天数',
  },
  {
    id: 'pomodoro',
    name: '专注呼吸动效',
    tagline: '柔和呼吸光圈与节奏背景；导出为循环动效，不包含设备端计时逻辑',
  },
  {
    id: 'aurora',
    name: '流体极光',
    tagline: '可自定义主色系与流动速度的渐变极光',
  },
  {
    id: 'pixel-sky',
    name: '像素夜空',
    tagline: '复古像素星空、月亮与流星动画',
  },
];

export const AURORA_PALETTE_LABELS: Record<AuroraPalette, string> = {
  aurora: '极光青',
  violet: '紫罗兰',
  ember: '落日橙',
  ice: '冰川蓝',
};

export const PIXEL_PALETTE_LABELS: Record<PixelPalette, string> = {
  midnight: '午夜蓝',
  dusk: '暮光紫',
  teal: '青绿夜',
};

const AURORA_PALETTES: Record<AuroraPalette, [string, string, string]> = {
  aurora: ['#34F5C5', '#4D7CFE', '#8B5CF6'],
  violet: ['#C084FC', '#F472B6', '#6366F1'],
  ember: ['#FF7A45', '#FFD166', '#FF3D81'],
  ice: ['#7DD3FC', '#A5F3FC', '#818CF8'],
};

const PIXEL_PALETTES: Record<
  PixelPalette,
  { top: string; mid: string; bottom: string; star: string; accent: string; far: string; near: string; moon: string }
> = {
  midnight: {
    top: '#050914',
    mid: '#0B1B3A',
    bottom: '#152C52',
    star: '#F8FAFC',
    accent: '#FDE68A',
    far: '#12284A',
    near: '#081426',
    moon: '#FEF3C7',
  },
  dusk: {
    top: '#100A22',
    mid: '#281448',
    bottom: '#43205C',
    star: '#FCE7F3',
    accent: '#FDBA74',
    far: '#2B174C',
    near: '#130A24',
    moon: '#FDE68A',
  },
  teal: {
    top: '#03121A',
    mid: '#072B35',
    bottom: '#0E3D45',
    star: '#ECFEFF',
    accent: '#6EE7B7',
    far: '#0D3640',
    near: '#041A20',
    moon: '#D1FAE5',
  },
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function toDateInputValue(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseDateInput(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

export function countdownDays(params: CountdownParams): {
  remaining: number;
  progress: number;
  target: Date;
} {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = parseDateInput(params.targetDate) ?? new Date(today.getTime() + 100 * 86400000);
  const start = parseDateInput(params.startDate) ?? today;
  const remaining = Math.max(0, Math.ceil((target.getTime() - today.getTime()) / 86400000));
  const total = Math.max(1, target.getTime() - start.getTime());
  const progress = clamp01((today.getTime() - start.getTime()) / total);
  return { remaining, progress, target };
}

function formatDotDate(date: Date): string {
  return `${pad2(date.getMonth() + 1)}.${pad2(date.getDate())}`;
}

function hash(n: number): number {
  const value = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return value - Math.floor(value);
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
  if ([r, g, b].some((v) => Number.isNaN(v))) return [255, 138, 76];
  return [r, g, b];
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${clamp01(alpha).toFixed(3)})`;
}

export function createDefaultCountdownParams(): CountdownParams {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 100);
  return {
    eventName: '期末考试',
    targetDate: toDateInputValue(target),
    startDate: toDateInputValue(today),
    accent: '#FF8A4C',
  };
}

export function createDefaultPomodoroParams(): PomodoroParams {
  return {
    focusMinutes: 25,
    breakMinutes: 5,
    accent: '#FF7A59',
  };
}

export function createDefaultAuroraParams(): AuroraParams {
  return {
    palette: 'aurora',
    speed: 1,
  };
}

export function createDefaultPixelSkyParams(): PixelSkyParams {
  return {
    density: 0.65,
    speed: 1,
    palette: 'midnight',
  };
}

export function createDefaultProceduralParams<T extends ProceduralTemplateId>(
  id: T,
): ProceduralParamsMap[T] {
  switch (id) {
    case 'countdown':
      return createDefaultCountdownParams() as ProceduralParamsMap[T];
    case 'pomodoro':
      return createDefaultPomodoroParams() as ProceduralParamsMap[T];
    case 'aurora':
      return createDefaultAuroraParams() as ProceduralParamsMap[T];
    case 'pixel-sky':
      return createDefaultPixelSkyParams() as ProceduralParamsMap[T];
    default:
      return createDefaultCountdownParams() as ProceduralParamsMap[T];
  }
}

function asRecord(input: unknown): Record<string, unknown> | null {
  if (!input || typeof input !== 'object') return null;
  return input as Record<string, unknown>;
}

/** 容错合并本地持久化或外部输入，保证参数始终落在合法范围内。 */
export function normalizeProceduralParams<T extends ProceduralTemplateId>(
  id: T,
  input: unknown,
): ProceduralParamsMap[T] {
  const defaults = createDefaultProceduralParams(id);
  const raw = asRecord(input);
  if (!raw) return defaults;

  if (id === 'countdown') {
    const base = defaults as CountdownParams;
    const eventName =
      typeof raw.eventName === 'string' && raw.eventName.trim()
        ? raw.eventName.trim().slice(0, 16)
        : base.eventName;
    const targetDate =
      typeof raw.targetDate === 'string' && parseDateInput(raw.targetDate)
        ? raw.targetDate
        : base.targetDate;
    const startDate =
      typeof raw.startDate === 'string' && parseDateInput(raw.startDate)
        ? raw.startDate
        : base.startDate;
    const accent = typeof raw.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.accent)
      ? raw.accent
      : base.accent;
    return { eventName, targetDate, startDate, accent } as ProceduralParamsMap[T];
  }

  if (id === 'pomodoro') {
    const base = defaults as PomodoroParams;
    const focusMinutes =
      typeof raw.focusMinutes === 'number' && Number.isFinite(raw.focusMinutes)
        ? clamp(Math.round(raw.focusMinutes), 1, 90)
        : base.focusMinutes;
    const breakMinutes =
      typeof raw.breakMinutes === 'number' && Number.isFinite(raw.breakMinutes)
        ? clamp(Math.round(raw.breakMinutes), 1, 30)
        : base.breakMinutes;
    const accent = typeof raw.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.accent)
      ? raw.accent
      : base.accent;
    return { focusMinutes, breakMinutes, accent } as ProceduralParamsMap[T];
  }

  if (id === 'aurora') {
    const base = defaults as AuroraParams;
    const palette =
      typeof raw.palette === 'string' && raw.palette in AURORA_PALETTE_LABELS
        ? (raw.palette as AuroraPalette)
        : base.palette;
    const speed =
      typeof raw.speed === 'number' && Number.isFinite(raw.speed)
        ? clamp(raw.speed, 0.4, 2.4)
        : base.speed;
    return { palette, speed } as ProceduralParamsMap[T];
  }

  const base = defaults as PixelSkyParams;
  const palette =
    typeof raw.palette === 'string' && raw.palette in PIXEL_PALETTE_LABELS
      ? (raw.palette as PixelPalette)
      : base.palette;
  const density =
    typeof raw.density === 'number' && Number.isFinite(raw.density)
      ? clamp(raw.density, 0.3, 1)
      : base.density;
  const speed =
    typeof raw.speed === 'number' && Number.isFinite(raw.speed)
      ? clamp(raw.speed, 0.4, 2)
      : base.speed;
  return { density, speed, palette } as ProceduralParamsMap[T];
}

export function getProceduralTemplateInfo(id: ProceduralTemplateId): ProceduralTemplateInfo {
  return PROCEDURAL_TEMPLATES.find((item) => item.id === id) ?? PROCEDURAL_TEMPLATES[0];
}

/* -------------------------------------------------------------------------- */
/*                              模板 1：目标倒计时                              */
/* -------------------------------------------------------------------------- */

function renderCountdown(ctx: CanvasRenderingContext2D, p: CountdownParams, t: number): void {
  const accent = p.accent || '#FF8A4C';
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0B1220');
  bg.addColorStop(0.52, '#111827');
  bg.addColorStop(1, '#05070D');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glowX = W * 0.5 + Math.sin(t * 0.5) * 22;
  const glowY = 258 + Math.cos(t * 0.4) * 18;
  const glow = ctx.createRadialGradient(glowX, glowY, 8, glowX, glowY, 190);
  glow.addColorStop(0, rgba(accent, 0.28));
  glow.addColorStop(0.5, rgba(accent, 0.08));
  glow.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // 微光粒子：缓慢上浮并闪烁
  for (let i = 0; i < 34; i += 1) {
    const seed = i * 17.31 + 4.7;
    const baseX = hash(seed) * W;
    const baseY = hash(seed + 1.3) * H;
    const speed = 5 + hash(seed + 2.7) * 13;
    const y = ((baseY - t * speed) % H + H) % H;
    const twinkle = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * (1 + hash(seed + 3.1) * 2) + seed));
    const size = 0.7 + hash(seed + 4.9) * 1.8;
    ctx.globalAlpha = twinkle * 0.75;
    ctx.fillStyle = i % 3 === 0 ? accent : '#FFFFFF';
    ctx.beginPath();
    ctx.arc(baseX + Math.sin(t * 0.6 + seed) * 4, y, size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  const { remaining, progress, target } = countdownDays(p);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = rgba(accent, 0.88);
  ctx.font = `700 8px ${DATE_FONT_FAMILY}`;
  ctx.fillText('T A R G E T   C O U N T D O W N', W / 2, 28);

  const eventName = p.eventName.trim() || '目标倒计时';
  ctx.fillStyle = '#E5E7EB';
  ctx.font = `700 14px ${DATE_FONT_FAMILY}`;
  ctx.fillText(eventName, W / 2, 54, 176);

  ctx.fillStyle = rgba(accent, 0.55);
  ctx.fillRect(W / 2 - 14, 68, 28, 2);

  // 进度光环
  const cx = W / 2;
  const cy = 262;
  const radius = 72;

  ctx.lineWidth = 6;
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  const startAngle = -Math.PI / 2;
  const endAngle = startAngle + Math.PI * 2 * progress;
  if (progress > 0.002) {
    ctx.save();
    ctx.shadowColor = rgba(accent, 0.85);
    ctx.shadowBlur = 12;
    ctx.lineCap = 'round';
    ctx.lineWidth = 6;
    ctx.strokeStyle = accent;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, startAngle, endAngle);
    ctx.stroke();
    ctx.restore();
  }

  // 光环上的呼吸光点
  const pulse = 0.5 + 0.5 * Math.sin(t * 2.1);
  const dotX = cx + Math.cos(endAngle) * radius;
  const dotY = cy + Math.sin(endAngle) * radius;
  ctx.save();
  ctx.shadowColor = accent;
  ctx.shadowBlur = 8 + pulse * 6;
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(dotX, dotY, 3.2 + pulse * 0.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 缓慢旋转的虚线内环
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(t * 0.18);
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 6]);
  ctx.beginPath();
  ctx.arc(0, 0, radius - 13, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = '#F8FAFC';
  ctx.font = `700 ${remaining > 999 ? 40 : 54}px ${TIME_FONT_FAMILY}`;
  ctx.fillText(String(remaining), cx, cy - 4);

  ctx.fillStyle = rgba(accent, 0.92);
  ctx.font = `700 10px ${DATE_FONT_FAMILY}`;
  ctx.fillText('DAYS LEFT', cx, cy + 32);

  ctx.fillStyle = 'rgba(226,232,240,0.78)';
  ctx.font = `600 11px ${DATE_FONT_FAMILY}`;
  ctx.fillText(`目标 ${formatDotDate(target)}`, cx, 360);

  ctx.fillStyle = 'rgba(148,163,184,0.85)';
  ctx.font = `600 9px ${TIME_FONT_FAMILY}`;
  ctx.fillText(`${Math.round(progress * 100)}% 已走过`, cx, 378);

  // 底部装饰刻度
  for (let i = 0; i < 9; i += 1) {
    const active = i <= Math.round(progress * 8);
    ctx.fillStyle = active ? rgba(accent, 0.85) : 'rgba(255,255,255,0.14)';
    ctx.beginPath();
    ctx.arc(W / 2 - 32 + i * 8, 412, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/* -------------------------------------------------------------------------- */
/*                            模板 2：极简呼吸番茄钟                            */
/* -------------------------------------------------------------------------- */

function renderPomodoro(ctx: CanvasRenderingContext2D, p: PomodoroParams, t: number): void {
  const focusSec = clamp(Math.round(p.focusMinutes), 1, 90) * 60;
  const breakSec = clamp(Math.round(p.breakMinutes), 1, 30) * 60;
  const cycle = Math.max(1, focusSec + breakSec);
  const phaseT = ((t % cycle) + cycle) % cycle;
  const isBreak = phaseT >= focusSec;
  const color = isBreak ? '#7DD3FC' : p.accent || '#FF7A59';

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#15110F');
  bg.addColorStop(0.5, '#0E0B0B');
  bg.addColorStop(1, '#070606');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // 呼吸曲线：6 秒一次完整呼吸
  const breathWave = Math.sin((t / 6) * Math.PI * 2 - Math.PI / 2);
  const breath = 0.5 + 0.5 * breathWave;

  // 节奏背景：缓慢横向流动的柔光带
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (let i = 0; i < 5; i += 1) {
    const y = 90 + i * 88 + Math.sin(t * 0.5 + i * 1.4) * 18;
    const alpha = 0.035 + 0.045 * (0.5 + 0.5 * Math.sin(t * 0.9 + i * 1.1));
    const band = ctx.createLinearGradient(0, y - 44, 0, y + 44);
    band.addColorStop(0, rgba(color, 0));
    band.addColorStop(0.5, rgba(color, alpha));
    band.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = band;
    ctx.fillRect(0, y - 44, W, 88);
  }
  ctx.restore();

  const cx = W / 2;
  const cy = 260;

  // 呼吸主光晕
  const glowRadius = 104 + breath * 46;
  const glow = ctx.createRadialGradient(cx, cy, 8, cx, cy, glowRadius);
  glow.addColorStop(0, rgba(color, 0.16 + breath * 0.16));
  glow.addColorStop(0.52, rgba(color, 0.05 + breath * 0.06));
  glow.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // 三层呼吸光圈
  for (let k = 0; k < 3; k += 1) {
    const offset = k * 0.11;
    const localBreath = 0.5 + 0.5 * Math.sin(((t / 6) + offset) * Math.PI * 2 - Math.PI / 2);
    const radius = 64 + k * 21 + localBreath * 10;
    ctx.strokeStyle = rgba(color, 0.3 - k * 0.08 + localBreath * 0.2);
    ctx.lineWidth = 2.1 - k * 0.45;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 主呼吸环
  const mainRadius = 62 + breath * 4;
  ctx.save();
  ctx.shadowColor = rgba(color, 0.65);
  ctx.shadowBlur = 8 + breath * 8;
  ctx.strokeStyle = rgba(color, 0.85);
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(cx, cy, mainRadius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // 轨道光点：围绕主环缓慢旋转
  const orbitAngle = t * 0.5;
  const orbitX = cx + Math.cos(orbitAngle) * mainRadius;
  const orbitY = cy + Math.sin(orbitAngle) * mainRadius;
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = 10;
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(orbitX, orbitY, 2.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 环周刻度：随呼吸律动
  ctx.save();
  ctx.translate(cx, cy);
  for (let i = 0; i < 24; i += 1) {
    const angle = (i / 24) * Math.PI * 2;
    const inner = 78 + (i % 3 === 0 ? 0 : 3);
    const outer = 83 + breath * 3;
    ctx.strokeStyle = rgba(color, 0.18 + (i % 3 === 0 ? 0.18 : 0.05));
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
    ctx.lineTo(Math.cos(angle) * outer, Math.sin(angle) * outer);
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = 'rgba(255,255,255,0.42)';
  ctx.font = `700 8px ${DATE_FONT_FAMILY}`;
  ctx.fillText('B R E A T H E   ·   F O C U S', W / 2, 44);

  const phaseLabel = isBreak ? '休息' : '专注';
  const phaseMinutes = isBreak ? p.breakMinutes : p.focusMinutes;
  const pillWidth = 92;
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.beginPath();
  ctx.roundRect(W / 2 - pillWidth / 2, 414, pillWidth, 24, 12);
  ctx.fill();
  ctx.fillStyle = rgba(color, 0.9);
  ctx.beginPath();
  ctx.arc(W / 2 - pillWidth / 2 + 14, 426, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  ctx.font = `600 10px ${DATE_FONT_FAMILY}`;
  ctx.fillText(`${phaseLabel} · ${phaseMinutes} MIN`, W / 2 + 5, 426);

  ctx.fillStyle = 'rgba(255,255,255,0.46)';
  ctx.font = `600 9px ${DATE_FONT_FAMILY}`;
  ctx.fillText(breathWave < 0 ? '吸 气' : '呼 气', W / 2, 462);

  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.font = `600 8px ${TIME_FONT_FAMILY}`;
  ctx.fillText(`${p.focusMinutes} / ${p.breakMinutes} POMODORO`, W / 2, 486);

  ctx.restore();
}

/* -------------------------------------------------------------------------- */
/*                              模板 3：流体极光                                */
/* -------------------------------------------------------------------------- */

function renderAurora(ctx: CanvasRenderingContext2D, p: AuroraParams, t: number): void {
  const colors = AURORA_PALETTES[p.palette] ?? AURORA_PALETTES.aurora;
  const speed = clamp(p.speed, 0.4, 2.4);
  const tt = t * speed;

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#03050F');
  bg.addColorStop(0.48, '#06101F');
  bg.addColorStop(1, '#02060C');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // 星点
  for (let i = 0; i < 46; i += 1) {
    const seed = i * 9.17 + 2.3;
    const x = hash(seed) * W;
    const y = hash(seed + 1.1) * H * 0.7;
    const alpha = 0.18 + 0.55 * (0.5 + 0.5 * Math.sin(t * (0.8 + hash(seed + 2) * 1.6) + seed));
    ctx.fillStyle = `rgba(255,255,255,${alpha.toFixed(3)})`;
    ctx.fillRect(x, y, hash(seed + 3) > 0.8 ? 2 : 1, 1);
  }

  // 极光帘幕：三层带渐变透明度的流动光带
  const ribbons = [
    { base: 148, amp: 46, height: 210, freq: 1.15, phase: 0.0, color: colors[0], alpha: 0.4, width: 1.0 },
    { base: 236, amp: 56, height: 190, freq: 1.45, phase: 1.9, color: colors[1], alpha: 0.34, width: 1.25 },
    { base: 330, amp: 40, height: 170, freq: 1.9, phase: 3.4, color: colors[2], alpha: 0.3, width: 0.85 },
    { base: 196, amp: 64, height: 230, freq: 0.95, phase: 5.1, color: colors[0], alpha: 0.22, width: 1.5 },
  ];

  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (const ribbon of ribbons) {
    const drift = tt * (0.42 + ribbon.width * 0.18);
    const topPoints: Array<[number, number]> = [];
    for (let x = -16; x <= W + 16; x += 6) {
      const nx = x / W;
      const y =
        ribbon.base +
        Math.sin(nx * Math.PI * 2 * ribbon.freq + drift + ribbon.phase) * ribbon.amp +
        Math.sin(nx * Math.PI * 2 * ribbon.freq * 2.3 - drift * 0.7 + ribbon.phase) * ribbon.amp * 0.24;
      topPoints.push([x, y]);
    }

    const grad = ctx.createLinearGradient(0, ribbon.base - ribbon.amp, 0, ribbon.base + ribbon.height);
    grad.addColorStop(0, rgba(ribbon.color, 0));
    grad.addColorStop(0.28, rgba(ribbon.color, ribbon.alpha));
    grad.addColorStop(0.62, rgba(ribbon.color, ribbon.alpha * 0.55));
    grad.addColorStop(1, rgba(ribbon.color, 0));

    ctx.save();
    ctx.filter = 'blur(9px)';
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(topPoints[0][0], topPoints[0][1]);
    for (const [x, y] of topPoints) ctx.lineTo(x, y);
    for (let i = topPoints.length - 1; i >= 0; i -= 1) {
      const [x, y] = topPoints[i];
      const fold = ribbon.height * (0.72 + 0.28 * Math.sin(x / 46 + drift * 1.4 + ribbon.phase));
      ctx.lineTo(x + Math.sin(x / 38 + tt * 0.5) * 12, y + fold);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // 帘幕高光边缘
    ctx.save();
    ctx.filter = 'blur(1.2px)';
    ctx.strokeStyle = rgba(ribbon.color, ribbon.alpha * 0.9);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let i = 0; i < topPoints.length; i += 1) {
      const [x, y] = topPoints[i];
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  // 柔和极光光晕
  const orbX = W * 0.5 + Math.sin(tt * 0.35) * 44;
  const orbY = 220 + Math.cos(tt * 0.28) * 60;
  const orb = ctx.createRadialGradient(orbX, orbY, 4, orbX, orbY, 150);
  orb.addColorStop(0, rgba(colors[1], 0.22));
  orb.addColorStop(1, rgba(colors[1], 0));
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.fillStyle = orb;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  const bottom = ctx.createLinearGradient(0, H - 150, 0, H);
  bottom.addColorStop(0, 'rgba(2,6,12,0)');
  bottom.addColorStop(1, 'rgba(2,6,12,0.72)');
  ctx.fillStyle = bottom;
  ctx.fillRect(0, H - 150, W, 150);
}

/* -------------------------------------------------------------------------- */
/*                              模板 4：像素夜空                                */
/* -------------------------------------------------------------------------- */

function renderPixelSky(ctx: CanvasRenderingContext2D, p: PixelSkyParams, t: number): void {
  const pal = PIXEL_PALETTES[p.palette] ?? PIXEL_PALETTES.midnight;
  const speed = clamp(p.speed, 0.4, 2);
  const density = clamp(p.density, 0.3, 1);

  // 复古色带天空 + 抖动过渡
  const bands = 13;
  const bandH = Math.ceil(H / bands);
  for (let i = 0; i < bands; i += 1) {
    const ratio = i / (bands - 1);
    let color: string;
    if (ratio < 0.5) {
      color = mixHex(pal.top, pal.mid, ratio * 2);
    } else {
      color = mixHex(pal.mid, pal.bottom, (ratio - 0.5) * 2);
    }
    ctx.fillStyle = color;
    ctx.fillRect(0, i * bandH, W, bandH + 1);
  }
  // 色带边界的像素抖动
  for (let i = 1; i < bands; i += 1) {
    const y = i * bandH;
    for (let x = 0; x < W; x += 4) {
      const seed = i * 31.7 + x * 0.37;
      if (hash(seed) > 0.52) {
        ctx.fillStyle = i < bands / 2 ? pal.top : pal.mid;
        ctx.fillRect(x, y - 2, 4, 2);
      }
    }
  }

  // 像素月亮
  const moonX = 172;
  const moonY = 46;
  const moonR = 13;
  for (let dy = -moonR; dy <= moonR; dy += 2) {
    for (let dx = -moonR; dx <= moonR; dx += 2) {
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist <= moonR) {
        const crater = hash(dx * 3.1 + dy * 7.7 + 1.4) > 0.82;
        ctx.fillStyle = crater ? mixHex(pal.moon, '#94A3B8', 0.45) : pal.moon;
        ctx.fillRect(moonX + dx, moonY + dy, 2, 2);
      } else if (dist <= moonR + 5 && hash(dx * 5.3 + dy * 2.9) > 0.86) {
        ctx.fillStyle = rgba(pal.moon, 0.16);
        ctx.fillRect(moonX + dx, moonY + dy, 2, 2);
      }
    }
  }

  // 像素星星
  const starCount = Math.round(42 + density * 96);
  for (let i = 0; i < starCount; i += 1) {
    const seed = i * 13.77 + 7.1;
    const x = Math.floor(hash(seed) * (W / 2)) * 2;
    const y = Math.floor((hash(seed + 1.7) * 0.72 * H) / 2) * 2;
    const twinkle = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(t * speed * (0.8 + hash(seed + 2.9) * 1.8) + seed));
    const size = hash(seed + 4.3) > 0.86 ? 4 : 2;
    ctx.globalAlpha = twinkle;
    ctx.fillStyle = i % 9 === 0 ? pal.accent : pal.star;
    ctx.fillRect(x, y, size, size);
  }
  ctx.globalAlpha = 1;

  // 像素流星
  for (let m = 0; m < 2; m += 1) {
    const period = 3.6 + m * 0.9;
    const local = (((t * speed + m * 1.7) % period) + period) % period;
    const travel = 1.05;
    if (local < travel) {
      const progress = local / travel;
      const startX = 26 + m * 76;
      const startY = 52 + m * 74;
      const dx = 118 - m * 26;
      const dy = 74 + m * 10;
      const headX = startX + dx * progress;
      const headY = startY + dy * progress;
      for (let k = 0; k < 7; k += 1) {
        const trail = progress - k * 0.045;
        if (trail < 0) continue;
        const x = Math.floor((startX + dx * trail) / 2) * 2;
        const y = Math.floor((startY + dy * trail) / 2) * 2;
        const alpha = (1 - k / 7) * (1 - progress * 0.35);
        ctx.fillStyle = rgba(k === 0 ? '#FFFFFF' : pal.accent, alpha);
        ctx.fillRect(x, y, k === 0 ? 4 : 2, k === 0 ? 4 : 2);
      }
      if (hash(headX + headY) > 0.4) {
        ctx.fillStyle = rgba(pal.accent, 0.18 * (1 - progress));
        ctx.fillRect(Math.floor(headX / 2) * 2 - 2, Math.floor(headY / 2) * 2 - 2, 8, 8);
      }
    }
  }

  // 像素远山与近山
  const drawPixelRidge = (
    baseY: number,
    amplitude: number,
    seed: number,
    color: string,
  ) => {
    ctx.fillStyle = color;
    for (let x = 0; x < W; x += 4) {
      const h =
        Math.sin((x / W) * Math.PI * 2.4 + seed) * amplitude +
        Math.sin((x / W) * Math.PI * 5.2 + seed * 2.1) * amplitude * 0.42;
      const top = Math.floor((baseY - h) / 4) * 4;
      ctx.fillRect(x, top, 4, H - top);
    }
  };
  drawPixelRidge(410, 26, 1.3, pal.far);
  drawPixelRidge(452, 20, 3.8, pal.near);

  // 地面剪影与几棵像素树
  ctx.fillStyle = pal.near;
  ctx.fillRect(0, 494, W, H - 494);
  for (let i = 0; i < 4; i += 1) {
    const treeX = 20 + i * 56 + (i % 2) * 12;
    const treeH = 14 + (i % 3) * 6;
    ctx.fillRect(treeX, 492 - treeH, 4, treeH);
    ctx.fillRect(treeX - 4, 488 - treeH, 12, 4);
    ctx.fillRect(treeX - 2, 484 - treeH, 8, 4);
  }

  // 复古扫描线
  ctx.fillStyle = 'rgba(0,0,0,0.08)';
  for (let y = 0; y < H; y += 4) {
    ctx.fillRect(0, y, W, 1);
  }
}

function mixHex(a: string, b: string, ratio: number): string {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  const r = Math.round(r1 + (r2 - r1) * clamp01(ratio));
  const g = Math.round(g1 + (g2 - g1) * clamp01(ratio));
  const bl = Math.round(b1 + (b2 - b1) * clamp01(ratio));
  return `rgb(${r},${g},${bl})`;
}

/**
 * 统一程序化帧渲染入口：严格按 212×520 坐标系绘制当前时刻 t（秒）的背景画面。
 * 不重置画布 transform，便于裁剪预览以缩放矩阵直接复用。
 */
export function renderProceduralFrame(
  ctx: CanvasRenderingContext2D,
  templateId: ProceduralTemplateId,
  params: ProceduralParamsMap[ProceduralTemplateId],
  timeSeconds: number,
): void {
  const t = Number.isFinite(timeSeconds) ? timeSeconds : 0;
  ctx.save();
  try {
    switch (templateId) {
      case 'countdown':
        renderCountdown(ctx, params as CountdownParams, t);
        break;
      case 'pomodoro':
        renderPomodoro(ctx, params as PomodoroParams, t);
        break;
      case 'aurora':
        renderAurora(ctx, params as AuroraParams, t);
        break;
      case 'pixel-sky':
        renderPixelSky(ctx, params as PixelSkyParams, t);
        break;
      default:
        break;
    }
  } finally {
    ctx.restore();
  }
}
