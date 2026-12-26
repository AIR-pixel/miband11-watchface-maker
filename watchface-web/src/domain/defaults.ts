import { DEFAULT_TRIM_LIMIT } from './constants';
import { defaultCrop } from './crop';
import type {
  AodConfig,
  DateStyle,
  MediaAsset,
  TimeStyle,
  Wallpaper,
} from './types';

export function makeId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createDefaultTimeStyle(): TimeStyle {
  return {
    enabled: true,
    position: 'top',
    color: '#FFFFFF',
    size: 'md',
    showSeconds: false,
    stroke: false,
  };
}

export function createDefaultDateStyle(): DateStyle {
  return {
    enabled: true,
    position: 'top',
    color: '#FFE8CF',
    format: 'dot',
    stroke: false,
  };
}

export function createDefaultAod(): AodConfig {
  return {
    enabled: true,
    showTime: true,
    showDate: true,
    color: '#F3EFE7',
    timeY: 200,
    dateY: 300,
    bgMode: 'none',
  };
}

export interface WallpaperOverrides {
  time?: Partial<TimeStyle>;
  date?: Partial<DateStyle>;
  aod?: Partial<AodConfig>;
}

export function createWallpaperFromAsset(
  asset: MediaAsset,
  thumbnail: string,
  overrides: WallpaperOverrides = {},
): Wallpaper {
  const duration = asset.duration ?? 0;
  const trimDuration =
    asset.kind === 'image' || asset.kind === 'procedural'
      ? 0
      : Math.max(0.1, Math.min(duration, DEFAULT_TRIM_LIMIT));

  return {
    id: makeId('wp'),
    asset,
    crop: defaultCrop(asset.width, asset.height),
    trimStart: 0,
    trimDuration,
    style: {
      time: { ...createDefaultTimeStyle(), ...overrides.time },
      date: { ...createDefaultDateStyle(), ...overrides.date },
    },
    aod: { ...createDefaultAod(), ...overrides.aod },
    thumbnail,
  };
}
