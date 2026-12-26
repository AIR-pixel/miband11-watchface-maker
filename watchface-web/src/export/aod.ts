/**
 * 息屏显示（AOD）子工程：控件规划 + 描述记录推导 + 素材绘制。
 * 移植自老仓库 watchface-web/src/core/aod.js（与 watchface-android/core/face/AodGen.java、
 * watchface-tool/watchface_tool/aod.py 做过 12 例 × 13 字段对拍）。
 *
 * 三条硬事实：
 *  1. AOD 屏不支持 Lua，只能是 Shape=30（静态图）与 Shape=32（数字位图 + Value_Src）。
 *  2. Value_Src 里的数据源 ID 编译器不校验，设备侧 dataman 运行期解析。
 *  3. AOD 上的 Shape=30 便宜（w*h*4 + 60）；主屏上的才会被合成为整屏位图（+441 KB）。
 */

export const SCREEN_W = 212;
export const SCREEN_H = 520;

export const TIME_DIGIT_W = 46;
export const TIME_DIGIT_H = 64;
export const DATE_DIGIT_W = 20;
export const DATE_DIGIT_H = 28;
export const COLON_W = 12;
/** 官方样本的 BitmapList 是 11 张：0..9 再补一张 0。 */
export const DIGIT_IMAGE_COUNT = 11;

export const AOD_SRC = {
  HOUR: '0811',
  MINUTE: '1011',
  MONTH: '1012',
  DAY: '1812',
} as const;

export const AOD_TAG = {
  ANCHOR: 0x0000,
  BITMAP: 0x0200,
  ARRAY: 0x0300,
  SMALL: 0x0700,
} as const;

export type AodTimeMode = 'time' | 'both' | 'date' | 'none';
export type AodBgMode = 'none' | 'black' | 'custom';

export interface AodPlanConfig {
  enabled?: boolean;
  bgMode?: AodBgMode;
  timeMode?: AodTimeMode;
  timeY?: number;
  dateY?: number;
  color?: string;
  timeDigitW?: number;
  timeDigitH?: number;
  dateDigitW?: number;
  dateDigitH?: number;
  colonW?: number;
}

export interface AodWidget {
  kind: 30 | 32;
  name: string;
  img?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  digitW?: number;
  digitH?: number;
  digits?: number;
  valueSrc?: string;
  bitmapList?: string[];
}

export interface AodImage {
  w: number;
  h: number;
  bgra: Uint8Array;
}

export interface AodRecord {
  idx: number;
  tag: number;
  payload: Uint8Array;
}

export type MaskRenderer = (ch: string, w: number, h: number) => Uint8Array;

function digitFile(time: boolean, i: number): string {
  return time
    ? `aod_t_${String(i).padStart(2, '0')}`
    : `aod_d_${String(i).padStart(2, '0')}`;
}

/** 10 张 + 补一张 0 = 11 项；时分共用同一份 */
export function digitList(time: boolean): string[] {
  const list: string[] = [];
  for (let i = 0; i < 10; i += 1) list.push(digitFile(time, i));
  list.push(digitFile(time, 0));
  return list;
}

/** 由 showTime / showDate 推导 timeMode；老版仅支持 time / both，这里扩展支持 date-only */
export function timeModeOf(cfg: { showTime: boolean; showDate: boolean }): AodTimeMode {
  if (cfg.showTime && cfg.showDate) return 'both';
  if (cfg.showTime) return 'time';
  if (cfg.showDate) return 'date';
  return 'none';
}

