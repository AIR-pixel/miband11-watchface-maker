import {
  BUDGET_BYTES,
  SCREEN_HEIGHT,
  SCREEN_WIDTH,
} from '../domain/constants.ts';
import { formatBytes, formatMegabytes } from '../domain/size.ts';
import {
  FACE_INDEX_ENTRY_SIZE,
  FACE_INDEX_START,
  FACE_PREVIEW_BYTES,
  FACE_TAIL_HEADER_SIZE,
  inspectFace,
  type FaceInspection,
  type FaceInspectionCheck,
} from '../export/facePackager.ts';

export type DiagnosisStatus = 'pass' | 'warn' | 'fail';
export type DiagnosisCategory = 'container' | 'budget' | 'media' | 'lua';
export type FaceGrade = 'excellent' | 'good' | 'warning' | 'bad';

export interface FaceDiagnosisItem {
  id: string;
  category: DiagnosisCategory;
  label: string;
  status: DiagnosisStatus;
  detail: string;
  suggestion?: string;
}

export interface FrameAnalysis {
  name: string;
  offset: number;
  size: number;
  bytes: number;
  kind: 'jpeg' | 'png';
  formatLabel: string;
  width: number | null;
  height: number | null;
  /** 色度采样，如 4:4:4 / 4:2:0；PNG 为 null。 */
  chroma: string | null;
  is444: boolean | null;
  problem: string | null;
  data: Uint8Array;
}

export interface WallpaperGroup {
  id: string;
  label: string;
  frameCount: number;
  totalBytes: number;
  formatLabel: string;
  frames: FrameAnalysis[];
}

export interface BudgetSegment {
  id: 'preview' | 'frames' | 'lua' | 'container';
  label: string;
  bytes: number;
  percentOfTotal: number;
  percentOfBudget: number;
}

export interface FaceBudgetReport {
  totalBytes: number;
  budgetBytes: number;
  marginBytes: number;
  overflowBytes: number;
  percentOfBudget: number;
  status: 'ok' | 'near' | 'over';
  segments: BudgetSegment[];
}

export interface LuaInfo {
  name: string;
  exists: boolean;
  bytes: number;
  lineCount: number;
  content: string | null;
  hasScreenStateHook: boolean;
}

export interface TailPreview {
  width: number;
  height: number;
  rgba: Uint8ClampedArray | null;
  ok: boolean;
}

export type AnalysisValidity = 'invalid' | 'damaged' | 'valid';

export interface FaceAnalysisReport {
  ok: boolean;
  validity: AnalysisValidity;
  score: number;
  grade: FaceGrade;
  gradeLabel: string;
  summary: string;
  counts: { pass: number; warn: number; fail: number };
  inspection: FaceInspection;
  budget: FaceBudgetReport;
  diagnostics: FaceDiagnosisItem[];
  frames: FrameAnalysis[];
  groups: WallpaperGroup[];
  lua: LuaInfo;
  tailPreview: TailPreview;
}

interface ContainerMeta {
  weight: number;
  label: string;
  suggestion: string;
}

const CONTAINER_META: Record<string, ContainerMeta> = {
  length: {
    weight: 2,
    label: '文件长度',
    suggestion: '文件被截断或不是完整的 .face 包，请重新获取完整文件。',
  },
  magic: {
    weight: 5,
    label: '容器 Magic 魔数',
    suggestion:
      '文件头不是 5A A5 34 12：它可能不是小米手环 11 .face 文件，或在传输过程中损坏，请重新获取完整文件。',
  },
  header: {
    weight: 3,
    label: '文件头关键字段',
    suggestion: '版本号或索引标志不符合标准模板，建议用本工具重新打包生成。',
  },
  faceId: {
    weight: 3,
    label: '表盘 ID',
    suggestion: '表盘 ID 为空，真机可能无法识别；请重新打包并填写 1–10 位 ASCII ID。',
  },
  title: {
    weight: 3,
    label: '16 字节 ASCII Title',
    suggestion: 'Title 含非 ASCII 或控制字符，请改为 1–16 字节英文 / 数字标题后重新打包。',
  },
  fileCount: {
    weight: 4,
    label: '文件总数与索引边界',
    suggestion: '索引表声明的文件数超出文件边界，容器已损坏，请重新导出。',
  },
  metadata: {
    weight: 2,
    label: '元数据区 25×u32',
    suggestion: '元数据区与协议模板不一致，建议用本工具重新打包。',
  },
  dataEnd: {
    weight: 3,
    label: 'data_end 边界',
    suggestion: 'data_end 必须 4 字节对齐、等于文件数据区结束并紧接尾部预览头，请重新打包。',
  },
  files: {
    weight: 4,
    label: '文件项结构与长度',
    suggestion: '存在偏移或长度非法的文件项，请重新导出完整 .face。',
  },
  alignment: {
    weight: 3,
    label: '每项 4 字节对齐',
    suggestion: '每个文件项起始偏移与 data_end 必须 4 字节对齐，请使用标准打包器重新生成。',
  },
  sorted: {
    weight: 2,
    label: '文件名升序排列',
    suggestion: '索引文件名需严格按 ASCII 升序排列且不能重名，请重新打包。',
  },
  sentinel: {
    weight: 2,
    label: '索引哨兵条目',
    suggestion: '索引表末尾哨兵字段异常，真机可能无法正确遍历文件，请重新导出。',
  },
  tail: {
    weight: 4,
    label: '尾部 212×520 BGRA8888 预览图',
    suggestion:
      '尾部预览位图必须是 212×520 BGRA8888（440,960 B）并紧跟在 data_end 之后，请重新导出。',
  },
};

