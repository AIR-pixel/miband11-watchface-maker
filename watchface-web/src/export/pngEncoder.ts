/**
 * 纯前端调色板 PNG 编码器：
 * - 5 bit 颜色直方图 + 中位切分量化（256 / 128 / 64 色）
 * - 自适应 PNG 行滤波（None / Sub / Up / Paeth）
 * - 浏览器原生 CompressionStream('deflate') 生成 zlib 流并组装 IHDR / PLTE / IDAT / IEND
 */

export interface PngEncodeResult {
  bytes: Uint8Array;
  paletteSize: number;
}

interface ColorBin {
  key: number;
  r: number;
  g: number;
  b: number;
  count: number;
}

interface ColorBox {
  items: ColorBin[];
  count: number;
  minR: number;
  maxR: number;
  minG: number;
  maxG: number;
  minB: number;
  maxB: number;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let crc = 0xffffffff;
  for (let i = start; i < end; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function writeU32BE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const typeBytes = new TextEncoder().encode(type);
  writeU32BE(chunk, 0, data.length);
  chunk.set(typeBytes, 4);
  chunk.set(data, 8);
  const crc = crc32(chunk, 4, 8 + data.length);
  writeU32BE(chunk, 8 + data.length, crc);
  return chunk;
}

async function deflateZlib(data: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream('deflate');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const writeTask = (async () => {
    await writer.write(data as unknown as Uint8Array<ArrayBuffer>);
    await writer.close();
  })();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  await writeTask;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function toRgbSource(
  rgba: Uint8Array | Uint8ClampedArray,
  pixelCount: number,
): Uint8Array {
  const rgb = new Uint8Array(pixelCount * 3);
  for (let i = 0; i < pixelCount; i += 1) {
    const p = i * 4;
    const a = rgba[p + 3];
    if (a === 255) {
      rgb[i * 3] = rgba[p];
      rgb[i * 3 + 1] = rgba[p + 1];
      rgb[i * 3 + 2] = rgba[p + 2];
    } else {
      // 半透明像素合成到黑底，避免调色板 PNG 出现透明脏边。
      rgb[i * 3] = Math.round((rgba[p] * a) / 255);
      rgb[i * 3 + 1] = Math.round((rgba[p + 1] * a) / 255);
      rgb[i * 3 + 2] = Math.round((rgba[p + 2] * a) / 255);
    }
  }
  return rgb;
}

function buildHistogram(rgb: Uint8Array, pixelCount: number): ColorBin[] {
  const bins = new Map<number, ColorBin>();
  for (let i = 0; i < pixelCount; i += 1) {
    const r = rgb[i * 3];
    const g = rgb[i * 3 + 1];
    const b = rgb[i * 3 + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const existing = bins.get(key);
    if (existing) {
      existing.r += r;
      existing.g += g;
      existing.b += b;
      existing.count += 1;
    } else {
      bins.set(key, { key, r, g, b, count: 1 });
    }
  }
  const list: ColorBin[] = [];
  for (const bin of bins.values()) {
    list.push({
      key: bin.key,
      r: Math.round(bin.r / bin.count),
      g: Math.round(bin.g / bin.count),
      b: Math.round(bin.b / bin.count),
      count: bin.count,
    });
  }
  return list;
}

function makeBox(items: ColorBin[]): ColorBox {
  let minR = 255;
  let maxR = 0;
  let minG = 255;
  let maxG = 0;
  let minB = 255;
  let maxB = 0;
  let count = 0;
  for (const item of items) {
    if (item.r < minR) minR = item.r;
    if (item.r > maxR) maxR = item.r;
    if (item.g < minG) minG = item.g;
    if (item.g > maxG) maxG = item.g;
    if (item.b < minB) minB = item.b;
    if (item.b > maxB) maxB = item.b;
    count += item.count;
  }
  return { items, count, minR, maxR, minG, maxG, minB, maxB };
}

function boxRange(box: ColorBox): { channel: 'r' | 'g' | 'b'; range: number } {
  const r = box.maxR - box.minR;
  const g = box.maxG - box.minG;
  const b = box.maxB - box.minB;
  if (r >= g && r >= b) return { channel: 'r', range: r };
  if (g >= b) return { channel: 'g', range: g };
  return { channel: 'b', range: b };
}

function splitBox(box: ColorBox): [ColorBox, ColorBox] | null {
  if (box.items.length < 2) return null;
  const { channel } = boxRange(box);
  const sorted = [...box.items].sort((a, b) => a[channel] - b[channel]);
  let total = 0;
  for (const item of sorted) total += item.count;
  const half = total / 2;
  let acc = 0;
  let splitAt = 1;
  for (let i = 0; i < sorted.length - 1; i += 1) {
    acc += sorted[i].count;
    splitAt = i + 1;
    if (acc >= half) break;
  }
  const left = sorted.slice(0, splitAt);
  const right = sorted.slice(splitAt);
  if (!left.length || !right.length) return null;
  return [makeBox(left), makeBox(right)];
}

function medianCutPalette(colors: ColorBin[], maxColors: number): Array<[number, number, number]> {
  if (colors.length <= maxColors) {
    return colors.map((c) => [c.r, c.g, c.b]);
  }
  const boxes: ColorBox[] = [makeBox(colors)];
  while (boxes.length < maxColors) {
    let bestIndex = -1;
    let bestScore = -1;
    for (let i = 0; i < boxes.length; i += 1) {
      const box = boxes[i];
      if (box.items.length < 2) continue;
      const { range } = boxRange(box);
      const score = range * Math.sqrt(box.count);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }
    if (bestIndex < 0) break;
    const box = boxes[bestIndex];
    const pair = splitBox(box);
    if (!pair) break;
    boxes.splice(bestIndex, 1, pair[0], pair[1]);
  }
  return boxes.map((box) => {
    let r = 0;
    let g = 0;
    let b = 0;
    let count = 0;
    for (const item of box.items) {
      r += item.r * item.count;
      g += item.g * item.count;
      b += item.b * item.count;
      count += item.count;
    }
    const safe = Math.max(1, count);
    return [
      Math.max(0, Math.min(255, Math.round(r / safe))),
      Math.max(0, Math.min(255, Math.round(g / safe))),
      Math.max(0, Math.min(255, Math.round(b / safe))),
    ];
  });
}

function nearestPaletteIndex(
  r: number,
  g: number,
  b: number,
  palette: Array<[number, number, number]>,
): number {
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < palette.length; i += 1) {
    const dr = r - palette[i][0];
    const dg = g - palette[i][1];
    const db = b - palette[i][2];
    const distance = dr * dr + dg * dg + db * db;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i;
    }
  }
  return best;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function filterScanlines(
  indices: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const stride = width;
  const out = new Uint8Array(height * (width + 1));
  const candidate = new Uint8Array(width);
  const best = new Uint8Array(width);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    const prevStart = (y - 1) * stride;
    let bestFilter = 0;
    let bestCost = Number.POSITIVE_INFINITY;

    const tryFilter = (filter: number, cost: number) => {
      if (cost < bestCost) {
        bestCost = cost;
        bestFilter = filter;
        best.set(candidate);
      }
    };

    // None
    let cost = 0;
    for (let x = 0; x < width; x += 1) {
      const v = indices[rowStart + x];
      candidate[x] = v;
      cost += v < 128 ? v : 256 - v;
    }
    tryFilter(0, cost);

    // Sub
    cost = 0;
    for (let x = 0; x < width; x += 1) {
      const left = x > 0 ? indices[rowStart + x - 1] : 0;
      const v = (indices[rowStart + x] - left) & 0xff;
      candidate[x] = v;
      cost += v < 128 ? v : 256 - v;
    }
    tryFilter(1, cost);

    // Up
    cost = 0;
    for (let x = 0; x < width; x += 1) {
      const up = y > 0 ? indices[prevStart + x] : 0;
      const v = (indices[rowStart + x] - up) & 0xff;
      candidate[x] = v;
      cost += v < 128 ? v : 256 - v;
    }
    tryFilter(2, cost);

    // Paeth
    cost = 0;
    for (let x = 0; x < width; x += 1) {
      const left = x > 0 ? indices[rowStart + x - 1] : 0;
      const up = y > 0 ? indices[prevStart + x] : 0;
      const upLeft = y > 0 && x > 0 ? indices[prevStart + x - 1] : 0;
      const v = (indices[rowStart + x] - paethPredictor(left, up, upLeft)) & 0xff;
      candidate[x] = v;
      cost += v < 128 ? v : 256 - v;
    }
    tryFilter(4, cost);

    const outStart = y * (width + 1);
    out[outStart] = bestFilter;
    out.set(best, outStart + 1);
  }
  return out;
}

export async function encodePalettePng(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  maxColors: number,
): Promise<PngEncodeResult> {
  const limit = Math.max(2, Math.min(256, Math.round(maxColors)));
  const pixelCount = width * height;
  if (rgba.length < pixelCount * 4) {
    throw new Error('PNG 编码失败：RGBA 数据长度不足');
  }

  const rgb = toRgbSource(rgba, pixelCount);
  const bins = buildHistogram(rgb, pixelCount);
  const palette = medianCutPalette(bins, limit);

  const keyToIndex = new Map<number, number>();
  for (const bin of bins) {
    keyToIndex.set(bin.key, nearestPaletteIndex(bin.r, bin.g, bin.b, palette));
  }

  const indices = new Uint8Array(pixelCount);
  for (let i = 0; i < pixelCount; i += 1) {
    const r = rgb[i * 3];
    const g = rgb[i * 3 + 1];
    const b = rgb[i * 3 + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    indices[i] = keyToIndex.get(key) ?? 0;
  }

  const filtered = filterScanlines(indices, width, height);
  const compressed = await deflateZlib(filtered);

  const ihdr = new Uint8Array(13);
  writeU32BE(ihdr, 0, width);
  writeU32BE(ihdr, 4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 3; // indexed color
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const plte = new Uint8Array(palette.length * 3);
  for (let i = 0; i < palette.length; i += 1) {
    plte[i * 3] = palette[i][0];
    plte[i * 3 + 1] = palette[i][1];
    plte[i * 3 + 2] = palette[i][2];
  }

  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks = [
    makeChunk('IHDR', ihdr),
    makeChunk('PLTE', plte),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', new Uint8Array(0)),
  ];
  const totalLength = signature.length + chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(totalLength);
  out.set(signature, 0);
  let offset = signature.length;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return { bytes: out, paletteSize: palette.length };
}
