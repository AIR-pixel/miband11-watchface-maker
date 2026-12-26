import { SCREEN_HEIGHT, SCREEN_WIDTH } from '../domain/constants.ts';

export const FACE_MAGIC = [0x5a, 0xa5, 0x34, 0x12] as const;
export const FACE_HEADER_SIZE = 64;
export const FACE_TITLE_OFFSET = 64;
export const FACE_META_OFFSET = 172;
export const FACE_INDEX_START = 272;
export const FACE_INDEX_START_AOD = 360;
export const FACE_INDEX_ENTRY_SIZE = 16;
export const FACE_TAIL_HEADER_SIZE = 12;
export const FACE_PREVIEW_BYTES = SCREEN_WIDTH * SCREEN_HEIGHT * 4;

export const AOD_TAG = {
  ANCHOR: 0x0000,
  BITMAP: 0x0200,
  ARRAY: 0x0300,
  WIDGET: 0x0700,
} as const;

const AOD_TAG_ORDER: number[] = [AOD_TAG.ANCHOR, AOD_TAG.WIDGET, AOD_TAG.BITMAP, AOD_TAG.ARRAY];

export interface AodRecord {
  idx: number;
  tag: number;
  payload: Uint8Array;
}

export interface FaceFile {
  name: string;
  data: Uint8Array;
}

export interface FacePackOptions {
  files: FaceFile[];
  title: string;
  faceId: string;
  /** 首帧 RGBA（212×520×4），未提供 previewBgra 时使用 */
  firstFrameRgba?: Uint8Array;
  /** 可选直接提供 BGRA 预览位图（212×520×4） */
  previewBgra?: Uint8Array;
  firstWallFrameCount?: number;
  wallpaperCount?: number;
  width?: number;
  height?: number;
  /** 是否写入真二进制 AOD 子工程（屏数 2、索引 360、描述块 + 素材区） */
  hasAod?: boolean;
  /** AOD 记录（来自 aod.ts buildAodRecs） */
  recs?: AodRecord[];
}

export interface FacePackResult {
  bytes: Uint8Array;
  dataEnd: number;
  indexEnd: number;
  fileCount: number;
  sentinelIndex: number;
  tailOffset: number;
  hasAod: boolean;
  aodRecordCount: number;
  files: Array<{ index: number; name: string; offset: number; size: number; dataLength: number }>;
}

export interface FaceInspectionCheck {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export interface FaceInspection {
  ok: boolean;
  errors: string[];
  checks: FaceInspectionCheck[];
  bytes: number;
  faceId: string;
  title: string;
  dataEnd: number;
  indexEnd: number;
  fileCount: number;
  sentinelIndex: number;
  hasAod: boolean;
  indexStart: number;
  aodRecordCount: number;
  files: Array<{
    index: number;
    name: string;
    offset: number;
    size: number;
    dataLength: number;
    aligned: boolean;
    valid: boolean;
    payloadStart: number;
    payloadEnd: number;
  }>;
  tail: {
    offset: number;
    width: number;
    height: number;
    pixelBytes: number;
    expectedBytes: number;
    ok: boolean;
  };
}

export interface FaceUnpackResult {
  bytes: number;
  screens: number;
  hasAod: boolean;
  faceId: string;
  title: string;
  dataEnd: number;
  indexStart: number;
  indexEnd: number;
  sentinelIndex: number;
  records: Array<{ idx: number; tag: number; offset: number; size: number }>;
  files: Array<{ index: number; name: string; offset: number; size: number; data: Uint8Array }>;
  previewBgra: Uint8Array;
}

function writeU16LE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
}

function writeU32LE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
}

function readU16LE(source: Uint8Array, offset: number): number {
  return source[offset] | (source[offset + 1] << 8);
}

function readU32LE(source: Uint8Array, offset: number): number {
  return (
    (source[offset] |
      (source[offset + 1] << 8) |
      (source[offset + 2] << 16) |
      (source[offset + 3] << 24)) >>>
    0
  );
}

function toAsciiBytes(text: string, maxLength: number): Uint8Array {
  const out = new Uint8Array(maxLength);
  let index = 0;
  for (const char of text) {
    if (index >= maxLength) break;
    const code = char.codePointAt(0) ?? 0x3f;
    out[index] = code >= 0x20 && code <= 0x7e ? code : 0x3f;
    index += 1;
  }
  return out;
}

function asciiText(bytes: Uint8Array): string {
  let end = bytes.length;
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 0) {
      end = i;
      break;
    }
  }
  let text = '';
  for (let i = 0; i < end; i += 1) {
    text += String.fromCharCode(bytes[i]);
  }
  return text;
}

function align4(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error('非法文件偏移');
  }
  const aligned = Math.ceil(value / 4) * 4;
  if (aligned > 0xffffffff) {
    throw new Error('文件偏移超过 u32 范围');
  }
  return aligned;
}