const MEDIA_PENALTY: Record<string, number> = {
  'media-frames': 25,
  'media-jpeg-chroma': 15,
  'media-jpeg-progressive': 8,
  'media-jpeg-parse': 10,
  'media-jpeg-size': 8,
  'media-png-size': 8,
  'media-png-parse': 10,
};

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

interface JpegComponent {
  id: number;
  h: number;
  v: number;
}

export interface JpegHeaderInfo {
  width: number;
  height: number;
  precision: number;
  progressive: boolean;
  sofMarker: number;
  components: JpegComponent[];
  chroma: string;
  is444: boolean;
}

function describeChroma(components: JpegComponent[]): { chroma: string; is444: boolean } {
  if (components.length === 0) return { chroma: '未知', is444: false };
  if (components.length === 1) {
    return { chroma: '灰度', is444: true };
  }
  if (components.length !== 3) {
    return { chroma: `${components.length} 分量`, is444: false };
  }
  if (components.every((item) => item.h === 1 && item.v === 1)) {
    return { chroma: '4:4:4', is444: true };
  }
  const luma = components[0];
  const chroma = components.slice(1);
  const allChroma11 = chroma.every((item) => item.h === 1 && item.v === 1);
  if (allChroma11) {
    if (luma.h === 2 && luma.v === 2) return { chroma: '4:2:0', is444: false };
    if (luma.h === 2 && luma.v === 1) return { chroma: '4:2:2', is444: false };
    if (luma.h === 1 && luma.v === 2) return { chroma: '4:4:0', is444: false };
    if (luma.h === 4 && luma.v === 1) return { chroma: '4:1:1', is444: false };
    if (luma.h === 4 && luma.v === 2) return { chroma: '4:1:0', is444: false };
  }
  const maxH = Math.max(...components.map((item) => item.h));
  const maxV = Math.max(...components.map((item) => item.v));
  return { chroma: `${maxH}×${maxV} 采样`, is444: false };
}

/**
 * 解析 JPEG 头部（SOF0 / SOF1 / SOF2），提取尺寸与色度采样因子。
 * 只扫描到 SOS 之前，不依赖浏览器解码器，可在 Node 中直接运行。
 */