/** 按配置算出控件列表，顺序：底图 → 时 → 冒号 → 分 → 月 → 冒号 → 日 */
export function planAod(cfg: AodPlanConfig): AodWidget[] {
  const c: Required<AodPlanConfig> = {
    enabled: cfg.enabled ?? true,
    bgMode: cfg.bgMode ?? 'none',
    timeMode: cfg.timeMode ?? 'time',
    timeY: cfg.timeY ?? 200,
    dateY: cfg.dateY ?? 300,
    color: cfg.color ?? '#FFFFFF',
    timeDigitW: cfg.timeDigitW ?? TIME_DIGIT_W,
    timeDigitH: cfg.timeDigitH ?? TIME_DIGIT_H,
    dateDigitW: cfg.dateDigitW ?? DATE_DIGIT_W,
    dateDigitH: cfg.dateDigitH ?? DATE_DIGIT_H,
    colonW: cfg.colonW ?? COLON_W,
  };
  const ws: AodWidget[] = [];
  if (!c.enabled || c.timeMode === 'none') return ws;
  const hasBg = c.bgMode === 'black' || c.bgMode === 'custom';
  if (hasBg) {
    ws.push({ kind: 30, name: 'aod_bg', img: 'aod_bg', x: 0, y: 0, w: SCREEN_W, h: SCREEN_H });
  }

  const t = c.timeMode === 'time' || c.timeMode === 'both';
  const d = c.timeMode === 'both' || c.timeMode === 'date';
  if (t) {
    const tw = c.timeDigitW * 2 + c.colonW + c.timeDigitW * 2;
    const x0 = Math.floor((SCREEN_W - tw) / 2);
    ws.push({
      kind: 32,
      name: 'aod_hour',
      x: x0,
      y: c.timeY,
      w: c.timeDigitW * 2,
      h: c.timeDigitH,
      digitW: c.timeDigitW,
      digitH: c.timeDigitH,
      digits: 2,
      valueSrc: AOD_SRC.HOUR,
      bitmapList: digitList(true),
    });
    ws.push({
      kind: 30,
      name: 'aod_colon',
      img: 'aod_colon',
      x: x0 + c.timeDigitW * 2,
      y: c.timeY,
      w: c.colonW,
      h: c.timeDigitH,
    });
    ws.push({
      kind: 32,
      name: 'aod_min',
      x: x0 + c.timeDigitW * 2 + c.colonW,
      y: c.timeY,
      w: c.timeDigitW * 2,
      h: c.timeDigitH,
      digitW: c.timeDigitW,
      digitH: c.timeDigitH,
      digits: 2,
      valueSrc: AOD_SRC.MINUTE,
      bitmapList: digitList(true),
    });
  }
  if (d) {
    const dw = c.dateDigitW * 2 + c.colonW + c.dateDigitW * 2;
    const dx = Math.floor((SCREEN_W - dw) / 2);
    ws.push({
      kind: 32,
      name: 'aod_month',
      x: dx,
      y: c.dateY,
      w: c.dateDigitW * 2,
      h: c.dateDigitH,
      digitW: c.dateDigitW,
      digitH: c.dateDigitH,
      digits: 2,
      valueSrc: AOD_SRC.MONTH,
      bitmapList: digitList(false),
    });
    ws.push({
      kind: 30,
      name: 'aod_dcolon',
      img: 'aod_dcolon',
      x: dx + c.dateDigitW * 2,
      y: c.dateY,
      w: c.colonW,
      h: c.dateDigitH,
    });
    ws.push({
      kind: 32,
      name: 'aod_day',
      x: dx + c.dateDigitW * 2 + c.colonW,
      y: c.dateY,
      w: c.dateDigitW * 2,
      h: c.dateDigitH,
      digitW: c.dateDigitW,
      digitH: c.dateDigitH,
      digits: 2,
      valueSrc: AOD_SRC.DAY,
      bitmapList: digitList(false),
    });
  }
  return ws;
}

/** 控件表引用到的素材：名字 → 尺寸 */
export function neededImages(ws: AodWidget[]): Map<string, { w: number; h: number }> {
  const m = new Map<string, { w: number; h: number }>();
  for (const w of ws) {
    if (w.kind === 30) {
      if (w.img) m.set(w.img, { w: w.w, h: w.h });
    } else {
      for (const f of w.bitmapList ?? []) m.set(f, { w: w.digitW ?? 0, h: w.digitH ?? 0 });
    }
  }
  return m;
}

/** 纯 BGRA：整块不透明 */
function solidBgra(w: number, h: number, r: number, g: number, b: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let o = 0; o < out.length; o += 4) {
    out[o] = b;
    out[o + 1] = g;
    out[o + 2] = r;
    out[o + 3] = 255;
  }
  return out;
}

/** 灰度遮罩 → 直通 alpha 的 BGRA */
export function maskToBgra(mask: Uint8Array, r: number, g: number, b: number): Uint8Array {
  const out = new Uint8Array(mask.length * 4);
  for (let i = 0; i < mask.length; i += 1) {
    out[i * 4] = b;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = r;
    out[i * 4 + 3] = mask[i];
  }
  return out;
}

/** 用 OffscreenCanvas 把单个字符画成灰度遮罩（字色不影响遮罩） */
function canvasMask(ch: string, w: number, h: number): Uint8Array {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new Error('当前环境没有 OffscreenCanvas，无法绘制 AOD 数字');
  }
  const cv = new OffscreenCanvas(w, h);
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('无法获取 OffscreenCanvas 2D 上下文');
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const size = Math.round(h * 0.92);
  ctx.font = `600 ${size}px "Helvetica Neue", Arial, "PingFang SC", sans-serif`;
  ctx.fillText(ch, w / 2, h / 2 + Math.round(h * 0.02));
  const img = ctx.getImageData(0, 0, w, h).data;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i += 1) mask[i] = img[i * 4 + 3];
  return mask;
}

