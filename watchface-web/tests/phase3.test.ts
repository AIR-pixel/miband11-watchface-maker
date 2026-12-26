import test from 'node:test';
import assert from 'node:assert/strict';
import { BUDGET_BYTES, SCREEN_HEIGHT, SCREEN_WIDTH } from '../src/domain/constants.ts';
import {
  buildTiers,
  estimateBreakdown,
  framesForWallpaper,
  optimizeBudget,
  type ExportTier,
  type OptimizerWallpaper,
} from '../src/export/budgetOptimizer.ts';
import {
  FACE_INDEX_ENTRY_SIZE,
  FACE_INDEX_START,
  FACE_PREVIEW_BYTES,
  FACE_TAIL_HEADER_SIZE,
  inspectFace,
  packFace,
} from '../src/export/facePackager.ts';
import { encodeJpeg444 } from '../src/export/jpegEncoder.ts';
import { generateMainLua, luaDatePattern } from '../src/export/luaGenerator.ts';
import { encodePalettePng } from '../src/export/pngEncoder.ts';

const W = SCREEN_WIDTH;
const H = SCREEN_HEIGHT;
const FRAME_BYTES = W * H * 4;

function readU16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function align4(value: number): number {
  return (value + 3) & ~3;
}

function makeFrame(seed = 1): Uint8Array {
  const frame = new Uint8Array(FRAME_BYTES);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const p = (y * W + x) * 4;
      frame[p] = (x + seed) & 0xff;
      frame[p + 1] = (y * 3 + seed) & 0xff;
      frame[p + 2] = (x + y + seed) & 0xff;
      frame[p + 3] = 255;
    }
  }
  return frame;
}

function makePatternRgba(
  width: number,
  height: number,
  fn: (x: number, y: number) => [number, number, number],
): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = fn(x, y);
      const p = (y * width + x) * 4;
      rgba[p] = r;
      rgba[p + 1] = g;
      rgba[p + 2] = b;
      rgba[p + 3] = 255;
    }
  }
  return rgba;
}

function parsePngChunks(bytes: Uint8Array): Array<{ type: string; data: Uint8Array }> {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < signature.length; i += 1) {
    assert.equal(bytes[i], signature[i], 'PNG 签名不匹配');
  }
  const chunks: Array<{ type: string; data: Uint8Array }> = [];
  let offset = 8;
  while (offset < bytes.length) {
    const length = readU32BE(bytes, offset);
    const type = String.fromCharCode(...bytes.slice(offset + 4, offset + 8));
    const data = bytes.slice(offset + 8, offset + 8 + length);
    chunks.push({ type, data });
    offset += 12 + length;
  }
  return chunks;
}

