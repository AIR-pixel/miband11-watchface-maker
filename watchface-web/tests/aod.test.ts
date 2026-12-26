import test from 'node:test';
import assert from 'node:assert/strict';
import { SCREEN_HEIGHT, SCREEN_WIDTH } from '../src/domain/constants.ts';
import {
  AOD_TAG,
  aodRecCount,
  buildAodRecs,
  estimateAodBytes,
  makeAodImages,
  planAod,
  timeModeOf,
} from '../src/export/aod.ts';
import {
  FACE_INDEX_START_AOD,
  asciiField,
  faceFileName,
  inspectFace,
  packFace,
  unpackFace,
} from '../src/export/facePackager.ts';
import { generateMainLua, type LuaStyleOptions } from '../src/export/luaGenerator.ts';
import { encodePalettePng } from '../src/export/pngEncoder.ts';
import { analyzeFace } from '../src/inspect/faceAnalyzer.ts';

const W = SCREEN_WIDTH;
const H = SCREEN_HEIGHT;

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

const STYLE_A: LuaStyleOptions = {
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

const STYLE_B: LuaStyleOptions = {
  timeEnabled: true,
  timePosition: 'bottom',
  timeColor: '#8CC8FF',
  timeSize: 'lg',
  timeStroke: true,
  showSeconds: true,
  dateEnabled: false,
  datePosition: 'bottom',
  dateColor: '#FFFFFF',
  dateFormat: 'dot-week',
};

test('AOD 规划与记录：Shape=30/32 顺序、去重数组、单屏语义与体积模型', () => {
  assert.equal(timeModeOf({ showTime: true, showDate: true }), 'both');
  assert.equal(timeModeOf({ showTime: true, showDate: false }), 'time');
  assert.equal(timeModeOf({ showTime: false, showDate: true }), 'date');
  assert.equal(timeModeOf({ showTime: false, showDate: false }), 'none');

  const ws = planAod({
    enabled: true,
    timeMode: 'both',
    bgMode: 'none',
    timeY: 180,
    dateY: 300,
    color: '#FF8A4C',
  });
  assert.deepEqual(
    ws.map((w) => w.name),
    ['aod_hour', 'aod_colon', 'aod_min', 'aod_month', 'aod_dcolon', 'aod_day'],
  );
  assert.equal(ws[0].kind, 32);
  assert.equal(ws[0].valueSrc, '0811');
  assert.equal(ws[0].bitmapList?.length, 11);
  assert.equal(ws[0].bitmapList?.[10], 'aod_t_00');
  assert.equal(ws[3].valueSrc, '1012');
  assert.equal(ws[5].valueSrc, '1812');
  assert.equal(ws[0].x, 8);
  assert.equal(ws[1].x, 100);
  assert.equal(ws[3].x, 60);

  // 仅日期（扩展模式）也仅生成日期三件
  const dateOnly = planAod({ enabled: true, timeMode: 'date', bgMode: 'none' });
  assert.deepEqual(dateOnly.map((w) => w.name), ['aod_month', 'aod_dcolon', 'aod_day']);

  // 纯黑底图会增加一张 212×520 Shape=30
  const withBg = planAod({ enabled: true, timeMode: 'time', bgMode: 'black' });
  assert.equal(withBg[0].name, 'aod_bg');
  assert.equal(withBg.length, 4);

  // 素材绘制（注入确定性 renderMask，避免依赖 OffscreenCanvas）
  const images = makeAodImages(ws, {
    color: '#FF8A4C',
    renderMask: (ch, w, h) => {
      const mask = new Uint8Array(w * h);
      mask.fill(ch === '0' ? 200 : 120);
      return mask;
    },
  });
  // 10 张时间数字 + 10 张日期数字 + 冒号 + 句点（BitmapList 第 11 项复用数字 0）
  assert.equal(images.size, 22);
  const digit = images.get('aod_t_05');
  assert.ok(digit);
  assert.equal(digit.w, 46);
  assert.equal(digit.h, 64);
  assert.equal(digit.bgra[0], 0x4c); // B
  assert.equal(digit.bgra[1], 0x8a); // G
  assert.equal(digit.bgra[2], 0xff); // R
  assert.equal(digit.bgra[3], 120); // A

  const recs = buildAodRecs(ws, images);
  // 锚 ×6 + 位图 ×2 + 数组 ×2（时间/日期各一组）+ 小件 ×4
  assert.equal(recs.length, 14);
  assert.equal(aodRecCount(ws), 14);
  assert.equal(recs.filter((r) => r.tag === AOD_TAG.ANCHOR).length, 6);
  assert.equal(recs.filter((r) => r.tag === AOD_TAG.BITMAP).length, 2);
  assert.equal(recs.filter((r) => r.tag === AOD_TAG.ARRAY).length, 2);
  assert.equal(recs.filter((r) => r.tag === AOD_TAG.SMALL).length, 4);
  // 锚的类内序号按 0x0200 / 0x0700 独立计数
  const anchors = recs.filter((r) => r.tag === AOD_TAG.ANCHOR);
  assert.deepEqual(
    anchors.map((r) => new DataView(r.payload.buffer).getUint16(0, true)),
    [0, 0, 1, 2, 1, 3],
  );
  // Shape=32 锚点 X 为 x + digitW；Shape=30 锚点 X 为 x
  assert.equal(new DataView(anchors[0].payload.buffer).getUint16(4, true), 54);
  assert.equal(new DataView(anchors[1].payload.buffer).getUint16(4, true), 100);

  // 体积模型：纯黑底图 +431 KB 左右
  const baseBytes = estimateAodBytes({ enabled: true, timeMode: 'both', bgMode: 'none' });
  const bgBytes = estimateAodBytes({ enabled: true, timeMode: 'both', bgMode: 'black' });
  assert.equal(bgBytes - baseBytes, W * H * 4 + 60);
  assert.equal(estimateAodBytes({ enabled: false, timeMode: 'both' }), 0);
});

test('AOD 真二进制打包 / 自检 / 解包 / 体检器闭环', async () => {
  const png = (await encodePalettePng(rgba(1), W, H, 64)).bytes;
  const style = STYLE_A;
  const lua = new TextEncoder().encode(
    generateMainLua({
      wallpapers: [{ frameCount: 1, ext: 'png', style }],
      fps: 12,
      style,
      faceId: '1234567890',
    }),
  );
  const ws = planAod({
    enabled: true,
    timeMode: 'both',
    bgMode: 'none',
    timeY: 200,
    dateY: 300,
    color: '#F3EFE7',
  });
  const images = makeAodImages(ws, {
    color: '#F3EFE7',
    renderMask: (_ch, w, h) => new Uint8Array(w * h).fill(160),
  });
  const recs = buildAodRecs(ws, images);
  const firstFrame = rgba(9);
  const packed = packFace({
    files: [
      { name: 'lua/face_01.png', data: png },
      { name: 'lua/main.lua', data: lua },
    ],
    title: 'AOD Test',
    faceId: '1234567890',
    firstFrameRgba: firstFrame,
    hasAod: true,
    recs,
  });

  // 文件头：屏数=2、[30]=4、索引起点 360
  assert.equal(readU16LE(packed.bytes, 28), 2);
  assert.equal(readU16LE(packed.bytes, 30), 4);
  assert.equal(readU32LE(packed.bytes, 172), packed.dataEnd);
  assert.equal(readU32LE(packed.bytes, 172 + 8), FACE_INDEX_START_AOD - 16);
  assert.equal(readU32LE(packed.bytes, 172 + 16), FACE_INDEX_START_AOD);
  // AOD 额外元数据首槽 0xFFFFFFFF
  assert.equal(readU32LE(packed.bytes, 172 + 22 * 4), 0xffffffff);

  // 描述块按 锚 → 小件 → 位图 → 数组 排序
  const tags: number[] = [];
  for (let i = 0; i < recs.length; i += 1) {
    tags.push(readU16LE(packed.bytes, FACE_INDEX_START_AOD + 2 * 16 + i * 16 + 2));
  }
  assert.deepEqual(tags, [
    ...Array(6).fill(AOD_TAG.ANCHOR),
    ...Array(4).fill(AOD_TAG.SMALL),
    ...Array(2).fill(AOD_TAG.BITMAP),
    ...Array(2).fill(AOD_TAG.ARRAY),
  ]);

  const report = inspectFace(packed.bytes);
  assert.equal(report.ok, true, report.errors.join('; '));
  assert.equal(report.hasAod, true);
  assert.equal(report.aodRecordCount, 14);
  assert.equal(report.indexStart, 360);
  assert.equal(report.checks.every((check) => check.ok), true);
  assert.equal(report.sentinelIndex, 1);
  assert.equal(report.title, 'AOD Test');
  assert.equal(report.faceId, '1234567890');

  // 解包回读：文件数据与预览位图一致
  const unpacked = unpackFace(packed.bytes);
  assert.equal(unpacked.hasAod, true);
  assert.equal(unpacked.records.length, 14);
  assert.equal(unpacked.sentinelIndex, 1);
  assert.equal(unpacked.files.length, 2);
  assert.deepEqual(Array.from(unpacked.files[0].data), Array.from(png));
  assert.deepEqual(Array.from(unpacked.files[1].data), Array.from(lua));
  // 预览为 BGRA：首像素应为 R/G/B 互换
  assert.equal(unpacked.previewBgra[0], firstFrame[2]);
  assert.equal(unpacked.previewBgra[2], firstFrame[0]);

  // 体检器可直接分析 AOD 容器
  const analysis = analyzeFace(packed.bytes);
  assert.equal(analysis.score, 100, analysis.summary);
  assert.ok(analysis.frames.some((frame) => frame.name === 'lua/face_01.png'));

  // 篡改 AOD 屏数 / 元数据必须被自检捕获
  const badScreens = new Uint8Array(packed.bytes);
  badScreens[28] = 1;
  const badHeader = inspectFace(badScreens);
  assert.equal(badHeader.ok, false);
  assert.equal(badHeader.checks.find((check) => check.id === 'header')?.ok, false);
});

test('多壁纸 Lua：每壁纸独立样式、日期格式与秒数定时器，且不写入 AOD 文本', () => {
  const lua = generateMainLua({
    wallpapers: [
      { frameCount: 2, ext: 'png', style: STYLE_A },
      { frameCount: 3, ext: 'jpg', style: STYLE_B },
    ],
    fps: 8,
    style: STYLE_A,
    faceId: '1234567890',
    tap: 'cycle',
  });
  assert.match(lua, /prefix = "face", ext = "png", count = 2, period = 125/);
  assert.match(lua, /prefix = "w2", ext = "jpg", count = 3, period = 125/);
  assert.match(lua, /position = "bottom"/);
  assert.match(lua, /size = "lg"/);
  assert.match(lua, /stroke = true/);
  assert.match(lua, /showSeconds = true/);
  assert.match(lua, /fmt = "%m\.%d"/);
  assert.match(lua, /includeWeekday = true/);
  assert.match(lua, /color = 0x8CC8FF/);
  // 秒数定时器只在有壁纸显示秒数时创建
  assert.match(lua, /clockTimer = lvgl\.Timer\s*\{\s*period = 1000/);
  const noSeconds = generateMainLua({
    wallpapers: [{ frameCount: 2, ext: 'png', style: STYLE_A }],
    fps: 8,
    style: STYLE_A,
  });
  assert.doesNotMatch(noSeconds, /period = 1000/);
  // 删除 Lua 侧 AOD 文本
  assert.doesNotMatch(lua, /aod|AOD|AOD_STYLE|aodMasterEnabled/);
  // 权威基线 API
  assert.match(lua, /local SCRIPT_PATH = rawget\(_G, "SCRIPT_PATH"\) or ""/);
  assert.match(lua, /img:set \{ src = srcs\[w\.cur\] \}/);
  assert.match(lua, /dataman\.subscribe\("timeMinuteLow", root,/);
  assert.match(lua, /pageOnPause = function\(\)/);
  assert.match(lua, /pageOnResume = function\(\)/);
  assert.match(lua, /function ScreenStateChangedCB\(pre, now, reason\)/);
  assert.match(lua, /now == "ON"/);
  assert.doesNotMatch(lua, /timer\.create|set_src\(/);
});

test('表盘标题 / ID / 下载文件名清洗规则', () => {
  assert.equal(asciiField('测试Face', 16), '??Face');
  assert.equal(asciiField('AB\u0001C', 16), 'AB?C');
  assert.equal(faceFileName('My Face'), 'My Face.face');
  assert.equal(faceFileName('a/b:c*d?e"f<g>h|i'), 'a_b_c_d_e_f_g_h_i.face');
  assert.equal(faceFileName('   '), 'face.face');
});