/** 往遮罩里盖一个抗锯齿圆点 */
function blob(mask: Uint8Array, w: number, h: number, cx: number, cy: number, r: number): Uint8Array {
  for (let y = cy - r; y <= cy + r; y += 1) {
    for (let x = cx - r; x <= cx + r; x += 1) {
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const d = Math.hypot(x - cx, y - cy);
      const a = Math.max(0, Math.min(1, r + 0.5 - d));
      if (a <= 0) continue;
      const o = y * w + x;
      mask[o] = Math.max(mask[o], Math.round(a * 255));
    }
  }
  return mask;
}

/** 冒号：用两个圆点画 */
function colonMask(w: number, h: number): Uint8Array {
  const mask = new Uint8Array(w * h);
  const r = Math.max(1, Math.round(w * 0.28));
  const cx = Math.floor(w / 2);
  for (const cy of [Math.round(h * 0.34), Math.round(h * 0.68)]) {
    blob(mask, w, h, cx, cy, r);
  }
  return mask;
}

/** 日期分隔句点：一个点，落在数字基线上 */
function dotMask(w: number, h: number): Uint8Array {
  const mask = new Uint8Array(w * h);
  const r = Math.max(1, Math.round(w * 0.28));
  return blob(mask, w, h, Math.floor(w / 2), Math.round(h * 0.83), r);
}

/** 生成 AOD 需要的全部素材。opts.renderMask 可在无 Canvas 环境（如 Node 测试）注入。 */
export function makeAodImages(
  ws: AodWidget[],
  opts: { color?: string; renderMask?: MaskRenderer } = {},
): Map<string, AodImage> {
  const [r, g, b] = parseColor(opts.color || '#FFFFFF');
  const renderMask = opts.renderMask || canvasMask;
  const need = neededImages(ws);
  const out = new Map<string, AodImage>();
  const cache = new Map<string, AodImage>();

  for (const [name, size] of need) {
    const key = `${name}@${size.w}x${size.h}`;
    const cached = cache.get(key);
    if (cached) {
      out.set(name, cached);
      continue;
    }
    let img: AodImage;
    if (name === 'aod_bg') {
      img = { w: size.w, h: size.h, bgra: solidBgra(size.w, size.h, 0, 0, 0) };
    } else if (name === 'aod_dcolon') {
      img = { w: size.w, h: size.h, bgra: maskToBgra(dotMask(size.w, size.h), r, g, b) };
    } else if (name === 'aod_colon') {
      img = { w: size.w, h: size.h, bgra: maskToBgra(colonMask(size.w, size.h), r, g, b) };
    } else {
      const digit = Number(name.slice(-2));
      img = {
        w: size.w,
        h: size.h,
        bgra: maskToBgra(renderMask(String(digit), size.w, size.h), r, g, b),
      };
    }
    cache.set(key, img);
    out.set(name, img);
  }
  return out;
}

function hex2bin(hex: string): [number, number] {
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16)];
}

/**
 * 由控件列表推导描述记录。顺序固定：
 * 锚(0x0000)×控件数 → 位图(0x0200) → 位图数组(0x0300) → 小件(0x0700)
 *  - 记录 idx：锚是控件序号，其余是类内序号，各自独立计数。
 *  - 锚 payload 首字段也是类内序号（按 refTag 0x0200 / 0x0700 分别计数）。
 */
