import test from 'node:test';
import assert from 'node:assert/strict';
import { SCREEN_HEIGHT, SCREEN_WIDTH } from '../src/domain/constants.ts';
import { MAX_GIF_DIMENSION } from '../src/domain/resourceLimits.ts';
import { estimatePreparation } from '../src/domain/size.ts';
import { FACE_INDEX_START, inspectFace, packFace, type FaceFile } from '../src/export/facePackager.ts';
import { encodeJpeg444 } from '../src/export/jpegEncoder.ts';
import { generateMainLua, type LuaStyleOptions } from '../src/export/luaGenerator.ts';
import { encodePalettePng } from '../src/export/pngEncoder.ts';
import { analyzeFace, parseJpegHeader } from '../src/inspect/faceAnalyzer.ts';
import { decodeGif } from '../src/media/gif.ts';
import type { Wallpaper } from '../src/domain/types.ts';

const W = SCREEN_WIDTH;
const H = SCREEN_HEIGHT;

const STYLE: LuaStyleOptions = {
  timeEnabled: true,
  timePosition: 'center',
  timeColor: '#FFFFFF',
  timeSize: 'lg',
  showSeconds: true,
  dateEnabled: true,
  datePosition: 'center',
  dateColor: '#FFE8CF',
  dateFormat: 'dot',
};

function rgba(seed = 0): Uint8Array {
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    const p = i * 4;
    data[p] = (i + seed) & 0xff;
    data[p + 1] = (i * 3 + seed) & 0xff;
    data[p + 2] = (i * 7 + seed) & 0xff;
    data[p + 3] = 255;
  }
  return data;
}

function makeLua(fps = 8): Uint8Array {
  const script = generateMainLua({
    wallpapers: [{ frameCount: 2, ext: 'jpg', framePad: 2, style: STYLE, aod: { enabled: true, showTime: true, showDate: false, color: '#FF8A4C' } }],
    fps,
    style: STYLE,
    faceId: 'round3',
  });
  return new TextEncoder().encode(script);
}

function findMarker(bytes: Uint8Array, marker: number): number {
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return -1;
    const current = bytes[offset + 1];
    if (current === marker) return offset;
    if (current === 0xda) return -1;
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    offset += 2 + length;
  }
  return -1;
}