async function inflateZlib(data: Uint8Array): Promise<Uint8Array> {
  const stream = new DecompressionStream('deflate');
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

test('.face 打包与自检解包：容器布局、排序、对齐、哨兵与尾部 BGRA 位图', () => {
  const firstFrame = makeFrame(7);
  firstFrame[0] = 10;
  firstFrame[1] = 20;
  firstFrame[2] = 30;
  firstFrame[3] = 255;

  const files = [
    { name: 'lua/w2_01.png', data: new Uint8Array(123).fill(0x33) },
    { name: 'lua/main.lua', data: new TextEncoder().encode('print("hi")') },
    { name: 'lua/face_01.png', data: new Uint8Array(100).fill(0x11) },
  ];
  const packed = packFace({
    files,
    title: '测试表盘',
    faceId: 'bandcraft',
    firstFrameRgba: firstFrame,
    firstWallFrameCount: 1,
    wallpaperCount: 2,
  });
  const bytes = packed.bytes;
  const count = 3;
  const indexEnd = FACE_INDEX_START + count * FACE_INDEX_ENTRY_SIZE;
  const fileDataStart = indexEnd + FACE_INDEX_ENTRY_SIZE;

  // 文件头
  assert.deepEqual(Array.from(bytes.slice(0, 4)), [0x5a, 0xa5, 0x34, 0x12]);
  assert.equal(bytes[4], 0);
  assert.equal(bytes[5], 10);
  assert.equal(readU32LE(bytes, 16), 0x00000800);
  assert.equal(readU32LE(bytes, 28), 1);
  assert.equal(readU32LE(bytes, 32), packed.dataEnd);
  assert.equal(String.fromCharCode(...bytes.slice(40, 50)), 'bandcraft\0');

  // Title 区：非 ASCII 替换为 ?
  assert.equal(String.fromCharCode(...bytes.slice(104, 109)), '????\0');
  assert.ok(bytes.slice(64, 104).every((b) => b === 0));
  assert.ok(bytes.slice(120, 172).every((b) => b === 0));

  // 元数据 25 个 u32
  const expectedMeta = [
    packed.dataEnd,
    1,
    256,
    0,
    272,
    0,
    272,
    0,
    272,
    0,
    272,
    count,
    272,
    0,
    indexEnd,
    0,
    indexEnd,
    0,
    indexEnd,
    0,
    indexEnd,
    0,
    0,
    indexEnd,
    16,
  ];
  for (let i = 0; i < expectedMeta.length; i += 1) {
    assert.equal(readU32LE(bytes, 172 + i * 4), expectedMeta[i], `元数据第 ${i} 项不符`);
  }
  assert.equal(readU32LE(bytes, 216), count);

  // 文件名排序与索引表
  assert.deepEqual(
    packed.files.map((entry) => entry.name),
    ['lua/face_01.png', 'lua/main.lua', 'lua/w2_01.png'],
  );
  let cursor = fileDataStart;
  for (let i = 0; i < count; i += 1) {
    const base = FACE_INDEX_START + i * 16;
    const entry = packed.files[i];
    assert.equal(readU16LE(bytes, base), i);
    assert.equal(readU16LE(bytes, base + 2), 0x0500);
    assert.equal(readU32LE(bytes, base + 4), 0);
    assert.equal(readU32LE(bytes, base + 8), cursor);
    assert.equal(readU32LE(bytes, base + 12), entry.size);
    assert.equal(cursor % 4, 0);
    assert.equal(entry.size, 20 + entry.name.length + entry.dataLength);
    const dataLen = bytes[cursor] | (bytes[cursor + 1] << 8) | (bytes[cursor + 2] << 16);
    assert.equal(dataLen, entry.dataLength);
    assert.equal(bytes[cursor + 3], entry.name.length);
    assert.ok(bytes.slice(cursor + 4, cursor + 20).every((b) => b === 0));
    cursor = align4(cursor + entry.size);
  }
  assert.equal(cursor, packed.dataEnd);
  assert.equal(packed.dataEnd % 4, 0);

  // 哨兵条目
  const sentinelBase = FACE_INDEX_START + count * 16;
  assert.equal(readU16LE(bytes, sentinelBase), 1);
  assert.equal(readU16LE(bytes, sentinelBase + 2), 0x0500);
  assert.equal(readU32LE(bytes, sentinelBase + 4), 0);
  assert.equal(readU32LE(bytes, sentinelBase + 8), 0);
  assert.equal(readU32LE(bytes, sentinelBase + 12), 0);

  // 尾部预览位图
  assert.equal(readU32LE(bytes, packed.dataEnd), 0);
  assert.equal(readU16LE(bytes, packed.dataEnd + 4), 212);
  assert.equal(readU16LE(bytes, packed.dataEnd + 6), 520);
  assert.equal(readU32LE(bytes, packed.dataEnd + 8), 440960);
  const tailPixel = packed.dataEnd + FACE_TAIL_HEADER_SIZE;
  assert.deepEqual(Array.from(bytes.slice(tailPixel, tailPixel + 4)), [30, 20, 10, 255]);
  assert.equal(bytes.length, packed.dataEnd + FACE_TAIL_HEADER_SIZE + FACE_PREVIEW_BYTES);

  // 自检解析
  const report = inspectFace(bytes);
  assert.equal(report.ok, true, report.errors.join('; '));
  assert.equal(report.checks.every((check) => check.ok), true);
  assert.equal(report.fileCount, count);
  assert.equal(report.dataEnd, packed.dataEnd);
  assert.equal(report.faceId, 'bandcraft');
  assert.equal(report.title, '????');
  assert.equal(report.tail.width, 212);
  assert.equal(report.tail.height, 520);
  assert.equal(report.tail.pixelBytes, 440960);
  assert.equal(report.files.length, 3);

  // 单壁纸哨兵为 lua/main.lua 的索引（仅包含该壁纸的帧与入口脚本）
  const singleFiles = files.filter((file) => !file.name.includes('w2_'));
  const single = packFace({
    files: singleFiles,
    title: 'Single',
    faceId: 'single',
    firstFrameRgba: firstFrame,
    wallpaperCount: 1,
  });
  assert.equal(single.sentinelIndex, singleFiles.length - 1);
  const singleReport = inspectFace(single.bytes);
  assert.equal(singleReport.ok, true, singleReport.errors.join('; '));

  // 破坏 Magic / data_end 必须被自检捕获
  const badMagic = bytes.slice();
  badMagic[0] = 0x00;
  const magicReport = inspectFace(badMagic);
  assert.equal(magicReport.ok, false);
  assert.equal(magicReport.checks.find((check) => check.id === 'magic')?.ok, false);

  const badDataEnd = bytes.slice();
  badDataEnd[32] = (badDataEnd[32] + 4) & 0xff;
  const dataEndReport = inspectFace(badDataEnd);
  assert.equal(dataEndReport.ok, false);
  assert.ok(dataEndReport.errors.length > 0);
});

test('PNG 调色板编码：IHDR / PLTE / IDAT / IEND 与 256/128/64 色量化', async () => {
  const quadrants = makePatternRgba(W, H, (x, y) => {
    const left = x < W / 2;
    const top = y < H / 2;
    if (left && top) return [255, 0, 0];
    if (!left && top) return [0, 255, 0];
    if (left && !top) return [0, 0, 255];
    return [255, 255, 255];
  });
  const flatResult = await encodePalettePng(quadrants, W, H, 128);
  const chunks = parsePngChunks(flatResult.bytes);
  assert.deepEqual(
    chunks.map((chunk) => chunk.type),
    ['IHDR', 'PLTE', 'IDAT', 'IEND'],
  );
  const ihdr = chunks[0].data;
  assert.equal(readU32BE(ihdr, 0), W);
  assert.equal(readU32BE(ihdr, 4), H);
  assert.equal(ihdr[8], 8);
  assert.equal(ihdr[9], 3);
  const plte = chunks[1].data;
  assert.equal(plte.length % 3, 0);
  assert.equal(flatResult.paletteSize, plte.length / 3);
  assert.ok(flatResult.paletteSize <= 128);
  assert.equal(flatResult.paletteSize, 4);

  const raw = await inflateZlib(chunks[2].data);
  assert.equal(raw.length, H * (W + 1));
  for (let y = 0; y < H; y += 1) {
    const rowStart = y * (W + 1);
    const filter = raw[rowStart];
    assert.ok([0, 1, 2, 3, 4].includes(filter), `非法 PNG 行滤波 ${filter}`);
    for (let x = 0; x < W; x += 1) {
      assert.ok(raw[rowStart + 1 + x] < flatResult.paletteSize);
    }
  }
  assert.ok(flatResult.bytes.length < FRAME_BYTES);

  const gradient = makePatternRgba(W, H, (x, y) => [
    Math.round((x / (W - 1)) * 255),
    Math.round((y / (H - 1)) * 255),
    (x * 3 + y * 5) & 0xff,
  ]);
  for (const maxColors of [256, 128, 64] as const) {
    const result = await encodePalettePng(gradient, W, H, maxColors);
    assert.ok(result.paletteSize <= maxColors, `调色板超出 ${maxColors}`);
    assert.ok(result.paletteSize > 1);
    const parsed = parsePngChunks(result.bytes);
    assert.equal(parsed[1].type, 'PLTE');
    assert.equal(parsed[1].data.length / 3, result.paletteSize);
  }
});

function findJpegMarker(bytes: Uint8Array, marker: number): { offset: number; payload: Uint8Array } | null {
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const current = bytes[offset + 1];
    if (current === 0xd9) return null;
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (current === marker) {
      return { offset, payload: bytes.slice(offset + 4, offset + 2 + length) };
    }
    if (current === 0xda) return null;
    offset += 2 + length;
  }
  return null;
}

