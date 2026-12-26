/**
 * 纯 TypeScript Baseline JPEG 编码器（4:4:4）：
 * - Y / Cb / Cr 三分量采样因子均为 0x11，避免浏览器 canvas.toBlob 固定 4:2:0 导致渐变糊色
 * - 标准 Annex K 量化表与 Huffman 码表，质量 60–90
 * - 仅依赖标准 8×8 FDCT 与位流写入，零第三方依赖，可直接运行在 Web Worker
 */

export interface JpegEncodeResult {
  bytes: Uint8Array;
}

const ZIGZAG = new Uint8Array([
  0, 1, 8, 16, 9, 2, 3, 10,
  17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34,
  27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36,
  29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46,
  53, 60, 61, 54, 47, 55, 62, 63,
]);

const STD_LUMINANCE_QUANT = new Uint8Array([
  16, 11, 10, 16, 24, 40, 51, 61,
  12, 12, 14, 19, 26, 58, 60, 55,
  14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77,
  24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101,
  72, 92, 95, 98, 112, 100, 103, 99,
]);

const STD_CHROMINANCE_QUANT = new Uint8Array([
  17, 18, 24, 47, 99, 99, 99, 99,
  18, 21, 26, 66, 99, 99, 99, 99,
  24, 26, 56, 99, 99, 99, 99, 99,
  47, 66, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
]);

const DC_LUMINANCE_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_LUMINANCE_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

const DC_CHROMINANCE_BITS = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
const DC_CHROMINANCE_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

const AC_LUMINANCE_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
const AC_LUMINANCE_VALUES = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07,
  0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
  0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
  0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
  0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
  0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
  0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
  0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
  0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
  0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];

const AC_CHROMINANCE_BITS = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
const AC_CHROMINANCE_VALUES = [
  0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71,
  0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0,
  0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
  0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48,
  0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68,
  0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
  0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5,
  0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3,
  0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
  0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];

interface HuffmanTable {
  codes: Uint16Array;
  sizes: Uint8Array;
}

function buildHuffmanTable(bits: number[], values: number[]): HuffmanTable {
  const codes = new Uint16Array(256);
  const sizes = new Uint8Array(256);
  let code = 0;
  let k = 0;
  for (let length = 1; length <= 16; length += 1) {
    const count = bits[length - 1] ?? 0;
    for (let i = 0; i < count; i += 1) {
      const symbol = values[k];
      k += 1;
      codes[symbol] = code;
      sizes[symbol] = length;
      code += 1;
    }
    code <<= 1;
  }
  return { codes, sizes };
}

const DC_LUMINANCE_TABLE = buildHuffmanTable(DC_LUMINANCE_BITS, DC_LUMINANCE_VALUES);
const DC_CHROMINANCE_TABLE = buildHuffmanTable(DC_CHROMINANCE_BITS, DC_CHROMINANCE_VALUES);
const AC_LUMINANCE_TABLE = buildHuffmanTable(AC_LUMINANCE_BITS, AC_LUMINANCE_VALUES);
const AC_CHROMINANCE_TABLE = buildHuffmanTable(AC_CHROMINANCE_BITS, AC_CHROMINANCE_VALUES);

const COS_TABLE = (() => {
  const table = new Float64Array(64);
  for (let u = 0; u < 8; u += 1) {
    const scale = u === 0 ? 1 / Math.SQRT2 : 1;
    for (let x = 0; x < 8; x += 1) {
      table[u * 8 + x] = 0.5 * scale * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
    }
  }
  return table;
})();

class BitWriter {
  readonly bytes: number[] = [];
  private bitBuffer = 0;
  private bitCount = 0;

  writeBits(code: number, length: number): void {
    if (length <= 0) return;
    const mask = length === 16 ? 0xffff : (1 << length) - 1;
    this.bitBuffer = (this.bitBuffer << length) | (code & mask);
    this.bitCount += length;
    while (this.bitCount >= 8) {
      this.bitCount -= 8;
      const byte = (this.bitBuffer >>> this.bitCount) & 0xff;
      this.bytes.push(byte);
      if (byte === 0xff) this.bytes.push(0x00);
    }
    this.bitBuffer &= (1 << this.bitCount) - 1;
  }

  flush(): void {
    if (this.bitCount > 0) {
      const pad = 8 - this.bitCount;
      this.writeBits((1 << pad) - 1, pad);
    }
  }
}