test('Lua：老版权威模板 API、每壁纸样式与双省电钩子、点击交互配置', () => {
  const lua = new TextDecoder().decode(makeLua());
  // 老仓库 lua.py ≡ LuaGen.java 权威 API 基线
  assert.match(lua, /require\("lvgl"\)/);
  assert.match(lua, /require\("dataman"\)/);
  assert.match(lua, /local SCRIPT_PATH = rawget\(_G, "SCRIPT_PATH"\) or ""/);
  assert.match(lua, /local function imgPath\(src\)/);
  assert.match(lua, /root:Image\s*\{/);
  assert.match(lua, /img:set \{ src = srcs\[w\.cur\] \}/);
  assert.match(lua, /lvgl\.Timer\s*\{/);
  assert.match(lua, /lvgl\.Label\(root, \{/);
  assert.match(lua, /lvgl\.Font\("montserrat", \d+, "normal"\)/);
  assert.match(lua, /dataman\.subscribe\("timeMinuteLow", root,/);
  assert.match(lua, /pageOnPause = function\(\)/);
  assert.match(lua, /pageOnResume = function\(\)/);
  assert.match(lua, /function ScreenStateChangedCB\(pre, now, reason\)/);
  assert.match(lua, /now == "ON"/);
  // 每壁纸独立样式（分区 / 字号 / 秒数 / 日期格式）
  assert.match(lua, /position = "center"/);
  assert.match(lua, /size = "lg"/);
  assert.match(lua, /showSeconds = true/);
  assert.match(lua, /fmt = "%m\.%d"/);
  assert.match(lua, /computeLayout\(w\)/);
  assert.match(lua, /clockTimer = lvgl\.Timer\s*\{\s*period = 1000/);
  // 单壁纸 auto 不绑定点击事件；AOD 不再写入 Lua
  assert.doesNotMatch(lua, /root:onevent\(lvgl\.EVENT\.SHORT_CLICKED/);
  assert.doesNotMatch(lua, /AOD_STYLE|aodMasterEnabled|AOD_MASTER/);
  // 不混用未验证的 BandCraft 旧 API
  assert.doesNotMatch(lua, /timer\.create|timer\.delete|:set_src\(|AOD_STYLE/);

  // 多壁纸 auto：短按切换壁纸
  const multi = generateMainLua({
    wallpapers: [
      { frameCount: 2, ext: 'png', style: STYLE },
      { frameCount: 3, ext: 'png', style: STYLE },
    ],
    fps: 8,
    style: STYLE,
    faceId: 'multi',
  });
  assert.match(multi, /root:add_flag\(lvgl\.FLAG\.CLICKABLE\)/);
  assert.match(multi, /root:onevent\(lvgl\.EVENT\.SHORT_CLICKED/);
  assert.match(multi, /showWall\(activeWall % #wallObjs \+ 1\)/);
  assert.match(multi, /prefix = "face"/);
  assert.match(multi, /prefix = "w2"/);

  // 显隐信息与暂停动画
  const info = generateMainLua({
    wallpapers: [{ frameCount: 2, ext: 'png', style: STYLE }],
    fps: 8,
    style: STYLE,
    tap: 'info',
  });
  assert.match(info, /setInfoVisible\(not infoVisible\)/);
  const anim = generateMainLua({
    wallpapers: [{ frameCount: 2, ext: 'png', style: STYLE }],
    fps: 8,
    style: STYLE,
    tap: 'anim',
  });
  assert.match(anim, /animPaused = not animPaused/);
  assert.match(anim, /if animPaused then pauseAll\(\) else resumeActive\(\) end/);
});

test('损坏索引：超大 size 与重叠偏移不会抛异常且资源标记无效', async () => {
  const png = (await encodePalettePng(rgba(1), W, H, 16)).bytes;
  const jpeg = encodeJpeg444(rgba(2), W, H, 80).bytes;
  const files: FaceFile[] = [
    { name: 'lua/face_01.png', data: png },
    { name: 'lua/face_02.jpg', data: jpeg },
    { name: 'lua/main.lua', data: makeLua() },
  ];
  const packed = packFace({ files, firstFrameRgba: rgba(3), title: 't', faceId: 'bandcraft' });
  const bad = new Uint8Array(packed.bytes);
  const view = new DataView(bad.buffer);
  const indexBase = FACE_INDEX_START;
  view.setUint32(indexBase + 12, 0xffffffff, true);
  const report = inspectFace(bad);
  assert.equal(report.ok, false);
  assert.equal(report.files[0].valid, false);
  assert.equal(report.checks.find((c) => c.id === 'files')?.ok, false);

  // 第二项偏移与第一项重叠
  const overlap = new Uint8Array(packed.bytes);
  const overlapView = new DataView(overlap.buffer);
  overlapView.setUint32(indexBase + 16 + 8, overlapView.getUint32(indexBase + 8, true), true);
  const overlapReport = inspectFace(overlap);
  assert.equal(overlapReport.files[1].valid, false);
  assert.equal(overlapReport.checks.find((c) => c.id === 'files')?.ok, false);
});

test('单壁纸带额外非图片资源：打包与自检哨兵一致', async () => {
  const png = (await encodePalettePng(rgba(4), W, H, 16)).bytes;
  const files: FaceFile[] = [
    { name: 'lua/face_01.png', data: png },
    { name: 'lua/main.lua', data: makeLua() },
    { name: 'lua/notes.txt', data: new TextEncoder().encode('extra resource') },
  ];
  const packed = packFace({ files, firstFrameRgba: rgba(5), title: 't', faceId: 'bandcraft', wallpaperCount: 1 });
  const report = inspectFace(packed.bytes);
  assert.equal(report.ok, true, report.errors.join('; '));
  assert.equal(report.sentinelIndex, 1);
  assert.equal(report.files.find((f) => f.name === 'lua/main.lua')?.index, 1);
});

test('截断 JPEG：只有头部没有扫描数据时解析失败且禁止回导', async () => {
  const jpeg = encodeJpeg444(rgba(6), W, H, 80).bytes;
  const sos = findMarker(jpeg, 0xda);
  assert.ok(sos > 0);
  const truncated = jpeg.slice(0, sos + 4);
  assert.equal(parseJpegHeader(truncated), null);
  const png = (await encodePalettePng(rgba(7), W, H, 16)).bytes;
  const packed = packFace({
    files: [
      { name: 'lua/face_01.png', data: png },
      { name: 'lua/face_02.jpg', data: truncated },
      { name: 'lua/main.lua', data: makeLua() },
    ],
    firstFrameRgba: rgba(8),
    title: 't',
    faceId: 'bandcraft',
  });
  const analysis = analyzeFace(packed.bytes);
  const badFrame = analysis.frames.find((f) => f.name === 'lua/face_02.jpg');
  assert.ok(badFrame?.problem);
});

test('GIF 解压前保护：超大尺寸在 decompressFrames 之前被拒绝', () => {
  const header = new Uint8Array(13);
  header.set(new TextEncoder().encode('GIF89a'), 0);
  const view = new DataView(header.buffer);
  view.setUint16(6, MAX_GIF_DIMENSION + 10, true);
  view.setUint16(8, 10, true);
  assert.throws(() => decodeGif(header.buffer), /尺寸/);
});

test('导出前内存预检：GIF 按 24 fps 内部准备帧率估算', () => {
  const wallpaper = {
    id: 'w1',
    asset: { kind: 'gif', width: W, height: H, size: 1000, url: 'blob:x', name: 'a.gif' },
    crop: { x: 0, y: 0, w: 1, h: 1 },
    trimStart: 0,
    trimDuration: 0.75,
  } as unknown as Wallpaper;
  const plan = estimatePreparation([wallpaper], 12);
  assert.equal(plan.frames, 18);
  assert.equal(plan.bytes, 18 * W * H * 4);
});
