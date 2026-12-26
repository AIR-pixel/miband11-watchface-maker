import type {
  AodConfig,
  DateStyle,
  ProceduralParams,
  ProceduralParamsMap,
  ProceduralTemplateId,
  TimeStyle,
  Wallpaper,
} from '../domain/types';
import {
  normalizeProceduralParams,
} from '../procedural/templates';
import { createProceduralWallpaper } from '../procedural/wallpapers';

const STORAGE_KEY = 'bandcraft.prefs.v2';

interface SavedStyle {
  time?: Partial<TimeStyle>;
  date?: Partial<DateStyle>;
  aod?: Partial<AodConfig>;
  aiNote?: string;
}

interface SavedProceduralWallpaper {
  id: string;
  templateId: ProceduralTemplateId;
  params: ProceduralParams;
  style?: SavedStyle;
  duration?: number;
}

interface PersistedPrefs {
  version: 2;
  styles: Record<string, SavedStyle>;
  templateParams: Partial<Record<ProceduralTemplateId, ProceduralParams>>;
  proceduralWallpapers: SavedProceduralWallpaper[];
  activeKey: string | null;
}

function emptyPrefs(): PersistedPrefs {
  return {
    version: 2,
    styles: {},
    templateParams: {},
    proceduralWallpapers: [],
    activeKey: null,
  };
}

function readPrefs(): PersistedPrefs {
  if (typeof window === 'undefined') return emptyPrefs();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyPrefs();
    const parsed = JSON.parse(raw) as Partial<PersistedPrefs> | null;
    if (!parsed || typeof parsed !== 'object') return emptyPrefs();
    return {
      version: 2,
      styles: parsed.styles && typeof parsed.styles === 'object' ? parsed.styles : {},
      templateParams:
        parsed.templateParams && typeof parsed.templateParams === 'object'
          ? parsed.templateParams
          : {},
      proceduralWallpapers: Array.isArray(parsed.proceduralWallpapers)
        ? parsed.proceduralWallpapers.filter(
            (item): item is SavedProceduralWallpaper =>
              Boolean(item) &&
              typeof item === 'object' &&
              typeof (item as SavedProceduralWallpaper).id === 'string' &&
              typeof (item as SavedProceduralWallpaper).templateId === 'string',
          )
        : [],
      activeKey: typeof parsed.activeKey === 'string' ? parsed.activeKey : null,
    };
  } catch {
    return emptyPrefs();
  }
}

function writePrefs(prefs: PersistedPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // 隐私模式或配额不足时静默降级，不影响主流程。
  }
}

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function sanitizeTime(base: TimeStyle, saved: unknown): TimeStyle {
  const raw = saved && typeof saved === 'object' ? (saved as Partial<TimeStyle>) : null;
  if (!raw) return base;
  return {
    ...base,
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : base.enabled,
    position:
      raw.position === 'top' || raw.position === 'center' || raw.position === 'bottom'
        ? raw.position
        : base.position,
    color: typeof raw.color === 'string' && HEX_COLOR.test(raw.color) ? raw.color : base.color,
    size: raw.size === 'sm' || raw.size === 'md' || raw.size === 'lg' ? raw.size : base.size,
    showSeconds: typeof raw.showSeconds === 'boolean' ? raw.showSeconds : base.showSeconds,
    stroke: typeof raw.stroke === 'boolean' ? raw.stroke : Boolean(base.stroke),
  };
}

function sanitizeDate(base: DateStyle, saved: unknown): DateStyle {
  const raw = saved && typeof saved === 'object' ? (saved as Partial<DateStyle>) : null;
  if (!raw) return base;
  return {
    ...base,
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : base.enabled,
    position:
      raw.position === 'top' || raw.position === 'center' || raw.position === 'bottom'
        ? raw.position
        : base.position,
    color: typeof raw.color === 'string' && HEX_COLOR.test(raw.color) ? raw.color : base.color,
    format:
      raw.format === 'dot' || raw.format === 'dot-week' || raw.format === 'slash'
        ? raw.format
        : base.format,
    stroke: typeof raw.stroke === 'boolean' ? raw.stroke : Boolean(base.stroke),
  };
}