test('4:4:4 JPEG 编码器：Baseline 结构、SOF0 采样因子 0x11 与质量 60–90', () => {
  const gradient = makePatternRgba(W, H, (x, y) => [
    Math.round((x / (W - 1)) * 255),
    Math.round((y / (H - 1)) * 255),
    Math.round((((x + y) % 256) / 255) * 255),
  ]);
  const result = encodeJpeg444(gradient, W, H, 82);
  const bytes = result.bytes;
  assert.equal(bytes[0], 0xff);
  assert.equal(bytes[1], 0xd8);
  assert.equal(bytes[bytes.length - 2], 0xff);
  assert.equal(bytes[bytes.length - 1], 0xd9);

  const sof0 = findJpegMarker(bytes, 0xc0);
  assert.ok(sof0, '缺少 SOF0');
  const payload = sof0.payload;
  assert.equal(payload[0], 8);
  assert.equal((payload[1] << 8) | payload[2], H);
  assert.equal((payload[3] << 8) | payload[4], W);
  assert.equal(payload[5], 3);
  assert.equal(payload[6], 1);
  assert.equal(payload[7], 0x11);
  assert.equal(payload[8], 0);
  assert.equal(payload[9], 2);
  assert.equal(payload[10], 0x11);
  assert.equal(payload[11], 1);
  assert.equal(payload[12], 3);
  assert.equal(payload[13], 0x11);
  assert.equal(payload[14], 1);

  assert.ok(findJpegMarker(bytes, 0xdb), '缺少 DQT');
  assert.ok(findJpegMarker(bytes, 0xc4), '缺少 DHT');
  assert.ok(findJpegMarker(bytes, 0xda), '缺少 SOS');

  const q60 = encodeJpeg444(gradient, W, H, 60).bytes;
  const q90 = encodeJpeg444(gradient, W, H, 90).bytes;
  assert.ok(q60.length < result.bytes.length);
  assert.ok(result.bytes.length < q90.length);

  const flat = makePatternRgba(W, H, () => [24, 32, 28]);
  const flatJpeg = encodeJpeg444(flat, W, H, 82).bytes;
  assert.ok(flatJpeg.length < 12 * 1024, `纯色 JPEG 过大：${flatJpeg.length}`);
});