export function parseJpegHeader(data: Uint8Array): JpegHeaderInfo | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null;
  let offset = 2;
  let sof: JpegHeaderInfo | null = null;
  while (offset + 3 < data.length) {
    if (data[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    let marker = data[offset + 1];
    while (marker === 0xff && offset + 2 < data.length) {
      offset += 1;
      marker = data[offset + 1];
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9) break;
    if (offset + 4 > data.length) break;
    const length = (data[offset + 2] << 8) | data[offset + 3];
    if (length < 2 || offset + 2 + length > data.length) break;
    if (marker === 0xda) {
      // 必须同时存在 SOF 与 SOS，且扫描段内存在熵编码数据与 EOI，避免只有头部的截断 JPEG 被当成完整图像。
      if (!sof) return null;
      const scanStart = offset + 2 + length;
      if (scanStart >= data.length) return null;
      let hasEoi = false;
      for (let i = scanStart; i + 1 < data.length; i += 1) {
        if (data[i] === 0xff && data[i + 1] === 0xd9) {
          hasEoi = true;
          break;
        }
      }
      if (!hasEoi || scanStart + 1 >= data.length - 1) return null;
      return sof;
    }
    const isSof = marker === 0xc0 || marker === 0xc1 || marker === 0xc2;
    if (isSof) {
      const seg = offset + 4;
      const segmentEnd = offset + 2 + length;
      if (seg + 6 > segmentEnd) return null;
      const precision = data[seg];
      const height = (data[seg + 1] << 8) | data[seg + 2];
      const width = (data[seg + 3] << 8) | data[seg + 4];
      const compCount = data[seg + 5];
      if (compCount <= 0 || length !== 8 + compCount * 3) return null;
      if (seg + 6 + compCount * 3 > segmentEnd) return null;
      const components: JpegComponent[] = [];
      for (let i = 0; i < compCount; i += 1) {
        const base = seg + 6 + i * 3;
        const h = data[base + 1] >> 4;
        const v = data[base + 1] & 0x0f;
        if (h < 1 || h > 4 || v < 1 || v > 4) return null;
        components.push({ id: data[base], h, v });
      }
      if (new Set(components.map((item) => item.id)).size !== components.length) return null;
      const sampling = describeChroma(components);
      sof = {
        width,
        height,
        precision,
        progressive: marker === 0xc2,
        sofMarker: marker,
        components,
        chroma: sampling.chroma,
        is444: sampling.is444,
      };
    }
    offset += 2 + length;
  }
  return null;
}

let crcTable: Uint32Array | null = null;
function crc32(bytes: Uint8Array, start: number, end: number): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let value = i;
      for (let bit = 0; bit < 8; bit += 1) {
        value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
      }
      crcTable[i] = value >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = start; i < end; i += 1) {
    crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function parsePngHeader(data: Uint8Array): { width: number; height: number } | null {
  if (data.length < 24) return null;
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < signature.length; i += 1) {
    if (data[i] !== signature[i]) return null;
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let sawIhdr = false;
  let sawPlte = false;
  let sawIdat = false;
  let sawIend = false;
  let colorType = 0;
  while (offset + 12 <= data.length) {
    const length =
      ((data[offset] << 24) | (data[offset + 1] << 16) | (data[offset + 2] << 8) | data[offset + 3]) >>> 0;
    const typeStart = offset + 4;
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const chunkEnd = dataEnd + 4;
    if (chunkEnd > data.length) return null;
    const type = String.fromCharCode(data[typeStart], data[typeStart + 1], data[typeStart + 2], data[typeStart + 3]);
    const storedCrc =
      ((data[dataEnd] << 24) | (data[dataEnd + 1] << 16) | (data[dataEnd + 2] << 8) | data[dataEnd + 3]) >>> 0;
    if (crc32(data, typeStart, dataEnd) !== storedCrc) return null;
    if (!sawIhdr) {
      if (type !== 'IHDR' || length !== 13) return null;
      width =
        ((data[dataStart] << 24) | (data[dataStart + 1] << 16) | (data[dataStart + 2] << 8) | data[dataStart + 3]) >>> 0;
      height =
        ((data[dataStart + 4] << 24) | (data[dataStart + 5] << 16) | (data[dataStart + 6] << 8) | data[dataStart + 7]) >>> 0;
      const bitDepth = data[dataStart + 8];
      colorType = data[dataStart + 9];
      if (!width || !height) return null;
      if (![1, 2, 4, 8, 16].includes(bitDepth)) return null;
      if (![0, 2, 3, 4, 6].includes(colorType)) return null;
      if (colorType === 3 && ![1, 2, 4, 8].includes(bitDepth)) return null;
      sawIhdr = true;
    } else if (type === 'PLTE') {
      if (length === 0 || length % 3 !== 0 || length > 768) return null;
      sawPlte = true;
    } else if (type === 'IDAT') {
      sawIdat = true;
    } else if (type === 'IEND') {
      sawIend = true;
      offset = chunkEnd;
      break;
    }
    offset = chunkEnd;
  }
  if (!sawIhdr || !sawIdat || !sawIend) return null;
  if (colorType === 3 && !sawPlte) return null;
  return { width, height };
}

export function decodeTailPreview(
  bytes: Uint8Array,
  inspection: FaceInspection,
): TailPreview {
  const tail = inspection.tail;
  if (!tail.ok) {
    return { width: tail.width, height: tail.height, rgba: null, ok: false };
  }
  const start = tail.offset + FACE_TAIL_HEADER_SIZE;
  const pixelBytes = tail.width * tail.height * 4;
  if (start + pixelBytes > bytes.length) {
    return { width: tail.width, height: tail.height, rgba: null, ok: false };
  }
  const rgba = new Uint8ClampedArray(pixelBytes);
  for (let i = 0; i < pixelBytes; i += 4) {
    const b = bytes[start + i];
    const g = bytes[start + i + 1];
    const r = bytes[start + i + 2];
    const a = bytes[start + i + 3];
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = a;
  }
  return { width: tail.width, height: tail.height, rgba, ok: true };
}

function groupInfoFor(name: string): { key: string; label: string; order: number } {
  const base = name.split('/').pop() ?? name;
  const withWallpaper = /^w(\d+)_(\d+)\.(png|jpe?g)$/i.exec(base);
  if (withWallpaper) {
    const order = Number(withWallpaper[1]);
    return {
      key: `w${order}`,
      label: `壁纸 ${order} · w${order}_*`,
      order,
    };
  }
  if (/^face_(\d+)\.(png|jpe?g)$/i.test(base)) {
    return { key: 'face', label: '壁纸 1 · face_*', order: 1 };
  }
  return { key: 'other', label: '其他帧图', order: 99 };
}

function buildGroups(frames: FrameAnalysis[]): WallpaperGroup[] {
  const map = new Map<string, WallpaperGroup & { order: number }>();
  for (const frame of frames) {
    const info = groupInfoFor(frame.name);
    let group = map.get(info.key);
    if (!group) {
      group = {
        id: info.key,
        label: info.label,
        frameCount: 0,
        totalBytes: 0,
        formatLabel: '',
        frames: [],
        order: info.order,
      };
      map.set(info.key, group);
    }
    group.frames.push(frame);
    group.frameCount += 1;
    group.totalBytes += frame.bytes;
  }
  const sorted = [...map.values()].sort(
    (a, b) => a.order - b.order || a.id.localeCompare(b.id),
  );
  return sorted.map((group) => ({
    id: group.id,
    label: group.label,
    frameCount: group.frameCount,
    totalBytes: group.totalBytes,
    formatLabel: [...new Set(group.frames.map((frame) => frame.formatLabel))].join(' / '),
    frames: group.frames,
  }));
}

function containerItem(
  id: string,
  status: DiagnosisStatus,
  detail: string,
  suggestionOverride?: string,
): FaceDiagnosisItem {
  const meta = CONTAINER_META[id];
  return {
    id: `container-${id}`,
    category: 'container',
    label: meta.label,
    status,
    detail,
    suggestion:
      status === 'pass' ? undefined : suggestionOverride ?? meta.suggestion,
  };
}

function buildContainerDiagnostics(
  bytes: Uint8Array,
  inspection: FaceInspection,
): FaceDiagnosisItem[] {
  const minLength = FACE_INDEX_START + FACE_INDEX_ENTRY_SIZE + FACE_TAIL_HEADER_SIZE;
  const hasBase = bytes.length >= minLength;
  const checkById = new Map<string, FaceInspectionCheck>(
    inspection.checks.map((check) => [check.id, check]),
  );
  const containerValid = Boolean(
    checkById.get('magic')?.ok && checkById.get('header')?.ok,
  );
  const items: FaceDiagnosisItem[] = [];

  items.push(
    containerItem(
      'length',
      hasBase ? 'pass' : 'fail',
      hasBase
        ? `${bytes.length.toLocaleString('en-US')} B，满足最小容器长度 ${minLength} B`
        : `仅 ${bytes.length.toLocaleString('en-US')} B，至少需要 ${minLength} B`,
    ),
  );

  const simpleOrder = [
    'magic',
    'header',
    'faceId',
    'title',
    'fileCount',
    'metadata',
    'dataEnd',
    'files',
    'alignment',
    'sorted',
    'sentinel',
    'tail',
  ] as const;

  for (const id of simpleOrder) {
    if (id === 'title') {
      if (!hasBase) {
        items.push(containerItem('title', 'fail', '文件长度不足，无法读取 Title 区'));
        continue;
      }
      if (!containerValid) {
        items.push(containerItem('title', 'fail', '无效容器，无法解析 Title 区'));
        continue;
      }
      const raw = bytes.slice(104, 120);
      const invalid = raw.some((byte) => byte !== 0 && (byte < 0x20 || byte > 0x7e));
      if (invalid) {
        items.push(
          containerItem(
            'title',
            'fail',
            `Title 含非 ASCII 或控制字符（当前解析为「${inspection.title || '(空)'}」）`,
            'Title 必须是 16 字节内的 ASCII 字符，请改为英文 / 数字名称后重新打包。',
          ),
        );
      } else if (!inspection.title) {
        items.push(
          containerItem(
            'title',
            'warn',
            'Title 为空（16 字节全 0）',
            '建议填写 1–16 位 ASCII 名称，方便真机列表识别表盘。',
          ),
        );
      } else {
        items.push(
          containerItem('title', 'pass', `「${inspection.title}」· 16 字节 ASCII 零填充`),
        );
      }
      continue;
    }

    if (id === 'dataEnd') {
      if (!hasBase) {
        items.push(containerItem('dataEnd', 'fail', '文件长度不足，无法读取 data_end'));
        continue;
      }
      if (!containerValid) {
        items.push(containerItem('dataEnd', 'fail', '-- / 无效容器，无法解析 data_end'));
        continue;
      }
      const dataEnd = inspection.dataEnd;
      const tailStart = inspection.tail.offset;
      const aligned = dataEnd % 4 === 0;
      const inBounds = dataEnd > 0 && dataEnd + FACE_TAIL_HEADER_SIZE <= bytes.length;
      const matchesTail = inspection.tail.ok ? dataEnd === tailStart : true;
      const ok = aligned && inBounds && matchesTail;
      items.push(
        containerItem(
          'dataEnd',
          ok ? 'pass' : 'fail',
          `data_end=${dataEnd} · 尾部偏移=${tailStart} · 文件长度=${bytes.length}`,
        ),
      );
      continue;
    }

    if (id === 'faceId') {
      if (hasBase && !containerValid) {
        items.push(containerItem('faceId', 'fail', '无效容器，无法解析表盘 ID'));
        continue;
      }
      const check = checkById.get('faceId');
      const ok = Boolean(check?.ok);
      items.push(
        containerItem(
          'faceId',
          ok ? 'pass' : 'fail',
          ok
            ? `ID=${inspection.faceId} · Title=${inspection.title || '(空)'}`
            : hasBase
              ? `ID=${inspection.faceId || '(空)'}，表盘 ID 为空或文件头损坏`
              : '文件长度不足，无法读取表盘 ID',
        ),
      );
      continue;
    }

    const check = checkById.get(id);
    if (!check) {
      items.push(containerItem(id, 'fail', '文件长度不足，无法解析该项'));
      continue;
    }
    items.push(
      containerItem(
        id,
        check.ok ? 'pass' : 'fail',
        check.detail,
      ),
    );
  }

  return items;
}

/** 排除注释与字符串，识别非空 ScreenStateChangedCB 函数声明。 */
export function hasScreenStateHook(content: string): boolean {
  const stripped = content
    .replace(/--\[\[[\s\S]*?\]\]/g, '')
    .replace(/--[^\n]*/g, '')
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
  const match = /function\s+ScreenStateChangedCB\s*\([^)]*\)([\s\S]*?)\bend\b/.exec(stripped);
  if (!match) return false;
  return match[1].replace(/\s+/g, '').length > 0;
}

