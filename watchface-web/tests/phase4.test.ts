import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUDGET_BYTES,
  FIXED_OVERHEAD_BYTES,
  SCREEN_HEIGHT,
  SCREEN_WIDTH,
} from '../src/domain/constants.ts';
import { packFace, type FaceFile } from '../src/export/facePackager.ts';
import { encodeJpeg444 } from '../src/export/jpegEncoder.ts';
import { generateMainLua, type LuaStyleOptions } from '../src/export/luaGenerator.ts';
import { encodePalettePng } from '../src/export/pngEncoder.ts';
import {
  analyzeFace,
  parseJpegHeader,
  parsePngHeader,
} from '../src/inspect/faceAnalyzer.ts';
import { buildSampleFace } from '../src/inspect/sampleFace.ts';

const W = SCREEN_WIDTH;
const H = SCREEN_HEIGHT;

const LUA_STYLE: LuaStyleOptions = {
  timeEnabled: true,
  timePosition: 'top',
  timeColor: '#FFFFFF',
  timeSize: 'md',
  showSeconds: false,
  dateEnabled: true,
  datePosition: 'top',
  dateColor: '#FFE8CF',
  dateFormat: 'dot',
};

function makeGradientRgba(seed = 0): Uint8Array {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const p = (y * W + x) * 4;
      rgba[p] = Math.round((x / (W - 1)) * 255);
      rgba[p + 1] = Math.round((y / (H - 1)) * 255);
      rgba[p + 2] = (x * 3 + y * 5 + seed) & 0xff;
      rgba[p + 3] = 255;
    }
  }
  return rgba;
}

function makeLua(frameCounts: number[], exts: string[]): Uint8Array {
  const script = generateMainLua({
    wallpapers: frameCounts.map((count, index) => ({
      frameCount: count,
      ext: exts[index],
      framePad: 2,
    })),
    fps: 8,
    style: LUA_STYLE,
    faceId: 'testface',
  });
  return new TextEncoder().encode(script);
}

function findMarker(bytes: Uint8Array, marker: number): number {
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return -1;
    const current = bytes[offset + 1];
    if (current === 0xd9) return -1;
    if (current === marker) return offset;
    if (current === 0xda) return -1;
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    offset += 2 + length;
  }
  return -1;
}

async function makeNormalFace(): Promise<{
  bytes: Uint8Array;
  firstFrame: Uint8Array;
  framesBytes: number;
  luaBytes: number;
  jpegBytes: Uint8Array;
  pngBytes: Uint8Array;
}> {
  const firstFrame = makeGradientRgba(0);
  const png = await encodePalettePng(firstFrame, W, H, 128);
  const jpegFrames: Uint8Array[] = [];
  for (let i = 0; i < 3; i += 1) {
    const rgba = makeGradientRgba(20 + i * 15);
    jpegFrames.push(encodeJpeg444(rgba, W, H, 82).bytes);
  }
  const lua = makeLua([1, 3], ['png', 'jpg']);
  const files: FaceFile[] = [
    { name: 'lua/face_01.png', data: png.bytes },
    ...jpegFrames.map((data, index) => ({
      name: `lua/w2_0${index + 1}.jpg`,
      data,
    })),
    { name: 'lua/main.lua', data: lua },
  ];
  const packed = packFace({
    files,
    title: 'BandCraft',
    faceId: 'testface',
    firstFrameRgba: firstFrame,
    firstWallFrameCount: 1,
    wallpaperCount: 2,
  });
  return {
    bytes: packed.bytes,
    firstFrame,
    framesBytes:
      png.bytes.length + jpegFrames.reduce((sum, item) => sum + item.length, 0),
    luaBytes: lua.length,
    jpegBytes: jpegFrames[0],
    pngBytes: png.bytes,
  };
}