test('一键适配 3.5 MB 预算：画质优先 / 流畅优先寻优与体积构成', () => {
  const tiers = buildTiers('jpeg', 128, 82);
  const byId = new Map<string, ExportTier>(tiers.map((tier) => [tier.id, tier]));
  assert.ok(byId.has('jpeg-90'));
  assert.ok(byId.has('jpeg-60'));

  const sampleMap: Record<string, number> = {
    'jpeg-90': 100_000,
    'jpeg-82': 70_000,
    'jpeg-75': 55_000,
    'jpeg-68': 45_000,
    'jpeg-60': 35_000,
  };
  const wallpaper: OptimizerWallpaper = {
    static: false,
    duration: 4,
    sampleBytesByTier: sampleMap,
  };
  const baseInput = {
    wallpapers: [wallpaper],
    tiers,
    fpsCandidates: [12, 10, 8, 6, 5, 4, 3, 2, 1],
    budgetBytes: BUDGET_BYTES,
    previewBytes: FACE_TAIL_HEADER_SIZE + FACE_PREVIEW_BYTES,
    luaBytes: 1500,
    containerOverheadBytes: 1200,
  };

  const quality = optimizeBudget({ ...baseInput, strategy: 'quality' });
  assert.equal(quality.fits, true);
  assert.equal(quality.tier.id, 'jpeg-90');
  assert.equal(quality.fps, 8);
  assert.equal(quality.frameCounts[0], 32);
  assert.ok(quality.totalBytes <= BUDGET_BYTES);
  assert.equal(
    quality.breakdown.previewBytes +
      quality.breakdown.framesBytes +
      quality.breakdown.luaBytes +
      quality.breakdown.containerBytes,
    quality.breakdown.totalBytes,
  );
  assert.equal(quality.breakdown.framesBytes, 32 * 100_000);

  const smooth = optimizeBudget({ ...baseInput, strategy: 'smooth' });
  assert.equal(smooth.fits, true);
  assert.equal(smooth.fps, 12);
  assert.equal(smooth.tier.id, 'jpeg-75');
  assert.equal(smooth.frameCounts[0], 48);
  assert.ok(smooth.totalBytes <= BUDGET_BYTES);

  // 静态图恒为 1 帧
  assert.equal(framesForWallpaper({ static: true, duration: 0 }, 12), 1);
  assert.equal(framesForWallpaper({ static: false, duration: 4 }, 6), 24);

  // 预算极端不足时返回最小体积组合并标记 fits=false
  const impossible = optimizeBudget({
    ...baseInput,
    budgetBytes: 100_000,
    strategy: 'quality',
  });
  assert.equal(impossible.fits, false);
  assert.equal(impossible.fps, 1);
  assert.equal(impossible.tier.id, 'jpeg-60');

  const estimate = estimateBreakdown(
    {
      wallpapers: [wallpaper],
      previewBytes: 440_972,
      luaBytes: 1500,
      containerOverheadBytes: 1200,
    },
    12,
    'jpeg-82',
  );
  assert.equal(estimate.frameCounts[0], 48);
  assert.equal(estimate.breakdown.framesBytes, 48 * 70_000);
  assert.equal(estimate.breakdown.totalBytes, 48 * 70_000 + 440_972 + 1500 + 1200);
});