function buildFramesAndLua(
  bytes: Uint8Array,
  inspection: FaceInspection,
): { frames: FrameAnalysis[]; lua: LuaInfo } {
  const frames: FrameAnalysis[] = [];
  let lua: LuaInfo = {
    name: 'lua/main.lua',
    exists: false,
    bytes: 0,
    lineCount: 0,
    content: null,
    hasScreenStateHook: false,
  };

  for (const entry of inspection.files) {
    const name = entry.name;
    if (!name || !entry.valid) continue;
    const dataStart = entry.payloadStart;
    const dataEnd = entry.payloadEnd;
    if (
      entry.offset < 0 ||
      entry.dataLength < 0 ||
      dataStart < 0 ||
      dataEnd > bytes.length ||
      dataEnd < dataStart
    ) {
      continue;
    }
    const data = bytes.subarray(dataStart, dataEnd);

    if (name === 'lua/main.lua') {
      const content = new TextDecoder().decode(data);
      const normalized = content.replace(/\r\n/g, '\n');
      const lines = normalized.split('\n');
      if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
      lua = {
        name,
        exists: true,
        bytes: data.length,
        lineCount: lines.length,
        content,
        hasScreenStateHook: hasScreenStateHook(content),
      };
      continue;
    }

    const lower = name.toLowerCase();
    if (lower.endsWith('.lua')) continue;
    const isJpeg =
      lower.endsWith('.jpg') ||
      lower.endsWith('.jpeg') ||
      (data.length >= 2 && data[0] === 0xff && data[1] === 0xd8);
    const isPng =
      lower.endsWith('.png') ||
      (data.length >= 8 &&
        data[0] === 0x89 &&
        data[1] === 0x50 &&
        data[2] === 0x4e &&
        data[3] === 0x47);

    if (isJpeg) {
      const header = parseJpegHeader(data);
      if (!header) {
        frames.push({
          name,
          offset: entry.offset,
          size: entry.size,
          bytes: data.length,
          kind: 'jpeg',
          formatLabel: 'JPEG（损坏）',
          width: null,
          height: null,
          chroma: null,
          is444: null,
          problem: '未找到有效的 SOF0 标记，JPEG 数据可能损坏',
          data,
        });
      } else {
        frames.push({
          name,
          offset: entry.offset,
          size: entry.size,
          bytes: data.length,
          kind: 'jpeg',
          formatLabel: `JPEG ${header.chroma}${header.progressive ? ' 渐进' : ''}`,
          width: header.width,
          height: header.height,
          chroma: header.chroma,
          is444: header.is444,
          problem: null,
          data,
        });
      }
      continue;
    }

    if (isPng) {
      const header = parsePngHeader(data);
      if (!header) {
        frames.push({
          name,
          offset: entry.offset,
          size: entry.size,
          bytes: data.length,
          kind: 'png',
          formatLabel: 'PNG（损坏）',
          width: null,
          height: null,
          chroma: null,
          is444: null,
          problem: 'PNG 签名或 IHDR 数据块损坏',
          data,
        });
      } else {
        frames.push({
          name,
          offset: entry.offset,
          size: entry.size,
          bytes: data.length,
          kind: 'png',
          formatLabel: 'PNG',
          width: header.width,
          height: header.height,
          chroma: null,
          is444: null,
          problem: null,
          data,
        });
      }
    }
  }

  return { frames, lua };
}

