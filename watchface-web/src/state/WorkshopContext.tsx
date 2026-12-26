import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  type Dispatch,
  type ReactNode,
} from 'react';
import type { PreviewMode, Wallpaper } from '../domain/types';
import { evictMedia } from '../media/mediaCache';
import { persistWorkshopState } from './prefs';
import {
  createInitialState,
  workshopReducer,
  type WorkshopAction,
  type WorkshopState,
} from './workshopReducer';

interface WorkshopContextValue {
  state: WorkshopState;
  active: Wallpaper | null;
  dispatch: Dispatch<WorkshopAction>;
  selectWallpaper: (id: string) => void;
  removeWallpaper: (id: string) => void;
  moveWallpaper: (fromId: string, toId: string) => void;
  setPreviewMode: (mode: PreviewMode) => void;
  cycleWallpaper: (direction?: 1 | -1) => Wallpaper | null;
}

const WorkshopContext = createContext<WorkshopContextValue | null>(null);

export function WorkshopProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(workshopReducer, undefined, createInitialState);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      persistWorkshopState(state);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [state]);

  const active = useMemo(
    () => state.wallpapers.find((item) => item.id === state.activeId) ?? null,
    [state.wallpapers, state.activeId],
  );

  const selectWallpaper = useCallback((id: string) => {
    dispatch({ type: 'selectWallpaper', id });
  }, []);

  const removeWallpaper = useCallback(
    (id: string) => {
      const target = state.wallpapers.find((item) => item.id === id);
      dispatch({ type: 'removeWallpaper', id });
      if (target) {
        evictMedia(target.asset.url);
      }
    },
    [state.wallpapers],
  );

  const moveWallpaper = useCallback((fromId: string, toId: string) => {
    dispatch({ type: 'moveWallpaper', fromId, toId });
  }, []);

  const setPreviewMode = useCallback((mode: PreviewMode) => {
    dispatch({ type: 'setPreviewMode', mode });
  }, []);

  const cycleWallpaper = useCallback(
    (direction: 1 | -1 = 1): Wallpaper | null => {
      const { wallpapers, activeId } = state;
      if (wallpapers.length === 0) return null;
      const index = wallpapers.findIndex((item) => item.id === activeId);
      const nextIndex = (Math.max(0, index) + direction + wallpapers.length) % wallpapers.length;
      const next = wallpapers[nextIndex];
      dispatch({ type: 'selectWallpaper', id: next.id });
      return next;
    },
    [state],
  );

  const value = useMemo<WorkshopContextValue>(
    () => ({
      state,
      active,
      dispatch,
      selectWallpaper,
      removeWallpaper,
      moveWallpaper,
      setPreviewMode,
      cycleWallpaper,
    }),
    [
      state,
      active,
      selectWallpaper,
      removeWallpaper,
      moveWallpaper,
      setPreviewMode,
      cycleWallpaper,
    ],
  );

  return <WorkshopContext.Provider value={value}>{children}</WorkshopContext.Provider>;
}

export function useWorkshop(): WorkshopContextValue {
  const context = useContext(WorkshopContext);
  if (!context) {
    throw new Error('useWorkshop 必须在 WorkshopProvider 内使用');
  }
  return context;
}