function scaleQuantTable(base: Uint8Array, quality: number): Uint8Array {
  const q = Math.max(1, Math.min(100, Math.round(quality)));
  const scale = q < 50 ? 5000 / q : 200 - 2 * q;
  const table = new Uint8Array(64);
  for (let i = 0; i < 64; i += 1) {
    const value = Math.floor((base[i] * scale + 50) / 100);
    table[i] = Math.max(1, Math.min(255, value));
  }
  return table;
}

function magnitudeCategory(value: number): number {
  let v = Math.abs(value);
  let category = 0;
  while (v > 0) {
    v >>= 1;
    category += 1;
  }
  return category;
}

function fdct(block: Float32Array, temp: Float32Array, out: Float32Array): void {
  for (let y = 0; y < 8; y += 1) {
    const rowBase = y * 8;
    for (let u = 0; u < 8; u += 1) {
      let sum = 0;
      const cosBase = u * 8;
      for (let x = 0; x < 8; x += 1) {
        sum += block[rowBase + x] * COS_TABLE[cosBase + x];
      }
      temp[rowBase + u] = sum;
    }
  }
  for (let u = 0; u < 8; u += 1) {
    for (let v = 0; v < 8; v += 1) {
      let sum = 0;
      const cosBase = v * 8;
      for (let y = 0; y < 8; y += 1) {
        sum += temp[y * 8 + u] * COS_TABLE[cosBase + y];
      }
      out[v * 8 + u] = sum;
    }
  }
}

function encodeBlock(
  block: Float32Array,
  quant: Uint8Array,
  dcTable: HuffmanTable,
  acTable: HuffmanTable,
  dcPred: { value: number },
  writer: BitWriter,
  temp: Float32Array,
  dctOut: Float32Array,
  quantized: Int32Array,
): void {
  fdct(block, temp, dctOut);
  for (let i = 0; i < 64; i += 1) {
    quantized[i] = Math.round(dctOut[i] / quant[i]);
  }

  const dc = quantized[0];
  const diff = dc - dcPred.value;
  dcPred.value = dc;
  const dcCategory = magnitudeCategory(diff);
  writer.writeBits(dcTable.codes[dcCategory], dcTable.sizes[dcCategory]);
  if (dcCategory > 0) {
    const bits = diff >= 0 ? diff : diff + (1 << dcCategory) - 1;
    writer.writeBits(bits, dcCategory);
  }

  let zeroRun = 0;
  for (let k = 1; k < 64; k += 1) {
    const value = quantized[ZIGZAG[k]];
    if (value === 0) {
      zeroRun += 1;
      continue;
    }
    while (zeroRun > 15) {
      writer.writeBits(acTable.codes[0xf0], acTable.sizes[0xf0]);
      zeroRun -= 16;
    }
    const category = magnitudeCategory(value);
    const symbol = (zeroRun << 4) | category;
    writer.writeBits(acTable.codes[symbol], acTable.sizes[symbol]);
    const bits = value >= 0 ? value : value + (1 << category) - 1;
    writer.writeBits(bits, category);
    zeroRun = 0;
  }
  if (zeroRun > 0) {
    writer.writeBits(acTable.codes[0x00], acTable.sizes[0x00]);
  }
}

function pushMarker(target: number[], marker: number): void {
  target.push(0xff, marker);
}

function pushSegment(target: number[], marker: number, payload: number[] | Uint8Array): void {
  target.push(0xff, marker);
  const length = payload.length + 2;
  target.push((length >> 8) & 0xff, length & 0xff);
  for (let i = 0; i < payload.length; i += 1) {
    target.push(payload[i]);
  }
}

function pushDht(target: number[], tableClass: number, tableId: number, bits: number[], values: number[]): void {
  const payload: number[] = [(tableClass << 4) | tableId];
  for (let i = 0; i < 16; i += 1) payload.push(bits[i] ?? 0);
  for (const value of values) payload.push(value);
  pushSegment(target, 0xc4, payload);
}

function pushDqt(target: number[], tableId: number, quant: Uint8Array): void {
  const payload: number[] = [tableId];
  for (let k = 0; k < 64; k += 1) {
    payload.push(quant[ZIGZAG[k]]);
  }
  pushSegment(target, 0xdb, payload);
}