function encodeAsciiName(name: string): Uint8Array {
  const bytes = new Uint8Array(name.length);
  for (let i = 0; i < name.length; i += 1) {
    const code = name.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) {
      throw new Error(`文件名必须为 ASCII：${name}`);
    }
    bytes[i] = code;
  }
  if (bytes.length === 0 || bytes.length > 255) {
    throw new Error(`文件名长度非法：${name}`);
  }
  return bytes;
}

function rgbaToBgra(rgba: Uint8Array): Uint8Array {
  const out = new Uint8Array(rgba.length);
  for (let p = 0; p < rgba.length; p += 4) {
    out[p] = rgba[p + 2];
    out[p + 1] = rgba[p + 1];
    out[p + 2] = rgba[p];
    out[p + 3] = rgba[p + 3];
  }
  return out;
}

function countRecords(recs: AodRecord[], tag: number): number {
  let n = 0;
  for (const rec of recs) if (rec.tag === tag) n += 1;
  return n;
}

function firstRecordOffset(recs: AodRecord[], tag: number, descStart: number): number | null {
  for (let i = 0; i < recs.length; i += 1) {
    if (recs[i].tag === tag) return descStart + i * FACE_INDEX_ENTRY_SIZE;
  }
  return null;
}

function firstNonAnchorOffset(recs: AodRecord[], descStart: number): number | null {
  for (let i = 0; i < recs.length; i += 1) {
    if (recs[i].tag !== AOD_TAG.ANCHOR) return descStart + i * FACE_INDEX_ENTRY_SIZE;
  }
  return null;
}

function sentinelOr(offset: number | null, sentinelOffset: number): number {
  return offset === null ? sentinelOffset : offset;
}

/** 与老仓库 lua.py / facebin.py 一致的 ASCII 清洗：非 ASCII 统一替换为 ? */
export function asciiField(text: string, maxLength: number): string {
  let out = '';
  for (const char of text) {
    if (out.length >= maxLength) break;
    const code = char.codePointAt(0) ?? 0x3f;
    out += code >= 0x20 && code <= 0x7e ? char : '?';
  }
  return out;
}

/** 按标题生成下载文件名（保留中文，替换 Windows 非法字符；空标题回退 face） */
export function faceFileName(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/[\u0000-\u001f]/g, '')
    .trim();
  return `${cleaned || 'face'}.face`;
}