function buildBudget(
  totalBytes: number,
  inspection: FaceInspection,
  frames: FrameAnalysis[],
  lua: LuaInfo,
): FaceBudgetReport {
  const previewBytes = inspection.tail.ok ? FACE_TAIL_HEADER_SIZE + FACE_PREVIEW_BYTES : 0;
  const framesBytes = frames.reduce((sum, frame) => sum + frame.bytes, 0);
  const luaBytes = lua.exists ? lua.bytes : 0;
  const containerBytes = Math.max(0, totalBytes - previewBytes - framesBytes - luaBytes);
  const rawSegments: Array<{
    id: BudgetSegment['id'];
    label: string;
    bytes: number;
  }> = [
    { id: 'preview', label: '固定 431 KB 尾部预览', bytes: previewBytes },
    { id: 'frames', label: '壁纸帧图', bytes: framesBytes },
    { id: 'lua', label: 'Lua 脚本', bytes: luaBytes },
    { id: 'container', label: '容器索引', bytes: containerBytes },
  ];
  const segments: BudgetSegment[] = rawSegments.map((segment) => ({
    ...segment,
    percentOfTotal: totalBytes > 0 ? (segment.bytes / totalBytes) * 100 : 0,
    percentOfBudget: (segment.bytes / BUDGET_BYTES) * 100,
  }));
  const ratio = totalBytes / BUDGET_BYTES;
  const status: FaceBudgetReport['status'] =
    ratio > 1 ? 'over' : ratio >= 0.85 ? 'near' : 'ok';
  return {
    totalBytes,
    budgetBytes: BUDGET_BYTES,
    marginBytes: BUDGET_BYTES - totalBytes,
    overflowBytes: Math.max(0, totalBytes - BUDGET_BYTES),
    percentOfBudget: ratio * 100,
    status,
    segments,
  };
}