test('正常 4:4:4 .face：体检 100 分、预算拆解、容器/图像/Lua 诊断全通过', async () => {
  const face = await makeNormalFace();
  const report = analyzeFace(face.bytes);

  assert.equal(report.score, 100);
  assert.equal(report.ok, true);
  assert.equal(report.grade, 'excellent');
  assert.equal(report.counts.fail, 0);
  assert.equal(report.counts.warn, 0);
  assert.ok(report.diagnostics.every((item) => item.status === 'pass'));

  // 预算拆解：四段字节数相加等于总大小，固定预览为 12 + 212×520×4 = 440,972 B
  const { budget } = report;
  assert.equal(budget.totalBytes, face.bytes.length);
  assert.equal(budget.budgetBytes, BUDGET_BYTES);
  assert.equal(budget.status, 'ok');
  assert.equal(budget.marginBytes, BUDGET_BYTES - face.bytes.length);
  assert.equal(budget.overflowBytes, 0);
  const byId = new Map(budget.segments.map((segment) => [segment.id, segment]));
  assert.equal(byId.get('preview')?.bytes, FIXED_OVERHEAD_BYTES);
  assert.equal(byId.get('preview')?.bytes, 440_972);
  assert.equal(byId.get('frames')?.bytes, face.framesBytes);
  assert.equal(byId.get('lua')?.bytes, face.luaBytes);
  assert.equal(
    budget.segments.reduce((sum, segment) => sum + segment.bytes, 0),
    budget.totalBytes,
  );
  const percentSum = budget.segments.reduce(
    (sum, segment) => sum + segment.percentOfTotal,
    0,
  );
  assert.ok(Math.abs(percentSum - 100) < 1e-6);

  // 帧图解析：1 张 PNG + 3 张 4:4:4 JPEG，按壁纸分组
  assert.equal(report.frames.length, 4);
  assert.equal(report.groups.length, 2);
  assert.equal(report.groups[0].frameCount, 1);
  assert.equal(report.groups[1].frameCount, 3);
  const pngFrame = report.frames.find((frame) => frame.kind === 'png');
  assert.equal(pngFrame?.width, W);
  assert.equal(pngFrame?.height, H);
  assert.equal(pngFrame?.formatLabel, 'PNG');
  const jpegFrame = report.frames.find((frame) => frame.kind === 'jpeg');
  assert.equal(jpegFrame?.width, W);
  assert.equal(jpegFrame?.height, H);
  assert.equal(jpegFrame?.chroma, '4:4:4');
  assert.equal(jpegFrame?.is444, true);
  assert.match(jpegFrame?.formatLabel ?? '', /JPEG 4:4:4/);

  // Lua 脚本
  assert.equal(report.lua.exists, true);
  assert.equal(report.lua.hasScreenStateHook, true);
  assert.equal(report.lua.bytes, face.luaBytes);
  assert.ok((report.lua.content ?? '').includes('ScreenStateChangedCB'));
  assert.ok(report.lua.lineCount > 50);

  // 尾部 BGRA → RGBA 预览位图
  assert.equal(report.tailPreview.ok, true);
  assert.equal(report.tailPreview.width, W);
  assert.equal(report.tailPreview.height, H);
  assert.equal(report.tailPreview.rgba?.length, W * H * 4);
  assert.deepEqual(
    Array.from(report.tailPreview.rgba!.slice(0, 4)),
    Array.from(face.firstFrame.slice(0, 4)),
  );

  // 直接解析头部
  const jpegHeader = parseJpegHeader(face.jpegBytes);
  assert.equal(jpegHeader?.chroma, '4:4:4');
  assert.equal(jpegHeader?.is444, true);
  const pngHeader = parsePngHeader(face.pngBytes);
  assert.deepEqual(pngHeader, { width: W, height: H });
});