function sanitizeAod(base: AodConfig, saved: unknown): AodConfig {
  const raw = saved && typeof saved === 'object' ? (saved as Partial<AodConfig>) : null;
  if (!raw) return base;
  return {
    ...base,
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : base.enabled,
    showTime: typeof raw.showTime === 'boolean' ? raw.showTime : base.showTime,
    showDate: typeof raw.showDate === 'boolean' ? raw.showDate : base.showDate,
    color: typeof raw.color === 'string' && HEX_COLOR.test(raw.color) ? raw.color : base.color,
    timeY:
      typeof raw.timeY === 'number' && Number.isFinite(raw.timeY)
        ? Math.max(0, Math.min(460, Math.round(raw.timeY)))
        : base.timeY,
    dateY:
      typeof raw.dateY === 'number' && Number.isFinite(raw.dateY)
        ? Math.max(0, Math.min(480, Math.round(raw.dateY)))
        : base.dateY,
    bgMode: raw.bgMode === 'black' ? 'black' : base.bgMode,
  };
}

export function wallpaperPrefsKey(wallpaper: Wallpaper): string {
  if (wallpaper.asset.builtin) return `builtin:${wallpaper.asset.name}`;
  return wallpaper.id;
}

function applySavedStyle(wallpaper: Wallpaper, saved: SavedStyle | undefined): Wallpaper {
  if (!saved) return wallpaper;
  return {
    ...wallpaper,
    style: {
      time: sanitizeTime(wallpaper.style.time, saved.time),
      date: sanitizeDate(wallpaper.style.date, saved.date),
    },
    aod: sanitizeAod(wallpaper.aod, saved.aod),
    aiNote: typeof saved.aiNote === 'string' && saved.aiNote ? saved.aiNote : wallpaper.aiNote,
  };
}

export function restoreWallpapersFromPrefs(builtinWallpapers: Wallpaper[]): {
  wallpapers: Wallpaper[];
  activeId: string | null;
} {
  const prefs = readPrefs();

  const builtin = builtinWallpapers.map((wallpaper) =>
    applySavedStyle(wallpaper, prefs.styles[wallpaperPrefsKey(wallpaper)]),
  );

  const procedural: Wallpaper[] = [];
  for (const saved of prefs.proceduralWallpapers) {
    try {
      const templateId = saved.templateId;
      if (
        templateId !== 'countdown' &&
        templateId !== 'pomodoro' &&
        templateId !== 'aurora' &&
        templateId !== 'pixel-sky'
      ) {
        continue;
      }
      const params = normalizeProceduralParams(templateId, saved.params);
      const duration =
        typeof saved.duration === 'number' && Number.isFinite(saved.duration)
          ? Math.max(1, Math.min(30, saved.duration))
          : undefined;
      const wallpaper = createProceduralWallpaper(templateId, params, {
        id: saved.id,
        duration,
      });
      procedural.push(applySavedStyle(wallpaper, saved.style));
    } catch {
      // 忽略损坏的持久化条目，保证首屏可用。
    }
  }

  const wallpapers = [...builtin, ...procedural];
  let activeId = wallpapers[0]?.id ?? null;
  if (prefs.activeKey) {
    const matched = wallpapers.find((item) => wallpaperPrefsKey(item) === prefs.activeKey);
    if (matched) activeId = matched.id;
  }
  return { wallpapers, activeId };
}

export function persistWorkshopState(state: {
  wallpapers: Wallpaper[];
  activeId: string | null;
}): void {
  const prefs = readPrefs();

  for (const wallpaper of state.wallpapers) {
    const isPersistent = wallpaper.asset.builtin || wallpaper.asset.kind === 'procedural';
    if (!isPersistent) continue;
    prefs.styles[wallpaperPrefsKey(wallpaper)] = {
      time: wallpaper.style.time,
      date: wallpaper.style.date,
      aod: wallpaper.aod,
      aiNote: wallpaper.aiNote,
    };
  }

  prefs.proceduralWallpapers = state.wallpapers
    .filter((wallpaper) => wallpaper.asset.kind === 'procedural' && wallpaper.procedural)
    .map((wallpaper) => ({
      id: wallpaper.id,
      templateId: wallpaper.procedural!.templateId,
      params: wallpaper.procedural!.params,
      duration: wallpaper.procedural!.duration,
      style: {
        time: wallpaper.style.time,
        date: wallpaper.style.date,
        aod: wallpaper.aod,
        aiNote: wallpaper.aiNote,
      },
    }));

  const active = state.wallpapers.find((item) => item.id === state.activeId);
  prefs.activeKey = active ? wallpaperPrefsKey(active) : null;

  writePrefs(prefs);
}

export function loadTemplateParams<T extends ProceduralTemplateId>(
  templateId: T,
): ProceduralParamsMap[T] {
  const prefs = readPrefs();
  return normalizeProceduralParams(templateId, prefs.templateParams[templateId]);
}

export function saveTemplateParams<T extends ProceduralTemplateId>(
  templateId: T,
  params: ProceduralParamsMap[T],
): void {
  const prefs = readPrefs();
  prefs.templateParams[templateId] = params;
  writePrefs(prefs);
}