function buildBudgetDiagnostics(budget: FaceBudgetReport): FaceDiagnosisItem[] {
  const totalText = `${formatMegabytes(budget.totalBytes)}（${budget.totalBytes.toLocaleString('en-US')} B）`;
  if (budget.status === 'over') {
    return [
      {
        id: 'budget-total',
        category: 'budget',
        label: '3.5 MB 体积预算',
        status: 'fail',
        detail: `总大小 ${totalText}，超出 3.5 MB 建议上限 ${formatBytes(budget.overflowBytes)}（${budget.overflowBytes.toLocaleString('en-US')} B，占预算 ${budget.percentOfBudget.toFixed(1)}%）`,
        suggestion:
          '超出真机体积预算：建议降低帧率或 JPEG 质量 / PNG 色数，也可以回到创作工坊点击「一键适配 3.5 MB 预算」重新导出。',
      },
    ];
  }
  if (budget.status === 'near') {
    return [
      {
        id: 'budget-total',
        category: 'budget',
        label: '3.5 MB 体积预算',
        status: 'warn',
        detail: `总大小 ${totalText}，距 3.5 MB 建议上限仅剩 ${formatBytes(budget.marginBytes)}（${budget.marginBytes.toLocaleString('en-US')} B，已用 ${budget.percentOfBudget.toFixed(1)}%）`,
        suggestion:
          '已接近 3.5 MB 上限，真机安装余量较小；建议适当降低帧率或画质，为表盘留出余量。',
      },
    ];
  }
  return [
    {
      id: 'budget-total',
      category: 'budget',
      label: '3.5 MB 体积预算',
      status: 'pass',
      detail: `总大小 ${totalText}，距 3.5 MB 建议上限还有 ${formatBytes(budget.marginBytes)} 余量（${budget.marginBytes.toLocaleString('en-US')} B，占预算 ${budget.percentOfBudget.toFixed(1)}%）`,
    },
  ];
}

function buildMediaDiagnostics(frames: FrameAnalysis[]): FaceDiagnosisItem[] {
  const items: FaceDiagnosisItem[] = [];
  const jpegFrames = frames.filter((frame) => frame.kind === 'jpeg');
  const pngFrames = frames.filter((frame) => frame.kind === 'png');

  if (frames.length === 0) {
    items.push({
      id: 'media-frames',
      category: 'media',
      label: '壁纸帧图资源',
      status: 'fail',
      detail: '未在容器中找到 PNG / JPEG 图像帧',
      suggestion:
        '请确认 .face 内含 lua/face_*.png|jpg 等帧图资源；若文件损坏，请回到创作工坊重新导出。',
    });
  } else {
    const parts: string[] = [];
    if (pngFrames.length > 0) parts.push(`PNG ${pngFrames.length} 帧`);
    if (jpegFrames.length > 0) parts.push(`JPEG ${jpegFrames.length} 帧`);
    items.push({
      id: 'media-frames',
      category: 'media',
      label: '壁纸帧图资源',
      status: 'pass',
      detail: `共解析 ${frames.length} 帧图像（${parts.join(' · ')}）`,
    });
  }

  if (jpegFrames.length > 0) {
    const broken = jpegFrames.filter((frame) => frame.width === null || frame.height === null);
    const grayscale = jpegFrames.filter((frame) => frame.chroma === '灰度');
    const progressive = jpegFrames.filter((frame) => frame.formatLabel.includes('渐进'));
    const subsampled = jpegFrames.filter(
      (frame) => frame.is444 === false || frame.chroma === '灰度' || frame.chroma === '未知',
    );
    const sizeBad = jpegFrames.filter(
      (frame) =>
        frame.width !== null &&
        frame.height !== null &&
        (frame.width !== SCREEN_WIDTH || frame.height !== SCREEN_HEIGHT),
    );

    if (broken.length > 0) {
      items.push({
        id: 'media-jpeg-parse',
        category: 'media',
        label: 'JPEG SOF0 标记解析',
        status: 'fail',
        detail: `${broken.length}/${jpegFrames.length} 帧无法解析 SOF0（例如 ${broken[0].name}）`,
        suggestion:
          '部分 JPEG 文件头损坏，真机可能黑屏或跳过该帧；请重新编码导出这些帧。',
      });
    }

    if (subsampled.length > 0) {
      const sampleTypes = [...new Set(subsampled.map((frame) => frame.chroma ?? '未知'))].join(
        ' / ',
      );
      const onlyGrayscale = subsampled.length === grayscale.length && grayscale.length > 0;
      items.push({
        id: 'media-jpeg-chroma',
        category: 'media',
        label: 'JPEG 色度采样 4:4:4',
        status: onlyGrayscale ? 'warn' : 'fail',
        detail: `${subsampled.length}/${jpegFrames.length} 帧为 ${sampleTypes}（例如 ${subsampled[0].name}）`,
        suggestion: onlyGrayscale
          ? '灰度 JPEG 不是三分量 4:4:4 彩色图；若设备要求三分量 4:4:4，请改用彩色 4:4:4 编码。'
          : '检测到 4:2:0 等非 4:4:4 采样：真机渐变易糊色/偏色风险；请用 4:4:4 采样重新导出（本工坊内置编码器默认 4:4:4）。',
      });
    } else if (broken.length === 0) {
      items.push({
        id: 'media-jpeg-chroma',
        category: 'media',
        label: 'JPEG 色度采样 4:4:4',
        status: 'pass',
        detail: `全部 ${jpegFrames.length} 帧 JPEG 均为三分量 4:4:4，渐变不易糊色`,
      });
    }

    if (progressive.length > 0) {
      items.push({
        id: 'media-jpeg-progressive',
        category: 'media',
        label: 'JPEG Baseline（SOF0）',
        status: 'fail',
        detail: `${progressive.length}/${jpegFrames.length} 帧为渐进式 JPEG（SOF2），例如 ${progressive[0].name}`,
        suggestion:
          '渐进式 JPEG 需设备解码器支持；请改用 Baseline SOF0 编码重新导出。',
      });
    }

    if (sizeBad.length > 0) {
      const sample = sizeBad[0];
      items.push({
        id: 'media-jpeg-size',
        category: 'media',
        label: 'JPEG 帧尺寸 212×520',
        status: 'fail',
        detail: `${sizeBad.length} 帧尺寸不符（例如 ${sample.name}：${sample.width}×${sample.height}）`,
        suggestion: `JPEG 帧必须严格为 ${SCREEN_WIDTH}×${SCREEN_HEIGHT}，请按手环屏幕分辨率重新导出，避免真机裁切或黑边。`,
      });
    } else if (broken.length === 0) {
      items.push({
        id: 'media-jpeg-size',
        category: 'media',
        label: 'JPEG 帧尺寸 212×520',
        status: 'pass',
        detail: `全部 ${jpegFrames.length} 帧均为 ${SCREEN_WIDTH}×${SCREEN_HEIGHT}`,
      });
    }
  }

  if (pngFrames.length > 0) {
    const broken = pngFrames.filter((frame) => frame.width === null || frame.height === null);
    const sizeBad = pngFrames.filter(
      (frame) =>
        frame.width !== null &&
        frame.height !== null &&
        (frame.width !== SCREEN_WIDTH || frame.height !== SCREEN_HEIGHT),
    );
    if (broken.length > 0) {
      items.push({
        id: 'media-png-parse',
        category: 'media',
        label: 'PNG 签名与 IHDR',
        status: 'fail',
        detail: `${broken.length}/${pngFrames.length} 帧无法解析（例如 ${broken[0].name}）`,
        suggestion: 'PNG 文件头损坏，真机无法显示；请重新导出这些帧。',
      });
    }
    if (sizeBad.length > 0) {
      const sample = sizeBad[0];
      items.push({
        id: 'media-png-size',
        category: 'media',
        label: 'PNG 尺寸 212×520',
        status: 'fail',
        detail: `${sizeBad.length} 帧尺寸不符（例如 ${sample.name}：${sample.width}×${sample.height}）`,
        suggestion: `PNG 尺寸必须严格为 ${SCREEN_WIDTH}×${SCREEN_HEIGHT}；请按手环屏幕分辨率重新导出，避免真机裁切或黑边。`,
      });
    } else if (broken.length === 0) {
      items.push({
        id: 'media-png-size',
        category: 'media',
        label: 'PNG 尺寸 212×520',
        status: 'pass',
        detail: `全部 ${pngFrames.length} 帧 PNG 均为 ${SCREEN_WIDTH}×${SCREEN_HEIGHT}`,
      });
    }
  }

  return items;
}