test('Vela Lua 生成：onevent 多壁纸切换、ScreenStateChangedCB 与句点日期格式', () => {
  const script = generateMainLua({
    wallpapers: [
      { frameCount: 1, ext: 'png' },
      { frameCount: 24, ext: 'jpg' },
    ],
    fps: 8,
    faceId: 'bandcraft',
    style: {
      timeEnabled: true,
      timePosition: 'top',
      timeColor: '#FFFFFF',
      timeSize: 'md',
      showSeconds: false,
      dateEnabled: true,
      datePosition: 'top',
      dateColor: '#FFE8CF',
      dateFormat: 'dot',
    },
  });
  assert.equal(luaDatePattern('dot'), '%m.%d');
  assert.equal(luaDatePattern('slash'), '%m/%d');
  assert.match(script, /local EXT = "png"/);
  assert.match(script, /require\("lvgl"\)/);
  assert.match(script, /require\("dataman"\)/);
  assert.match(script, /root:Image\s*\{/);
  assert.match(script, /lvgl\.Label\(root, \{/);
  assert.match(script, /lvgl\.Timer\s*\{/);
  assert.match(script, /local SCRIPT_PATH = rawget\(_G, "SCRIPT_PATH"\) or ""/);
  assert.match(script, /root:add_flag\(lvgl\.FLAG\.CLICKABLE\)/);
  assert.match(script, /root:onevent\(lvgl\.EVENT\.SHORT_CLICKED/);
  assert.match(script, /function ScreenStateChangedCB\(pre, now, reason\)/);
  assert.match(script, /now == "ON"/);
  assert.match(script, /pageOnPause = function\(\)/);
  assert.match(script, /pageOnResume = function\(\)/);
  assert.match(script, /dataman\.subscribe\("timeMinuteLow", root,/);
  assert.match(script, /os\.date\(w\.date\.fmt, t\)/);
  assert.match(script, /fmt = "%m\.%d"/);
  assert.match(script, /prefix = "face", ext = "png", count = 1, period = 125/);
  assert.match(script, /prefix = "w2", ext = "jpg", count = 24, period = 125/);
  assert.match(script, /imgPath\(string\.format\("%s_%02d\." \.\. ext, w\.prefix, i\)\)/);
  assert.match(script, /showWall\(activeWall % #wallObjs \+ 1\)/);
  assert.equal((script.match(/\{/g) ?? []).length, (script.match(/\}/g) ?? []).length);
  assert.ok((script.match(/\bend\b/g) ?? []).length >= (script.match(/\bfunction\b/g) ?? []).length);
});
