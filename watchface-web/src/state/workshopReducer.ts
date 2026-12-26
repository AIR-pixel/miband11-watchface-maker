import {
  MAX_TRIM_DURATION,
  MIN_TRIM_DURATION,
} from '../domain/constants';
import {
  createBuiltinWallpapers,
} from '../media/builtin';
import type { LayoutSuggestion } from '../media/layoutEngine';
import {
  createDefaultAod,
  createDefaultDateStyle,
  createDefaultTimeStyle,
} from '../domain/defaults';
import { defaultCrop } from '../domain/crop';
import type {
  AodConfig,
  CropRect,
  DateStyle,
  PreviewMode,
  TimeStyle,
  Wallpaper,
} from '../domain/types';
import { restoreWallpapersFromPrefs } from './prefs';

export interface WorkshopState {
  wallpapers: Wallpaper[];
  activeId: string | null;
  previewMode: PreviewMode;
  aodMasterEnabled: boolean;
}

export type WorkshopAction =
  | { type: 'addWallpapers'; wallpapers: Wallpaper[] }
  | { type: 'selectWallpaper'; id: string }
  | { type: 'removeWallpaper'; id: string }
  | { type: 'moveWallpaper'; fromId: string; toId: string }
  | { type: 'updateCrop'; id: string; crop: CropRect }
  | { type: 'resetCrop'; id: string }
  | { type: 'updateTrim'; id: string; trimStart: number; trimDuration: number }
  | { type: 'updateTime'; id: string; patch: Partial<TimeStyle> }
  | { type: 'updateDate'; id: string; patch: Partial<DateStyle> }
  | { type: 'updateAod'; id: string; patch: Partial<AodConfig> }
  | { type: 'applyLayout'; id: string; suggestion: LayoutSuggestion }
  | { type: 'resetStyle'; id: string }
  | { type: 'setPreviewMode'; mode: PreviewMode }
  | { type: 'setAodMaster'; enabled: boolean };

let cachedInitialState: WorkshopState | null = null;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function createInitialState(): WorkshopState {
  if (cachedInitialState) return cachedInitialState;

  const builtinWallpapers = createBuiltinWallpapers();
  const restored = restoreWallpapersFromPrefs(builtinWallpapers);
  cachedInitialState = {
    wallpapers: restored.wallpapers,
    activeId: restored.activeId,
    previewMode: 'main',
    aodMasterEnabled: true,
  };
  return cachedInitialState;
}

function updateWallpaper(
  state: WorkshopState,
  id: string,
  updater: (wallpaper: Wallpaper) => Wallpaper,
): WorkshopState {
  let changed = false;
  const wallpapers = state.wallpapers.map((wallpaper) => {
    if (wallpaper.id !== id) return wallpaper;
    changed = true;
    return updater(wallpaper);
  });
  return changed ? { ...state, wallpapers } : state;
}

export function workshopReducer(state: WorkshopState, action: WorkshopAction): WorkshopState {
  switch (action.type) {
    case 'addWallpapers': {
      if (!action.wallpapers.length) return state;
      const wallpapers = [...state.wallpapers, ...action.wallpapers];
      return {
        ...state,
        wallpapers,
        activeId: action.wallpapers[action.wallpapers.length - 1].id,
      };
    }

    case 'selectWallpaper': {
      if (state.activeId === action.id) return state;
      if (!state.wallpapers.some((item) => item.id === action.id)) return state;
      return { ...state, activeId: action.id };
    }

    case 'removeWallpaper': {
      const index = state.wallpapers.findIndex((item) => item.id === action.id);
      if (index < 0) return state;
      const wallpapers = state.wallpapers.filter((item) => item.id !== action.id);
      let activeId = state.activeId;
      if (state.activeId === action.id) {
        const fallback = wallpapers[index] ?? wallpapers[index - 1] ?? null;
        activeId = fallback?.id ?? null;
      }
      return { ...state, wallpapers, activeId };
    }

    case 'moveWallpaper': {
      const fromIndex = state.wallpapers.findIndex((item) => item.id === action.fromId);
      const toIndex = state.wallpapers.findIndex((item) => item.id === action.toId);
      if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return state;
      const wallpapers = [...state.wallpapers];
      const [moved] = wallpapers.splice(fromIndex, 1);
      wallpapers.splice(toIndex, 0, moved);
      return { ...state, wallpapers };
    }

    case 'updateCrop': {
      return updateWallpaper(state, action.id, (wallpaper) => ({
        ...wallpaper,
        crop: action.crop,
        aiNote: undefined,
      }));
    }

    case 'resetCrop': {
      return updateWallpaper(state, action.id, (wallpaper) => ({
        ...wallpaper,
        crop: defaultCrop(wallpaper.asset.width, wallpaper.asset.height),
        aiNote: undefined,
      }));
    }

    case 'updateTrim': {
      return updateWallpaper(state, action.id, (wallpaper) => {
        const total = wallpaper.asset.duration ?? 0;
        if (total <= 0) return wallpaper;
        const minDuration = Math.min(MIN_TRIM_DURATION, total);
        const trimDuration = clamp(
          action.trimDuration,
          minDuration,
          Math.min(total, MAX_TRIM_DURATION),
        );
        const trimStart = clamp(action.trimStart, 0, Math.max(0, total - trimDuration));
        return { ...wallpaper, trimStart, trimDuration, aiNote: undefined };
      });
    }

    case 'updateTime': {
      return updateWallpaper(state, action.id, (wallpaper) => ({
        ...wallpaper,
        aiNote: undefined,
        style: { ...wallpaper.style, time: { ...wallpaper.style.time, ...action.patch } },
      }));
    }

    case 'updateDate': {
      return updateWallpaper(state, action.id, (wallpaper) => ({
        ...wallpaper,
        aiNote: undefined,
        style: { ...wallpaper.style, date: { ...wallpaper.style.date, ...action.patch } },
      }));
    }

    case 'updateAod': {
      return updateWallpaper(state, action.id, (wallpaper) => ({
        ...wallpaper,
        aod: { ...wallpaper.aod, ...action.patch },
      }));
    }

    case 'applyLayout': {
      const { suggestion } = action;
      return updateWallpaper(state, action.id, (wallpaper) => ({
        ...wallpaper,
        style: {
          time: {
            ...wallpaper.style.time,
            position: suggestion.position,
            color: suggestion.timeColor,
            stroke: suggestion.needsStroke,
          },
          date: {
            ...wallpaper.style.date,
            position: suggestion.position,
            color: suggestion.dateColor,
            stroke: suggestion.needsStroke,
          },
        },
        aod: { ...wallpaper.aod, color: suggestion.aodColor },
        aiNote: suggestion.explanation,
      }));
    }

    case 'resetStyle': {
      return updateWallpaper(state, action.id, (wallpaper) => ({
        ...wallpaper,
        aiNote: undefined,
        style: {
          time: createDefaultTimeStyle(),
          date: createDefaultDateStyle(),
        },
        aod: createDefaultAod(),
      }));
    }

    case 'setPreviewMode': {
      if (state.previewMode === action.mode) return state;
      return { ...state, previewMode: action.mode };
    }

    case 'setAodMaster': {
      if (state.aodMasterEnabled === action.enabled) return state;
      return { ...state, aodMasterEnabled: action.enabled };
    }

    default:
      return state;
  }
}