test('4:2:0 JPEG 异常：明确标出真机渐变易糊色/偏色风险并给出 4:4:4 修复建议', async () => {
  const face = await makeNormalFace();
  const badJpeg = face.jpegBytes.slice();
  const sof = findMarker(badJpeg, 0xc0);
  assert.ok(sof > 0, '未找到 SOF0');
  // SOF0 payload 第 7 字节为 Y 分量采样因子 0x11，改为 0x22 即 4:2:0
  assert.equal(badJpeg[sof + 4 + 7], 0x11);
  badJpeg[sof + 4 + 7] = 0x22;

  const header = parseJpegHeader(badJpeg);
  assert.equal(header?.chroma, '4:2:0');
  assert.equal(header?.is444, false);

  const lua = makeLua([1, 1], ['png', 'jpg']);
  const packed = packFace({
    files: [
      { name: 'lua/face_01.png', data: face.pngBytes },
      { name: 'lua/w2_01.jpg', data: badJpeg },
      { name: 'lua/main.lua', data: lua },
    ],
    title: 'Bad420',
    faceId: 'bad420',
    firstFrameRgba: face.firstFrame,
    firstWallFrameCount: 1,
    wallpaperCount: 2,
  });
  const report = analyzeFace(packed.bytes);
  assert.equal(report.ok, false);
  assert.ok(report.score < 100);
  const chromaDiag = report.diagnostics.find((item) => item.id === 'media-jpeg-chroma');
  assert.equal(chromaDiag?.status, 'fail');
  assert.match(chromaDiag?.detail ?? '', /4:2:0/);
  assert.match(chromaDiag?.suggestion ?? '', /真机渐变易糊色\/偏色风险/);
  assert.match(chromaDiag?.suggestion ?? '', /4:4:4/);
  const badFrame = report.frames.find((frame) => frame.name === 'lua/w2_01.jpg');
  assert.equal(badFrame?.chroma, '4:2:0');
  assert.equal(badFrame?.is444, false);
});

test('超过 3.5 MB 预算：体积诊断失败、余量为负并给出压缩建议', async () => {
  const face = await makeNormalFace();
  const big = new Uint8Array(Math.round(3.6 * 1024 * 1024)).fill(0x5a);
  const lua = makeLua([1], ['png']);
  const packed = packFace({
    files: [
      { name: 'lua/face_01.png', data: face.pngBytes },
      { name: 'lua/main.lua', data: lua },
      { name: 'lua/pad.bin', data: big },
    ],
    title: 'TooBig',
    faceId: 'toobig',
    firstFrameRgba: face.firstFrame,
    firstWallFrameCount: 1,
    wallpaperCount: 1,
  });
  assert.ok(packed.bytes.length > BUDGET_BYTES);
  const report = analyzeFace(packed.bytes);
  assert.equal(report.budget.status, 'over');
  assert.ok(report.budget.totalBytes > BUDGET_BYTES);
  assert.ok(report.budget.marginBytes < 0);
  assert.equal(report.budget.overflowBytes, report.budget.totalBytes - BUDGET_BYTES);
  assert.equal(report.ok, false);
  assert.ok(report.score < 90);
  const budgetDiag = report.diagnostics.find((item) => item.id === 'budget-total');
  assert.equal(budgetDiag?.status, 'fail');
  assert.match(budgetDiag?.detail ?? '', /超出 3\.5 MB/);
  assert.ok(budgetDiag?.suggestion && budgetDiag.suggestion.length > 10);
  assert.equal(
    report.budget.segments.reduce((sum, segment) => sum + segment.bytes, 0),
    report.budget.totalBytes,
  );
});

test('缺失 Lua 脚本与缺少省电钩子：分别扣分并给出修复建议', async () => {
  const face = await makeNormalFace();
  const noLua = packFace({
    files: [{ name: 'lua/face_01.png', data: face.pngBytes }],
    title: 'NoLua',
    faceId: 'nolua',
    firstFrameRgba: face.firstFrame,
    firstWallFrameCount: 1,
    wallpaperCount: 1,
  });
  const noLuaReport = analyzeFace(noLua.bytes);
  assert.equal(noLuaReport.lua.exists, false);
  assert.equal(noLuaReport.lua.content, null);
  assert.equal(noLuaReport.ok, false);
  assert.ok(noLuaReport.score <= 90);
  const existsDiag = noLuaReport.diagnostics.find((item) => item.id === 'lua-exists');
  assert.equal(existsDiag?.status, 'fail');
  assert.ok(existsDiag?.suggestion && existsDiag.suggestion.includes('lua/main.lua'));
  const hookDiag = noLuaReport.diagnostics.find((item) => item.id === 'lua-hook');
  assert.equal(hookDiag?.status, 'fail');
  assert.ok(hookDiag?.suggestion);

  const noHookLua = new TextEncoder().encode('local FPS = 8\nfunction onevent(event)\nend\n');
  const noHook = packFace({
    files: [
      { name: 'lua/face_01.png', data: face.pngBytes },
      { name: 'lua/main.lua', data: noHookLua },
    ],
    title: 'NoHook',
    faceId: 'nohook',
    firstFrameRgba: face.firstFrame,
    firstWallFrameCount: 1,
    wallpaperCount: 1,
  });
  const noHookReport = analyzeFace(noHook.bytes);
  assert.equal(noHookReport.lua.exists, true);
  assert.equal(noHookReport.lua.hasScreenStateHook, false);
  assert.equal(noHookReport.ok, false);
  assert.ok(noHookReport.score < 100);
  const noHookDiag = noHookReport.diagnostics.find((item) => item.id === 'lua-hook');
  assert.equal(noHookDiag?.status, 'fail');
  assert.match(noHookDiag?.suggestion ?? '', /ScreenStateChangedCB/);
});