export function encodeJpeg444(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  quality = 82,
): JpegEncodeResult {
  const pixelCount = width * height;
  if (rgba.length < pixelCount * 4) {
    throw new Error('JPEG 编码失败：RGBA 数据长度不足');
  }

  const paddedWidth = Math.ceil(width / 8) * 8;
  const paddedHeight = Math.ceil(height / 8) * 8;
  const planeSize = paddedWidth * paddedHeight;
  const yPlane = new Uint8Array(planeSize);
  const cbPlane = new Uint8Array(planeSize);
  const crPlane = new Uint8Array(planeSize);

  for (let y = 0; y < paddedHeight; y += 1) {
    const sy = Math.min(y, height - 1);
    for (let x = 0; x < paddedWidth; x += 1) {
      const sx = Math.min(x, width - 1);
      const p = (sy * width + sx) * 4;
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];
      const index = y * paddedWidth + x;
      const yValue = 0.299 * r + 0.587 * g + 0.114 * b;
      const cbValue = -0.168736 * r - 0.331264 * g + 0.5 * b + 128;
      const crValue = 0.5 * r - 0.418688 * g - 0.081312 * b + 128;
      yPlane[index] = Math.max(0, Math.min(255, Math.round(yValue)));
      cbPlane[index] = Math.max(0, Math.min(255, Math.round(cbValue)));
      crPlane[index] = Math.max(0, Math.min(255, Math.round(crValue)));
    }
  }

  const luminanceQuant = scaleQuantTable(STD_LUMINANCE_QUANT, quality);
  const chrominanceQuant = scaleQuantTable(STD_CHROMINANCE_QUANT, quality);

  const writer = new BitWriter();
  const yDcPred = { value: 0 };
  const cbDcPred = { value: 0 };
  const crDcPred = { value: 0 };
  const block = new Float32Array(64);
  const temp = new Float32Array(64);
  const dctOut = new Float32Array(64);
  const quantized = new Int32Array(64);

  for (let blockY = 0; blockY < paddedHeight; blockY += 8) {
    for (let blockX = 0; blockX < paddedWidth; blockX += 8) {
      for (let dy = 0; dy < 8; dy += 1) {
        const rowBase = (blockY + dy) * paddedWidth + blockX;
        for (let dx = 0; dx < 8; dx += 1) {
          block[dy * 8 + dx] = yPlane[rowBase + dx] - 128;
        }
      }
      encodeBlock(
        block,
        luminanceQuant,
        DC_LUMINANCE_TABLE,
        AC_LUMINANCE_TABLE,
        yDcPred,
        writer,
        temp,
        dctOut,
        quantized,
      );

      for (let dy = 0; dy < 8; dy += 1) {
        const rowBase = (blockY + dy) * paddedWidth + blockX;
        for (let dx = 0; dx < 8; dx += 1) {
          block[dy * 8 + dx] = cbPlane[rowBase + dx] - 128;
        }
      }
      encodeBlock(
        block,
        chrominanceQuant,
        DC_CHROMINANCE_TABLE,
        AC_CHROMINANCE_TABLE,
        cbDcPred,
        writer,
        temp,
        dctOut,
        quantized,
      );

      for (let dy = 0; dy < 8; dy += 1) {
        const rowBase = (blockY + dy) * paddedWidth + blockX;
        for (let dx = 0; dx < 8; dx += 1) {
          block[dy * 8 + dx] = crPlane[rowBase + dx] - 128;
        }
      }
      encodeBlock(
        block,
        chrominanceQuant,
        DC_CHROMINANCE_TABLE,
        AC_CHROMINANCE_TABLE,
        crDcPred,
        writer,
        temp,
        dctOut,
        quantized,
      );
    }
  }
  writer.flush();

  const output: number[] = [];
  pushMarker(output, 0xd8); // SOI

  // APP0 JFIF
  pushSegment(output, 0xe0, [
    0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  ]);

  pushDqt(output, 0, luminanceQuant);
  pushDqt(output, 1, chrominanceQuant);

  // SOF0: 8-bit baseline, 3 components, sampling factors all 0x11 (4:4:4)
  pushSegment(output, 0xc0, [
    8,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    3,
    1,
    0x11,
    0,
    2,
    0x11,
    1,
    3,
    0x11,
    1,
  ]);

  pushDht(output, 0, 0, DC_LUMINANCE_BITS, DC_LUMINANCE_VALUES);
  pushDht(output, 1, 0, AC_LUMINANCE_BITS, AC_LUMINANCE_VALUES);
  pushDht(output, 0, 1, DC_CHROMINANCE_BITS, DC_CHROMINANCE_VALUES);
  pushDht(output, 1, 1, AC_CHROMINANCE_BITS, AC_CHROMINANCE_VALUES);

  // SOS
  pushSegment(output, 0xda, [3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0]);

  for (let i = 0; i < writer.bytes.length; i += 1) {
    output.push(writer.bytes[i]);
  }
  pushMarker(output, 0xd9); // EOI

  return { bytes: new Uint8Array(output) };
}