function buildLuaDiagnostics(lua: LuaInfo): FaceDiagnosisItem[] {
  if (!lua.exists) {
    return [
      {
        id: 'lua-exists',
        category: 'lua',
        label: 'lua/main.lua 入口脚本',
        status: 'fail',
        detail: '容器中未找到 lua/main.lua',
        suggestion:
          '缺少入口脚本，真机无法驱动帧序列与时间显示；请重新用工坊导出，或补入带 onevent / ScreenStateChangedCB 的 lua/main.lua。',
      },
      {
        id: 'lua-hook',
        category: 'lua',
        label: 'ScreenStateChangedCB 省电钩子',
        status: 'fail',
        detail: '脚本不存在，无法检测省电钩子',
        suggestion:
          '补入 lua/main.lua 并实现 ScreenStateChangedCB，在息屏时停止定时器以省电。',
      },
    ];
  }
  if (!lua.content || lua.content.trim().length === 0) {
    return [
      {
        id: 'lua-exists',
        category: 'lua',
        label: 'lua/main.lua 入口脚本',
        status: 'fail',
        detail: 'lua/main.lua 为空脚本，无法驱动表盘',
        suggestion: '请重新用工坊导出包含有效运行逻辑的 lua/main.lua。',
      },
      {
        id: 'lua-hook',
        category: 'lua',
        label: 'ScreenStateChangedCB 省电钩子',
        status: 'fail',
        detail: '空脚本不存在 ScreenStateChangedCB 回调',
        suggestion: '请补入包含 ScreenStateChangedCB 的有效 lua/main.lua。',
      },
    ];
  }
  const items: FaceDiagnosisItem[] = [
    {
      id: 'lua-exists',
      category: 'lua',
      label: 'lua/main.lua 入口脚本',
      status: 'pass',
      detail: `已找到 lua/main.lua · ${lua.bytes.toLocaleString('en-US')} B · ${lua.lineCount} 行`,
    },
  ];
  if (lua.hasScreenStateHook) {
    items.push({
      id: 'lua-hook',
      category: 'lua',
      label: 'ScreenStateChangedCB 省电钩子',
      status: 'pass',
      detail: '检测到非空 ScreenStateChangedCB 函数声明（实际省电行为仍需真机验证）',
    });
  } else {
    items.push({
      id: 'lua-hook',
      category: 'lua',
      label: 'ScreenStateChangedCB 省电钩子',
      status: 'fail',
      detail: '脚本存在，但未找到 ScreenStateChangedCB 回调',
      suggestion:
        '未实现 ScreenStateChangedCB 省电钩子，息屏后可能继续刷帧耗电；请补充该回调并在息屏时停止定时器。',
    });
  }
  return items;
}