test('PNG 尺寸不符、非 ASCII Title 与截断文件：容器/图像诊断准确捕获', async () => {
  const face = await makeNormalFace();
  const wrongPng = await encodePalettePng(makeGradientRgba(5), 100, 200, 128);
  assert.deepEqual(parsePngHeader(wrongPng.bytes), { width: 100, height: 200 });
  const lua = makeLua([1], ['png']);
  const wrongSize = packFace({
    files: [
      { name: 'lua/face_01.png', data: wrongPng.bytes },
      { name: 'lua/main.lua', data: lua },
    ],
    title: 'WrongSize',
    faceId: 'wrongsize',
    firstFrameRgba: face.firstFrame,
    firstWallFrameCount: 1,
    wallpaperCount: 1,
  });
  const wrongSizeReport = analyzeFace(wrongSize.bytes);
  const sizeDiag = wrongSizeReport.diagnostics.find((item) => item.id === 'media-png-size');
  assert.equal(sizeDiag?.status, 'fail');
  assert.match(sizeDiag?.detail ?? '', /100×200/);
  assert.match(sizeDiag?.suggestion ?? '', /212×520/);
  assert.equal(wrongSizeReport.ok, false);
  assert.ok(wrongSizeReport.score < 100);

  // 把 16 字节 Title 改成非 ASCII 字节
  const badTitle = face.bytes.slice();
  badTitle[104] = 0xc3;
  badTitle[105] = 0xa9;
  const badTitleReport = analyzeFace(badTitle);
  const titleDiag = badTitleReport.diagnostics.find((item) => item.id === 'container-title');
  assert.equal(titleDiag?.status, 'fail');
  assert.ok(titleDiag?.suggestion);

  // 极短文件不抛异常，给出低分与 Magic 失败诊断
  const truncated = analyzeFace(new Uint8Array(16));
  assert.equal(truncated.ok, false);
  assert.ok(truncated.score < 30);
  const magicDiag = truncated.diagnostics.find((item) => item.id === 'container-magic');
  assert.equal(magicDiag?.status, 'fail');
  assert.ok(magicDiag?.suggestion);
  assert.equal(truncated.tailPreview.ok, false);
});

test('内置示例 .face：前端实时生成即可拿到 100 分与完整拆包结果', async () => {
  const sample = await buildSampleFace();
  assert.equal(sample.wallpaperCount, 2);
  assert.equal(sample.totalFrames, 7);
  const report = analyzeFace(sample.bytes);
  assert.equal(report.score, 100, report.summary);
  assert.equal(report.ok, true);
  assert.equal(report.groups.length, 2);
  assert.equal(report.frames.length, 7);
  assert.equal(report.frames.filter((frame) => frame.kind === 'jpeg').length, 6);
  assert.ok(report.frames.filter((frame) => frame.kind === 'jpeg').every((frame) => frame.is444));
  assert.equal(report.lua.exists, true);
  assert.equal(report.lua.hasScreenStateHook, true);
  assert.ok(report.budget.totalBytes <= BUDGET_BYTES);
  assert.equal(report.tailPreview.ok, true);
});
