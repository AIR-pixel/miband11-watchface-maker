import { PROCEDURAL_LOOP_SECONDS, SCREEN_HEIGHT, SCREEN_WIDTH } from '../domain/constants';
import { createWallpaperFromAsset, makeId, type WallpaperOverrides } from '../domain/defaults';
import type {
  MediaAsset,
  ProceduralParamsMap,
  ProceduralTemplateId,
  Wallpaper,
} from '../domain/types';
import { makeThumbnailDataUrl } from '../media/thumbnails';
import { getProceduralTemplateInfo, renderProceduralFrame } from './templates';

function buildProceduralName(
  templateId: ProceduralTemplateId,
  params: ProceduralParamsMap[ProceduralTemplateId],
): string {
  const info = getProceduralTemplateInfo(templateId);
  if (templateId === 'countdown') {
    const eventName = (params as ProceduralParamsMap['countdown']).eventName.trim();
    return `${info.name}${eventName ? `·${eventName}` : ''}.proc`;
  }
  return `${info.name}.proc`;
}

export function createProceduralStyleOverrides(
  templateId: ProceduralTemplateId,
): WallpaperOverrides {
  switch (templateId) {
    case 'countdown':
      return {
        time: { position: 'top', color: '#F8FAFC', size: 'md', stroke: false },
        date: { position: 'top', color: '#C7D2FE', format: 'dot', stroke: false },
        aod: { color: '#FDBA74', showTime: true, showDate: true },
      };
    case 'pomodoro':
      return {
        time: { position: 'center', color: '#FFF7ED', size: 'md', stroke: false },
        date: { position: 'center', color: '#FDBA74', format: 'dot', stroke: false },
        aod: { color: '#FFB38F', showTime: true, showDate: true },
      };
    case 'aurora':
      return {
        time: { position: 'center', color: '#F0FDFA', size: 'md', stroke: false },
        date: { position: 'center', color: '#A7F3D0', format: 'dot', stroke: false },
        aod: { color: '#8BE8C6', showTime: true, showDate: true },
      };
    case 'pixel-sky':
      return {
        time: { position: 'top', color: '#FDE68A', size: 'md', stroke: false },
        date: { position: 'top', color: '#93C5FD', format: 'dot', stroke: false },
        aod: { color: '#FDE68A', showTime: true, showDate: true },
      };
    default:
      return {};
  }
}

export interface ProceduralWallpaperOptions {
  id?: string;
  overrides?: WallpaperOverrides;
  aiNote?: string;
  duration?: number;
}

/** 把程序化模板实例化为一页真实壁纸：生成缩略图、媒体描述与默认文字样式。 */
export function createProceduralWallpaper<T extends ProceduralTemplateId>(
  templateId: T,
  params: ProceduralParamsMap[T],
  options: ProceduralWallpaperOptions = {},
): Wallpaper {
  const canvas = document.createElement('canvas');
  canvas.width = SCREEN_WIDTH;
  canvas.height = SCREEN_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    renderProceduralFrame(ctx, templateId, params, 0.8);
  }
  const thumbnail = makeThumbnailDataUrl(canvas, SCREEN_WIDTH, SCREEN_HEIGHT);

  const asset: MediaAsset = {
    id: makeId('asset'),
    name: buildProceduralName(templateId, params),
    kind: 'procedural',
    mime: 'application/x-bandcraft-procedural',
    // 预估转码后资源体积，用于体积预算条展示。
    size: 180 * 1024,
    url: '',
    width: SCREEN_WIDTH,
    height: SCREEN_HEIGHT,
    duration: options.duration ?? PROCEDURAL_LOOP_SECONDS,
    builtin: false,
  };

  const baseOverrides = createProceduralStyleOverrides(templateId);
  const overrides: WallpaperOverrides = {
    time: { ...baseOverrides.time, ...options.overrides?.time },
    date: { ...baseOverrides.date, ...options.overrides?.date },
    aod: { ...baseOverrides.aod, ...options.overrides?.aod },
  };

  const wallpaper = createWallpaperFromAsset(asset, thumbnail, overrides);
  if (options.id) {
    wallpaper.id = options.id;
  }
  wallpaper.procedural = { templateId, params, duration: options.duration };
  if (options.aiNote) {
    wallpaper.aiNote = options.aiNote;
  }
  return wallpaper;
}