/** 按小米手环 11（212×520 / Vela OS / 小端序）标准 .face 容器协议打包（含真二进制 AOD 子工程）。 */
export function packFace(options: FacePackOptions): FacePackResult {
  const width = options.width ?? SCREEN_WIDTH;
  const height = options.height ?? SCREEN_HEIGHT;
  if (width !== SCREEN_WIDTH || height !== SCREEN_HEIGHT) {
    throw new Error(`正式导出仅支持 ${SCREEN_WIDTH}×${SCREEN_HEIGHT} 分辨率`);
  }
  const previewBytes = width * height * 4;
  let previewBgra: Uint8Array;
  if (options.previewBgra) {
    if (options.previewBgra.length !== previewBytes) {
      throw new Error('预览 BGRA 数据长度必须精确等于 212×520×4');
    }
    previewBgra = options.previewBgra;
  } else {
    if (!options.firstFrameRgba || options.firstFrameRgba.length !== previewBytes) {
      throw new Error('首帧 RGBA 数据长度必须精确等于 212×520×4');
    }
    previewBgra = rgbaToBgra(options.firstFrameRgba);
  }
  if (!options.files.length) {
    throw new Error('.face 至少需要包含一个文件');
  }
  if (options.files.length > 65535) {
    throw new Error('文件数量超过 u16 索引上限');
  }

  const sortedFiles = [...options.files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (let i = 1; i < sortedFiles.length; i += 1) {
    if (sortedFiles[i].name === sortedFiles[i - 1].name) {
      throw new Error(`文件重名：${sortedFiles[i].name}`);
    }
  }

  const hasAod = Boolean(options.hasAod);
  const rawRecs = hasAod ? [...(options.recs ?? [])] : [];
  if (hasAod && rawRecs.length === 0) {
    throw new Error('启用 AOD 时必须提供 AOD 记录');
  }
  const recs = rawRecs.sort(
    (a, b) => AOD_TAG_ORDER.indexOf(a.tag) - AOD_TAG_ORDER.indexOf(b.tag),
  );
  for (const rec of recs) {
    if (!Number.isInteger(rec.idx) || rec.idx < 0 || rec.idx > 0xffff) {
      throw new Error('AOD 记录序号超出 u16 范围');
    }
    if (!AOD_TAG_ORDER.includes(rec.tag)) {
      throw new Error(`未知的 AOD 记录类型：0x${rec.tag.toString(16)}`);
    }
    if (rec.payload.length % 4 !== 0) {
      throw new Error('AOD 记录长度必须 4 字节对齐');
    }
  }

  const count = sortedFiles.length;
  const indexStart = hasAod ? FACE_INDEX_START_AOD : FACE_INDEX_START;
  const indexEnd = indexStart + count * FACE_INDEX_ENTRY_SIZE;
  const descStart = indexEnd;
  const descCount = recs.length + 1; // 记录 + 哨兵
  const descEnd = descStart + descCount * FACE_INDEX_ENTRY_SIZE;

  const prepared = sortedFiles.map((file, index) => {
    const nameBytes = encodeAsciiName(file.name);
    const dataLength = file.data.length;
    if (dataLength > 0xffffff) {
      throw new Error(`文件过大（超过 u24 上限）：${file.name}`);
    }
    return { index, name: file.name, nameBytes, data: file.data, dataLength, offset: 0, size: 0 };
  });

  // 文件项数据区从描述块之后开始
  let cursor = descEnd;
  for (const entry of prepared) {
    entry.offset = cursor;
    entry.size = 20 + entry.nameBytes.length + entry.dataLength;
    cursor = align4(cursor + entry.size);
  }
  const assetStart = cursor;
  // AOD 素材区紧跟在文件项数据区之后（不额外对齐，与老版 facebin.js 一致）
  let assetCursor = assetStart;
  const assetOffsets = recs.map((rec) => {
    const offset = assetCursor;
    assetCursor += rec.payload.length;
    return offset;
  });
  const assetsEnd = assetCursor;
  const dataEnd = assetsEnd;
  const totalBytes = dataEnd + FACE_TAIL_HEADER_SIZE + previewBytes;
  const bytes = new Uint8Array(totalBytes);

  // 文件头 64 B
  bytes.set(FACE_MAGIC, 0);
  bytes[4] = 0;
  bytes[5] = 10;
  writeU32LE(bytes, 16, 0x00000800);
  if (hasAod) {
    writeU16LE(bytes, 28, 2);
    writeU16LE(bytes, 30, 4);
  } else {
    writeU32LE(bytes, 28, 1);
  }
  writeU32LE(bytes, 32, dataEnd);
  bytes.set(toAsciiBytes(options.faceId, 10), 40);

  // Title 区 108 B：[64..104) 40 B 零；[104..120) 16 B Title；[120..172) 52 B 零
  bytes.set(toAsciiBytes(options.title, 16), FACE_TITLE_OFFSET + 40);

  // 元数据区：无 AOD 25×u32；AOD 22×u32 + 25×u32
  const mainMeta = [
    dataEnd,
    1,
    indexStart - 16,
    0,
    indexStart,
    0,
    indexStart,
    0,
    indexStart,
    0,
    indexStart,
    count,
    indexStart,
    0,
    descStart,
    0,
    descStart,
    0,
    descStart,
    0,
    descStart,
    0,
  ];
  let metaOffset = FACE_META_OFFSET;
  for (const value of mainMeta) {
    writeU32LE(bytes, metaOffset, value);
    metaOffset += 4;
  }
  if (hasAod) {
    const sentinelOffset = descStart + recs.length * FACE_INDEX_ENTRY_SIZE;
    const bitmapOff = firstRecordOffset(recs, AOD_TAG.BITMAP, descStart);
    const a = sentinelOr(bitmapOff, sentinelOr(firstNonAnchorOffset(recs, descStart), sentinelOffset));
    const b = sentinelOr(firstRecordOffset(recs, AOD_TAG.ARRAY, descStart), sentinelOffset);
    const d = sentinelOr(firstRecordOffset(recs, AOD_TAG.WIDGET, descStart), sentinelOffset);
    const aodMeta = [
      0xffffffff,
      countRecords(recs, AOD_TAG.ANCHOR),
      descStart,
      0,
      a,
      countRecords(recs, AOD_TAG.BITMAP),
      a,
      countRecords(recs, AOD_TAG.ARRAY),
      b,
      0,
      d,
      0,
      d,
      0,
      d,
      countRecords(recs, AOD_TAG.WIDGET),
      d,
      0,
      sentinelOffset,
      0,
      sentinelOffset,
      0,
      0,
      sentinelOffset,
      FACE_INDEX_ENTRY_SIZE,
    ];
    for (const value of aodMeta) {
      writeU32LE(bytes, metaOffset, value);
      metaOffset += 4;
    }
  } else {
    for (const value of [0, descStart, FACE_INDEX_ENTRY_SIZE]) {
      writeU32LE(bytes, metaOffset, value);
      metaOffset += 4;
    }
  }

  // 索引表 N 条
  for (const entry of prepared) {
    const base = indexStart + entry.index * FACE_INDEX_ENTRY_SIZE;
    writeU16LE(bytes, base, entry.index);
    writeU16LE(bytes, base + 2, 0x0500);
    writeU32LE(bytes, base + 4, 0);
    writeU32LE(bytes, base + 8, entry.offset);
    writeU32LE(bytes, base + 12, entry.size);
  }
  // 哨兵序号：与 lua/main.lua 在排序后的索引一致；缺失入口脚本时退回首组帧数 / 末项。
  const mainLuaIndex = prepared.findIndex((entry) => entry.name === 'lua/main.lua');
  const sentinelIndex =
    mainLuaIndex >= 0
      ? mainLuaIndex
      : (options.wallpaperCount ?? 1) > 1
        ? options.firstWallFrameCount ?? Math.max(0, count - 1)
        : count - 1;
  if (
    !Number.isInteger(sentinelIndex) ||
    sentinelIndex < 0 ||
    sentinelIndex > 0xffff ||
    sentinelIndex >= count
  ) {
    throw new Error('索引哨兵序号超出合法范围');
  }

  // 描述块：AOD 记录 + 哨兵（无 AOD 时仅哨兵）
  for (let i = 0; i < recs.length; i += 1) {
    const base = descStart + i * FACE_INDEX_ENTRY_SIZE;
    writeU16LE(bytes, base, recs[i].idx);
    writeU16LE(bytes, base + 2, recs[i].tag);
    writeU32LE(bytes, base + 4, 0);
    writeU32LE(bytes, base + 8, assetOffsets[i]);
    writeU32LE(bytes, base + 12, recs[i].payload.length);
  }
  const sentinelBase = descStart + recs.length * FACE_INDEX_ENTRY_SIZE;
  writeU16LE(bytes, sentinelBase, sentinelIndex);
  writeU16LE(bytes, sentinelBase + 2, 0x0500);
  writeU32LE(bytes, sentinelBase + 4, 0);
  writeU32LE(bytes, sentinelBase + 8, 0);
  writeU32LE(bytes, sentinelBase + 12, 0);

  // 文件项数据区
  for (const entry of prepared) {
    let offset = entry.offset;
    bytes[offset] = entry.dataLength & 0xff;
    bytes[offset + 1] = (entry.dataLength >>> 8) & 0xff;
    bytes[offset + 2] = (entry.dataLength >>> 16) & 0xff;
    bytes[offset + 3] = entry.nameBytes.length;
    offset += 20;
    bytes.set(entry.nameBytes, offset);
    offset += entry.nameBytes.length;
    bytes.set(entry.data, offset);
  }

  // AOD 素材区
  for (let i = 0; i < recs.length; i += 1) {
    bytes.set(recs[i].payload, assetOffsets[i]);
  }

  // 尾部预览位图：12 B 头 + BGRA8888
  writeU32LE(bytes, dataEnd, 0);
  writeU16LE(bytes, dataEnd + 4, width);
  writeU16LE(bytes, dataEnd + 6, height);
  writeU32LE(bytes, dataEnd + 8, previewBytes);
  bytes.set(previewBgra, dataEnd + FACE_TAIL_HEADER_SIZE);

  return {
    bytes,
    dataEnd,
    indexEnd,
    fileCount: count,
    sentinelIndex,
    tailOffset: dataEnd,
    hasAod,
    aodRecordCount: recs.length,
    files: prepared.map((entry) => ({
      index: entry.index,
      name: entry.name,
      offset: entry.offset,
      size: entry.size,
      dataLength: entry.dataLength,
    })),
  };
}

/** 完整解包（支持无 AOD 与真二进制 AOD 容器），返回原始文件数据与预览位图。 */
export function unpackFace(bytes: Uint8Array): FaceUnpackResult {
  if (bytes.length < FACE_INDEX_START + FACE_INDEX_ENTRY_SIZE + FACE_TAIL_HEADER_SIZE) {
    throw new Error('文件长度不足，无法解析 .face 容器');
  }
  for (let i = 0; i < 4; i += 1) {
    if (bytes[i] !== FACE_MAGIC[i]) throw new Error('Magic 魔数不匹配');
  }
  const screens = readU16LE(bytes, 28);
  const hasAod = screens === 2;
  const indexStart = hasAod ? FACE_INDEX_START_AOD : FACE_INDEX_START;
  const faceId = asciiText(bytes.slice(40, 50));
  const title = asciiText(bytes.slice(104, 120));
  const fileCount = readU32LE(bytes, 216);
  const indexEnd = indexStart + fileCount * FACE_INDEX_ENTRY_SIZE;
  const descStart = indexEnd;
  const records: FaceUnpackResult['records'] = [];
  let cursor = descStart;
  let sentinelIndex = 0;
  let foundSentinel = false;
  for (let guard = 0; guard < 4096 && cursor + FACE_INDEX_ENTRY_SIZE <= bytes.length; guard += 1) {
    const idx = readU16LE(bytes, cursor);
    const tag = readU16LE(bytes, cursor + 2);
    const zero = readU32LE(bytes, cursor + 4);
    const offset = readU32LE(bytes, cursor + 8);
    const size = readU32LE(bytes, cursor + 12);
    if (tag === 0x0500) {
      sentinelIndex = idx;
      foundSentinel = true;
      cursor += FACE_INDEX_ENTRY_SIZE;
      break;
    }
    if (zero !== 0) throw new Error('AOD 描述块字段异常');
    records.push({ idx, tag, offset, size });
    cursor += FACE_INDEX_ENTRY_SIZE;
  }
  if (!foundSentinel) throw new Error('未找到索引哨兵条目');
  const fileDataStart = cursor;
  const dataEnd = readU32LE(bytes, 32);
  const files: FaceUnpackResult['files'] = [];
  for (let i = 0; i < fileCount; i += 1) {
    const base = indexStart + i * FACE_INDEX_ENTRY_SIZE;
    const index = readU16LE(bytes, base);
    const type = readU16LE(bytes, base + 2);
    const offset = readU32LE(bytes, base + 8);
    const size = readU32LE(bytes, base + 12);
    if (type !== 0x0500 || offset < fileDataStart || offset + size > bytes.length) {
      throw new Error(`索引项 ${i} 非法`);
    }
    const dataLength = bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
    const nameLength = bytes[offset + 3];
    const name = asciiText(bytes.slice(offset + 20, offset + 20 + nameLength));
    const payloadStart = offset + 20 + nameLength;
    files.push({
      index,
      name,
      offset,
      size,
      data: bytes.slice(payloadStart, payloadStart + dataLength),
    });
  }
  const previewStart = dataEnd + FACE_TAIL_HEADER_SIZE;
  const previewBgra = bytes.slice(previewStart, previewStart + FACE_PREVIEW_BYTES);
  return {
    bytes: bytes.length,
    screens,
    hasAod,
    faceId,
    title,
    dataEnd,
    indexStart,
    indexEnd,
    sentinelIndex,
    records,
    files,
    previewBgra,
  };
}

/**
 * 内存自检解析器：核验 Magic、data_end、文件总数、4 字节对齐、尾部位图尺寸等。
 * 同时支持无 AOD（屏数 1 / 索引 272 / 25 槽元数据）与真二进制 AOD（屏数 2 / 索引 360 / 22+25 槽元数据）。
 */
export function inspectFace(bytes: Uint8Array): FaceInspection {
  const checks: FaceInspectionCheck[] = [];
  const errors: string[] = [];
  const addCheck = (id: string, label: string, ok: boolean, detail: string) => {
    checks.push({ id, label, ok, detail });
    if (!ok) errors.push(`${label}：${detail}`);
  };

  const minimumLength = FACE_INDEX_START + FACE_INDEX_ENTRY_SIZE + FACE_TAIL_HEADER_SIZE;
  const hasBase = bytes.length >= minimumLength;
  const magicOk =
    hasBase &&
    bytes[0] === FACE_MAGIC[0] &&
    bytes[1] === FACE_MAGIC[1] &&
    bytes[2] === FACE_MAGIC[2] &&
    bytes[3] === FACE_MAGIC[3];
  addCheck(
    'magic',
    'Magic 魔数',
    magicOk,
    magicOk
      ? `5A A5 34 12 @0`
      : hasBase
        ? `实际 ${Array.from(bytes.slice(0, 4))
            .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
            .join(' ')}`
        : '文件长度不足',
  );

  if (!hasBase) {
    const tail = {
      offset: 0,
      width: 0,
      height: 0,
      pixelBytes: 0,
      expectedBytes: FACE_PREVIEW_BYTES,
      ok: false,
    };
    return {
      ok: false,
      errors,
      checks,
      bytes: bytes.length,
      faceId: '',
      title: '',
      dataEnd: 0,
      indexEnd: 0,
      fileCount: 0,
      sentinelIndex: 0,
      hasAod: false,
      indexStart: FACE_INDEX_START,
      aodRecordCount: 0,
      files: [],
      tail,
    };
  }

  const versionByte = bytes[4];
  const idLengthByte = bytes[5];
  const flag16 = readU32LE(bytes, 16);
  const flag28 = readU32LE(bytes, 28);
  const screens = readU16LE(bytes, 28);
  const hasAod = screens === 2;
  const headerOk =
    versionByte === 0 &&
    idLengthByte === 10 &&
    flag16 === 0x00000800 &&
    (hasAod ? readU16LE(bytes, 30) === 4 && screens === 2 : flag28 === 1);
  addCheck(
    'header',
    '文件头关键字段',
    headerOk,
    headerOk
      ? hasAod
        ? '[4]=0 [5]=10 [16]=0x800 [28]=2 [30]=4（AOD 容器）'
        : '[4]=0 [5]=10 [16]=0x800 [28]=1'
      : `[4]=${versionByte} [5]=${idLengthByte} [16]=0x${flag16.toString(16)} [28]=0x${flag28.toString(16)}`,
  );

  // Magic 或文件头明显非法时不再按 uint32 解析后续字段，避免把乱码渲染成上亿文件数/偏移。
  if (!magicOk || !headerOk) {
    const remainingChecks: Array<[string, string]> = [
      ['faceId', '表盘 ID 与 Title'],
      ['fileCount', '文件总数与索引边界'],
      ['metadata', '元数据区'],
      ['dataEnd', 'data_end 边界'],
      ['files', '文件项结构与长度'],
      ['alignment', '4 字节对齐'],
      ['sorted', '文件名字母升序'],
      ['sentinel', '索引哨兵条目'],
      ['tail', '尾部预览位图'],
    ];
    for (const [id, label] of remainingChecks) {
      addCheck(id, label, false, '无效容器');
    }
    return {
      ok: false,
      errors,
      checks,
      bytes: bytes.length,
      faceId: '',
      title: '',
      dataEnd: 0,
      indexEnd: 0,
      fileCount: 0,
      sentinelIndex: 0,
      hasAod: false,
      indexStart: FACE_INDEX_START,
      aodRecordCount: 0,
      files: [],
      tail: {
        offset: 0,
        width: 0,
        height: 0,
        pixelBytes: 0,
        expectedBytes: FACE_PREVIEW_BYTES,
        ok: false,
      },
    };
  }

  const faceId = asciiText(bytes.slice(40, 50));
  const title = asciiText(bytes.slice(104, 120));
  addCheck(
    'faceId',
    '表盘 ID 与 Title',
    faceId.length > 0,
    `ID=${faceId || '(空)'} · Title=${title || '(空)'}${hasAod ? ' · AOD 容器' : ''}`,
  );

  const fileCount = readU32LE(bytes, 216);
  const indexStart = hasAod ? FACE_INDEX_START_AOD : FACE_INDEX_START;
  const indexEnd = indexStart + fileCount * FACE_INDEX_ENTRY_SIZE;
  const dataEnd = readU32LE(bytes, 32);

  // 解析描述块（AOD 记录 + 哨兵；无 AOD 时仅哨兵）
  const records: Array<{ idx: number; tag: number; offset: number; size: number; recordOffset: number }> = [];
  let descCursor = indexEnd;
  let descOk = indexEnd + FACE_INDEX_ENTRY_SIZE <= bytes.length;
  let sentinelIndex = 0;
  let sentinelRecordOffset = indexEnd;
  let sentinelParsed = false;
  if (descOk) {
    for (let guard = 0; guard < 4096; guard += 1) {
      if (descCursor + FACE_INDEX_ENTRY_SIZE > bytes.length) {
        descOk = false;
        break;
      }
      const idx = readU16LE(bytes, descCursor);
      const tag = readU16LE(bytes, descCursor + 2);
      const zero = readU32LE(bytes, descCursor + 4);
      const offset = readU32LE(bytes, descCursor + 8);
      const size = readU32LE(bytes, descCursor + 12);
      if (tag === 0x0500) {
        sentinelIndex = idx;
        sentinelRecordOffset = descCursor;
        sentinelParsed = true;
        descCursor += FACE_INDEX_ENTRY_SIZE;
        break;
      }
      if (!hasAod || zero !== 0 || !AOD_TAG_ORDER.includes(tag)) {
        descOk = false;
        break;
      }
      records.push({ idx, tag, offset, size, recordOffset: descCursor });
      descCursor += FACE_INDEX_ENTRY_SIZE;
    }
    if (!sentinelParsed) descOk = false;
  }
  const fileDataStart = descCursor;
  const countOk =
    descOk &&
    fileCount > 0 &&
    fileCount <= 65535 &&
    fileDataStart <= bytes.length &&
    dataEnd >= fileDataStart &&
    dataEnd <= bytes.length;
  addCheck(
    'fileCount',
    '文件总数与索引边界',
    countOk,
    `N=${fileCount} · idx_start=${indexStart} · idx_end=${indexEnd} · data_start=${fileDataStart} · data_end=${dataEnd}`,
  );

  // 元数据校验
  const mainMetaExpected = [
    dataEnd,
    1,
    indexStart - 16,
    0,
    indexStart,
    0,
    indexStart,
    0,
    indexStart,
    0,
    indexStart,
    fileCount,
    indexStart,
    0,
    indexEnd,
    0,
    indexEnd,
    0,
    indexEnd,
    0,
    indexEnd,
    0,
  ];
  let metadataOk = true;
  for (let i = 0; i < mainMetaExpected.length; i += 1) {
    if (readU32LE(bytes, FACE_META_OFFSET + i * 4) !== mainMetaExpected[i]) {
      metadataOk = false;
      break;
    }
  }
  if (metadataOk && hasAod) {
    const sentinelOffset = sentinelRecordOffset;
    const firstTagOffset = (tag: number): number | null => {
      for (const rec of records) if (rec.tag === tag) return rec.recordOffset;
      return null;
    };
    let firstNonAnchor: number | null = null;
    for (const rec of records) {
      if (rec.tag !== AOD_TAG.ANCHOR) {
        firstNonAnchor = rec.recordOffset;
        break;
      }
    }
    const bitmapOff = firstTagOffset(AOD_TAG.BITMAP);
    const a = sentinelOr(bitmapOff, sentinelOr(firstNonAnchor, sentinelOffset));
    const b = sentinelOr(firstTagOffset(AOD_TAG.ARRAY), sentinelOffset);
    const d = sentinelOr(firstTagOffset(AOD_TAG.WIDGET), sentinelOffset);
    const countTag = (tag: number) => records.filter((rec) => rec.tag === tag).length;
    const aodMetaExpected = [
      0xffffffff,
      countTag(AOD_TAG.ANCHOR),
      indexEnd,
      0,
      a,
      countTag(AOD_TAG.BITMAP),
      a,
      countTag(AOD_TAG.ARRAY),
      b,
      0,
      d,
      0,
      d,
      0,
      d,
      countTag(AOD_TAG.WIDGET),
      d,
      0,
      sentinelOffset,
      0,
      sentinelOffset,
      0,
      0,
      sentinelOffset,
      FACE_INDEX_ENTRY_SIZE,
    ];
    for (let i = 0; i < aodMetaExpected.length; i += 1) {
      if (readU32LE(bytes, FACE_META_OFFSET + (22 + i) * 4) !== aodMetaExpected[i]) {
        metadataOk = false;
        break;
      }
    }
  } else if (metadataOk && !hasAod) {
    const tailExpected = [0, indexEnd, FACE_INDEX_ENTRY_SIZE];
    for (let i = 0; i < tailExpected.length; i += 1) {
      if (readU32LE(bytes, FACE_META_OFFSET + (22 + i) * 4) !== tailExpected[i]) {
        metadataOk = false;
        break;
      }
    }
  }
  addCheck(
    'metadata',
    hasAod ? '元数据区 22+25×u32（AOD）' : '元数据区 25×u32',
    metadataOk,
    metadataOk ? '与协议模板一致' : '存在不一致字段',
  );

  // AOD 描述块素材边界
  if (countOk && hasAod) {
    for (const rec of records) {
      if (rec.offset < fileDataStart || rec.offset + rec.size > dataEnd) {
        metadataOk = false;
      }
    }
  }

  const files: FaceInspection['files'] = [];
  let filesOk = countOk;
  let alignmentOk = countOk && dataEnd % 4 === 0;
  let sortedOk = countOk;
  let previousName = '';
  let previousAlignedEnd = fileDataStart;

  if (countOk) {
    for (let i = 0; i < fileCount; i += 1) {
      const entryBase = indexStart + i * FACE_INDEX_ENTRY_SIZE;
      const index = readU16LE(bytes, entryBase);
      const type = readU16LE(bytes, entryBase + 2);
      const zero = readU32LE(bytes, entryBase + 4);
      const offset = readU32LE(bytes, entryBase + 8);
      const size = readU32LE(bytes, entryBase + 12);

      const aligned = offset % 4 === 0;
      if (!aligned) alignmentOk = false;

      let name = '';
      let dataLength = 0;
      let payloadStart = 0;
      let payloadEnd = 0;
      let entryValid = index === i && type === 0x0500 && zero === 0 && aligned && size >= 20;
      if (entryValid) {
        if (offset < fileDataStart || offset + size > dataEnd || offset + 20 > bytes.length) {
          entryValid = false;
        } else {
          dataLength = bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
          const nameLength = bytes[offset + 3];
          if (20 + nameLength + dataLength !== size) {
            entryValid = false;
          }
          let headerZeroOk = true;
          for (let z = 0; z < 16; z += 1) {
            if (bytes[offset + 4 + z] !== 0) {
              headerZeroOk = false;
              break;
            }
          }
          if (!headerZeroOk) entryValid = false;
          const nameStart = offset + 20;
          const nameEnd = nameStart + nameLength;
          if (nameEnd + dataLength > bytes.length) {
            entryValid = false;
          } else {
            const nameBytes = bytes.slice(nameStart, nameEnd);
            name = asciiText(nameBytes);
            if (name.length !== nameLength) entryValid = false;
            if (nameLength === 0 || nameBytes.some((byte) => byte < 0x20 || byte > 0x7e)) {
              entryValid = false;
            }
            payloadStart = nameEnd;
            payloadEnd = nameEnd + dataLength;
          }
        }
      }
      if (i === 0) {
        if (offset !== fileDataStart) {
          alignmentOk = false;
          entryValid = false;
        }
      } else if (offset !== previousAlignedEnd) {
        alignmentOk = false;
        entryValid = false;
      }
      const rawEnd = offset + size;
      if (
        !Number.isSafeInteger(rawEnd) ||
        rawEnd < offset ||
        rawEnd > dataEnd ||
        rawEnd > 0xffffffff
      ) {
        alignmentOk = false;
        entryValid = false;
        previousAlignedEnd = -1;
      } else {
        previousAlignedEnd = align4(rawEnd);
      }
      if (!entryValid) filesOk = false;

      if (i > 0 && !(previousName < name)) sortedOk = false;
      previousName = name;

      files.push({
        index,
        name,
        offset,
        size,
        dataLength,
        aligned,
        valid: entryValid,
        payloadStart: entryValid ? payloadStart : 0,
        payloadEnd: entryValid ? payloadEnd : 0,
      });
    }
    if (hasAod) {
      // AOD 素材紧跟文件项数据区末尾（fileDataStart 起），data_end 即素材区末尾
      if (previousAlignedEnd > dataEnd) alignmentOk = false;
    } else if (previousAlignedEnd !== dataEnd) {
      alignmentOk = false;
    }
    if (dataEnd % 4 !== 0) alignmentOk = false;
  }
  addCheck('files', '文件项结构与长度', filesOk, filesOk ? `${fileCount} 个文件项解析正常` : '存在非法文件项');
  addCheck(
    'alignment',
    '4 字节对齐',
    alignmentOk,
    alignmentOk
      ? `起始 ${fileDataStart} · data_end ${dataEnd} 均 4 字节对齐`
      : '文件项或 data_end 未对齐',
  );
  addCheck(
    'sorted',
    '文件名字母升序',
    sortedOk,
    sortedOk ? `${files[0]?.name ?? ''} … ${files[files.length - 1]?.name ?? ''}` : '文件名未按升序排列或存在重名',
  );

  // 哨兵条目校验（位于描述块末尾）
  let sentinelOk = countOk && descOk && sentinelParsed;
  const mainLuaIndex = files.findIndex((file) => file.name === 'lua/main.lua');
  const hasMainLua = mainLuaIndex >= 0;
  const expectedSentinelIndex = hasMainLua ? mainLuaIndex : -1;
  if (sentinelOk) {
    const type = readU16LE(bytes, sentinelRecordOffset + 2);
    const restZero =
      readU32LE(bytes, sentinelRecordOffset + 4) === 0 &&
      readU32LE(bytes, sentinelRecordOffset + 8) === 0 &&
      readU32LE(bytes, sentinelRecordOffset + 12) === 0;
    sentinelOk =
      type === 0x0500 &&
      restZero &&
      (hasMainLua
        ? sentinelIndex === expectedSentinelIndex
        : sentinelIndex >= 0 && sentinelIndex < fileCount);
  }
  addCheck(
    'sentinel',
    '索引哨兵条目',
    sentinelOk,
    sentinelOk
      ? hasMainLua
        ? `index=${sentinelIndex} type=0x0500${hasAod ? '（AOD 描述块末尾）' : ''}`
        : `index=${sentinelIndex} type=0x0500（外部模板，仅校验索引范围）`
      : `哨兵条目字段异常（index=${sentinelIndex}，期望 ${hasMainLua ? expectedSentinelIndex : `0..${Math.max(0, fileCount - 1)}`}）`,
  );

  // AOD 素材记录完整性：必须至少包含锚点、位图、数组、小件，且素材区与 data_end 对得上
  if (hasAod && countOk && records.length > 0) {
    const assetEndOk = records.every(
      (rec) => rec.size % 4 === 0 && rec.offset >= fileDataStart && rec.offset + rec.size <= dataEnd,
    );
    const hasCoreTags =
      records.some((rec) => rec.tag === AOD_TAG.ANCHOR) &&
      records.some((rec) => rec.tag === AOD_TAG.WIDGET) &&
      records.some((rec) => rec.tag === AOD_TAG.BITMAP) &&
      records.some((rec) => rec.tag === AOD_TAG.ARRAY);
    if (!assetEndOk || !hasCoreTags) {
      // 归入元数据检查失败，避免引入未知诊断项导致体检评分映射缺项
      const metaCheck = checks.find((check) => check.id === 'metadata');
      if (metaCheck && metaCheck.ok) {
        metaCheck.ok = false;
        metaCheck.detail = 'AOD 素材区或描述块记录不完整';
        errors.push(`${metaCheck.label}：${metaCheck.detail}`);
      }
    }
  }

  let tailOk = false;
  let tailWidth = 0;
  let tailHeight = 0;
  let tailPixelBytes = 0;
  let tailExpected = FACE_PREVIEW_BYTES;
  let tailHeaderZero = 0;
  if (dataEnd + FACE_TAIL_HEADER_SIZE <= bytes.length) {
    tailHeaderZero = readU32LE(bytes, dataEnd);
    tailWidth = readU16LE(bytes, dataEnd + 4);
    tailHeight = readU16LE(bytes, dataEnd + 6);
    tailPixelBytes = readU32LE(bytes, dataEnd + 8);
    tailExpected = tailWidth * tailHeight * 4;
    const sizeMatches = bytes.length === dataEnd + FACE_TAIL_HEADER_SIZE + tailPixelBytes;
    tailOk =
      tailHeaderZero === 0 &&
      tailWidth === SCREEN_WIDTH &&
      tailHeight === SCREEN_HEIGHT &&
      tailPixelBytes === FACE_PREVIEW_BYTES &&
      tailExpected === FACE_PREVIEW_BYTES &&
      sizeMatches &&
      dataEnd % 4 === 0;
  }
  addCheck(
    'tail',
    '尾部预览位图',
    tailOk,
    tailOk
      ? `${tailWidth}×${tailHeight} · ${tailPixelBytes} B BGRA · offset ${dataEnd}`
      : `offset=${dataEnd} width=${tailWidth} height=${tailHeight} bytes=${tailPixelBytes} total=${bytes.length}`,
  );

  return {
    ok: errors.length === 0,
    errors,
    checks,
    bytes: bytes.length,
    faceId,
    title,
    dataEnd,
    indexEnd,
    fileCount,
    sentinelIndex,
    hasAod,
    indexStart,
    aodRecordCount: records.length,
    files,
    tail: {
      offset: dataEnd,
      width: tailWidth,
      height: tailHeight,
      pixelBytes: tailPixelBytes,
      expectedBytes: tailExpected,
      ok: tailOk,
    },
  };
}