export function analyzeFace(bytes: Uint8Array): FaceAnalysisReport {
  const inspection = inspectFace(bytes);
  const { frames, lua } = buildFramesAndLua(bytes, inspection);
  const groups = buildGroups(frames);
  const budget = buildBudget(bytes.length, inspection, frames, lua);
  const tailPreview = decodeTailPreview(bytes, inspection);

  const checkMap = new Map(inspection.checks.map((check) => [check.id, check]));
  const containerValid = Boolean(checkMap.get('magic')?.ok && checkMap.get('header')?.ok);
  const containerItems = buildContainerDiagnostics(bytes, inspection);
  const budgetItems: FaceDiagnosisItem[] = containerValid
    ? buildBudgetDiagnostics(budget)
    : [
        {
          id: 'budget-total',
          category: 'budget',
          label: '3.5 MB 体积预算',
          status: 'fail',
          detail: '无效容器，不评估体积预算',
          suggestion: '请先确认文件为有效的 .face 容器后再检查体积预算。',
        },
      ];
  const mediaItems = buildMediaDiagnostics(frames);
  const luaItems = buildLuaDiagnostics(lua);
  const diagnostics: FaceDiagnosisItem[] = [
    ...containerItems,
    ...budgetItems,
    ...mediaItems,
    ...luaItems,
  ];

  let containerPoints = 0;
  for (const item of containerItems) {
    if (item.status !== 'pass') continue;
    const metaKey = item.id.replace(/^container-/, '');
    containerPoints += CONTAINER_META[metaKey]?.weight ?? 0;
  }

  let budgetPoints = 25;
  if (budget.status === 'near') budgetPoints = 23;
  else if (budget.status === 'over') {
    const ratio = budget.totalBytes / budget.budgetBytes;
    budgetPoints = Math.max(0, Math.round(8 - (ratio - 1) * 80));
  }

  let mediaPoints = 25;
  for (const item of mediaItems) {
    if (item.status === 'fail') {
      mediaPoints -= MEDIA_PENALTY[item.id] ?? 8;
    }
  }
  mediaPoints = Math.max(0, mediaPoints);

  const luaHasContent = Boolean(lua.content && lua.content.trim().length > 0);
  const luaPoints = (luaHasContent ? 4 : 0) + (lua.hasScreenStateHook ? 6 : 0);
  const score = containerValid
    ? clampScore(containerPoints + budgetPoints + mediaPoints + luaPoints)
    : 0;

  const failCount = diagnostics.filter((item) => item.status === 'fail').length;
  const warnCount = diagnostics.filter((item) => item.status === 'warn').length;
  const passCount = diagnostics.filter((item) => item.status === 'pass').length;

  let validity: AnalysisValidity;
  let grade: FaceGrade;
  let gradeLabel: string;
  let summary: string;
  if (!containerValid) {
    validity = 'invalid';
    grade = 'bad';
    gradeLabel = '无效容器 · 不评分';
    summary = '文件不是可识别的 .face 容器，请检查 Magic、文件头或重新导出。';
  } else if (failCount > 0) {
    validity = 'damaged';
    if (score >= 60) {
      grade = 'warning';
      gradeLabel = '存在异常 · 不建议直接安装';
      summary = `发现 ${failCount} 项异常、${warnCount} 项警告，请按下方修复建议处理后再安装。`;
    } else {
      grade = 'bad';
      gradeLabel = '存在关键异常 · 不建议安装';
      summary = `存在 ${failCount} 项关键异常，请先按下方修复建议处理后再安装。`;
    }
  } else if (warnCount > 0) {
    validity = 'valid';
    grade = 'good';
    gradeLabel = '静态检查通过 · 存在提醒';
    summary = `容器结构、资源和脚本静态检查通过，仍有 ${warnCount} 项提醒；实际运行仍需目标设备验证。`;
  } else {
    validity = 'valid';
    grade = 'excellent';
    gradeLabel = '静态检查通过';
    summary = '容器结构、资源和脚本静态检查通过。实际安装与运行效果仍需在目标设备验证。';
  }

  return {
    ok: failCount === 0 && containerValid,
    validity,
    score,
    grade,
    gradeLabel,
    summary,
    counts: { pass: passCount, warn: warnCount, fail: failCount },
    inspection,
    budget,
    diagnostics,
    frames,
    groups,
    lua,
    tailPreview,
  };
}

export const DIAGNOSIS_CATEGORY_LABELS: Record<DiagnosisCategory, string> = {
  container: '容器结构合规',
  budget: '体积预算',
  media: '图像格式与真机坑点',
  lua: 'Lua 脚本',
};