export function buildAodRecs(ws: AodWidget[], images: Map<string, AodImage>): AodRecord[] {
  const recs: AodRecord[] = [];

  let seq200 = 0;
  let seq700 = 0;
  ws.forEach((w, i) => {
    const refTag = w.kind === 30 ? AOD_TAG.BITMAP : AOD_TAG.SMALL;
    const anchorX = w.kind === 30 ? w.x : w.x + (w.digitW ?? 0);
    const seq = w.kind === 30 ? seq200++ : seq700++;
    const p = new Uint8Array(16);
    const dv = new DataView(p.buffer);
    dv.setUint16(0, seq, true);
    dv.setUint16(2, refTag, true);
    dv.setUint16(4, anchorX, true);
    dv.setUint16(6, w.y, true);
    recs.push({ idx: i, tag: AOD_TAG.ANCHOR, payload: p });
  });

  let k = 0;
  for (const w of ws) {
    if (w.kind !== 30) continue;
    const im = images.get(w.img ?? '');
    if (!im) throw new Error(`缺素材：${w.img}`);
    const p = new Uint8Array(12 + im.bgra.length);
    const dv = new DataView(p.buffer);
    dv.setUint16(4, im.w, true);
    dv.setUint16(6, im.h, true);
    dv.setUint32(8, im.bgra.length, true);
    p.set(im.bgra, 12);
    recs.push({ idx: k++, tag: AOD_TAG.BITMAP, payload: p });
  }

  let ak = 0;
  const arrOf = new Map<string, number>();
  for (const w of ws) {
    if (w.kind !== 32) continue;
    const list = w.bitmapList ?? [];
    const key = list.join('|');
    if (arrOf.has(key)) continue;
    const n = list.length;
    const digitW = w.digitW ?? 0;
    const digitH = w.digitH ?? 0;
    const data = new Uint8Array(digitW * digitH * 4 * n);
    let off = 0;
    for (const f of list) {
      const im = images.get(f);
      if (!im) throw new Error(`缺素材：${f}`);
      data.set(im.bgra, off);
      off += im.bgra.length;
    }
    const p = new Uint8Array(12 + data.length);
    const dv = new DataView(p.buffer);
    p[1] = n;
    dv.setUint16(4, digitW, true);
    dv.setUint16(6, digitH, true);
    dv.setUint32(8, digitW * digitH * 4 * n, true);
    p.set(data, 12);
    arrOf.set(key, ak);
    recs.push({ idx: ak++, tag: AOD_TAG.ARRAY, payload: p });
  }

  let sk = 0;
  for (const w of ws) {
    if (w.kind !== 32) continue;
    const ai = arrOf.get((w.bitmapList ?? []).join('|'));
    if (ai === undefined) throw new Error(`未找到位图数组：${w.name}`);
    const p = new Uint8Array(20);
    const dv = new DataView(p.buffer);
    const [hi, lo] = hex2bin(w.valueSrc ?? '0000');
    p[0] = hi;
    p[1] = lo;
    p[2] = w.digits ?? 2;
    p[3] = 0x16;
    dv.setUint16(8, ai, true);
    dv.setUint16(10, AOD_TAG.ARRAY, true);
    recs.push({ idx: sk++, tag: AOD_TAG.SMALL, payload: p });
  }

  return recs;
}

/** 体积（与实测模型一致：AOD 空屏 +88 B；Shape30 w*h*4+60；数组按图数算） */
export function estimateAodBytes(cfg: AodPlanConfig): number {
  const enabled = cfg.enabled ?? true;
  const bgMode = cfg.bgMode ?? 'none';
  const timeMode = cfg.timeMode ?? 'time';
  if (!enabled || timeMode === 'none') return 0;
  let n = 88;
  if (bgMode === 'black' || bgMode === 'custom') n += SCREEN_W * SCREEN_H * 4 + 60;
  if (timeMode === 'time' || timeMode === 'both') {
    n += DIGIT_IMAGE_COUNT * TIME_DIGIT_W * TIME_DIGIT_H * 4;
    n += COLON_W * TIME_DIGIT_H * 4 + 60;
  }
  if (timeMode === 'both' || timeMode === 'date') {
    n += DIGIT_IMAGE_COUNT * DATE_DIGIT_W * DATE_DIGIT_H * 4;
    n += COLON_W * DATE_DIGIT_H * 4 + 60;
  }
  return n;
}

/** 描述记录条数：锚×控件数 + 位图 + 去重数组 + 小件 */
export function aodRecCount(ws: AodWidget[]): number {
  const bitmaps = ws.filter((w) => w.kind === 30).length;
  const smalls = ws.filter((w) => w.kind === 32).length;
  const arrays = new Set(ws.filter((w) => w.kind === 32).map((w) => (w.bitmapList ?? []).join('|'))).size;
  return ws.length + bitmaps + arrays + smalls;
}

/** '#RRGGBB' / '#RGB' → [r,g,b]，非法则白色 */
export function parseColor(s: string): [number, number, number] {
  let t = (s || '').trim();
  if (t.startsWith('#')) t = t.slice(1);
  if (t.length === 3) {
    t = t
      .split('')
      .map((ch) => ch + ch)
      .join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(t)) return [255, 255, 255];
  return [
    parseInt(t.slice(0, 2), 16),
    parseInt(t.slice(2, 4), 16),
    parseInt(t.slice(4, 6), 16),
  ];
}
