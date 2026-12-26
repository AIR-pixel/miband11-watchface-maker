import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Film,
  GripVertical,
  Image as ImageIcon,
  Layers,
  LoaderCircle,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { KIND_LABELS, KIND_SHORT_LABELS } from '../domain/constants';
import { estimateWallpaperBytes, formatBytes } from '../domain/size';
import type { AssetKind } from '../domain/types';
import { getProceduralTemplateInfo } from '../procedural/templates';
import { useToast } from '../state/ToastContext';
import { useWorkshop } from '../state/WorkshopContext';

interface WallpaperRailProps {
  onPick: () => void;
  importing: boolean;
  onOpenWorkshop: () => void;
}

function stripExtension(name: string): string {
  return name.replace(/\.[^./\\]+$/, '');
}

function KindIcon({ kind, size = 12 }: { kind: AssetKind; size?: number }) {
  if (kind === 'gif') return <Film size={size} aria-hidden="true" />;
  if (kind === 'video') return <Clapperboard size={size} aria-hidden="true" />;
  if (kind === 'procedural') return <Sparkles size={size} aria-hidden="true" />;
  return <ImageIcon size={size} aria-hidden="true" />;
}

export function WallpaperRail({ onPick, importing, onOpenWorkshop }: WallpaperRailProps) {
  const {
    state,
    active,
    selectWallpaper,
    removeWallpaper,
    moveWallpaper,
  } = useWorkshop();
  const { notify } = useToast();
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const draggingIdRef = useRef<string | null>(null);
  const cardRefs = useRef(new Map<string, HTMLDivElement>());
  const railRef = useRef<HTMLDivElement | null>(null);

  const activeId = active?.id ?? null;
  useEffect(() => {
    if (!activeId) return;
    const rail = railRef.current;
    const element = cardRefs.current.get(activeId);
    if (!rail || !element) return;

    // 只做轨道内部的横向滚动，避免在窄屏/纵向堆叠布局下把整页带走。
    const railRect = rail.getBoundingClientRect();
    const elementRect = element.getBoundingClientRect();
    if (elementRect.left >= railRect.left + 4 && elementRect.right <= railRect.right - 4) {
      return;
    }
    const elementLeftInRail = elementRect.left - railRect.left + rail.scrollLeft;
    const target = elementLeftInRail - (rail.clientWidth - elementRect.width) / 2;
    const maxScroll = Math.max(0, rail.scrollWidth - rail.clientWidth);
    rail.scrollTo({
      left: Math.max(0, Math.min(maxScroll, target)),
      behavior: 'smooth',
    });
  }, [activeId]);

  const handleDragStart = (event: DragEvent<HTMLDivElement>, id: string) => {
    draggingIdRef.current = id;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', id);
    setDraggingId(id);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>, id: string) => {
    const sourceId = draggingIdRef.current;
    if (!sourceId || sourceId === id) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (overId !== id) setOverId(id);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>, id: string) => {
    event.preventDefault();
    const sourceId = draggingIdRef.current || event.dataTransfer.getData('text/plain');
    if (sourceId && sourceId !== id) {
      moveWallpaper(sourceId, id);
    }
    draggingIdRef.current = null;
    setDraggingId(null);
    setOverId(null);
  };

  const handleDragEnd = () => {
    draggingIdRef.current = null;
    setDraggingId(null);
    setOverId(null);
  };

  const handleKeySelect = (event: KeyboardEvent<HTMLDivElement>, id: string) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      selectWallpaper(id);
    }
  };

  const handleDelete = (id: string, name: string) => {
    removeWallpaper(id);
    notify(`已移除「${stripExtension(name)}」`, 'info');
  };

  return (
    <section className="rail-card" aria-label="壁纸序列">
      <div className="rail-head">
        <div className="rail-title">
          <span className="rail-icon" aria-hidden="true">
            <Layers size={15} />
          </span>
          <h2>壁纸序列</h2>
          <span className="count-pill">{state.wallpapers.length}</span>
          <span className="rail-tip">拖动卡片排序 · 点击切换编辑</span>
        </div>
        <div className="rail-head-actions">
          <button type="button" className="btn btn-soft btn-sm" onClick={onOpenWorkshop}>
            <Sparkles size={15} aria-hidden="true" />
            程序化工坊
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onPick} disabled={importing}>
            {importing ? (
              <LoaderCircle size={15} className="spin" aria-hidden="true" />
            ) : (
              <Plus size={15} aria-hidden="true" />
            )}
            {importing ? '解析中…' : '添加素材'}
          </button>
        </div>
      </div>

      <div className="rail-scroll" ref={railRef}>
        {state.wallpapers.map((wallpaper, index) => {
          const isActive = wallpaper.id === active?.id;
          const kind = wallpaper.asset.kind;
          const classes = [
            'wallpaper-card',
            isActive ? 'is-active' : '',
            draggingId === wallpaper.id ? 'is-dragging' : '',
            overId === wallpaper.id ? 'is-drop-target' : '',
          ]
            .filter(Boolean)
            .join(' ');

          return (
            <div
              key={wallpaper.id}
              ref={(element) => {
                if (element) cardRefs.current.set(wallpaper.id, element);
                else cardRefs.current.delete(wallpaper.id);
              }}
              className={classes}
              role="button"
              tabIndex={0}
              aria-current={isActive}
              aria-label={`第 ${index + 1} 张壁纸 ${stripExtension(wallpaper.asset.name)}`}
              draggable
              onClick={() => selectWallpaper(wallpaper.id)}
              onKeyDown={(event) => handleKeySelect(event, wallpaper.id)}
              onDragStart={(event) => handleDragStart(event, wallpaper.id)}
              onDragOver={(event) => handleDragOver(event, wallpaper.id)}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setOverId((current) => (current === wallpaper.id ? null : current));
                }
              }}
              onDrop={(event) => handleDrop(event, wallpaper.id)}
              onDragEnd={handleDragEnd}
            >
              <div className="wp-thumb">
                <img src={wallpaper.thumbnail} alt="" draggable={false} />
                <span className="wp-order">{String(index + 1).padStart(2, '0')}</span>
                <span className={`wp-kind kind-${kind}`}>
                  <KindIcon kind={kind} />
                  {KIND_SHORT_LABELS[kind]}
                </span>
              </div>

              <div className="wp-info">
                <div className="wp-name" title={wallpaper.asset.name}>
                  {stripExtension(wallpaper.asset.name)}
                </div>
                <div className="wp-meta">
                  {KIND_LABELS[kind]} · {formatBytes(estimateWallpaperBytes(wallpaper))}
                </div>
                <div className="wp-sub">
                  {kind === 'image'
                    ? `${wallpaper.asset.width} × ${wallpaper.asset.height}`
                    : kind === 'procedural'
                      ? `${
                          wallpaper.procedural
                            ? getProceduralTemplateInfo(wallpaper.procedural.templateId).name
                            : '程序化模板'
                        } · 212 × 520`
                      : `${wallpaper.trimStart.toFixed(1)}s 起 · 取 ${wallpaper.trimDuration.toFixed(1)}s`}
                </div>

                <div className="wp-actions">
                  <button
                    type="button"
                    className="wp-action"
                    disabled={index === 0}
                    aria-label="前移一位"
                    title="前移一位"
                    onClick={(event) => {
                      event.stopPropagation();
                      const target = state.wallpapers[index - 1];
                      if (target) moveWallpaper(wallpaper.id, target.id);
                    }}
                  >
                    <ChevronLeft size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="wp-action"
                    disabled={index === state.wallpapers.length - 1}
                    aria-label="后移一位"
                    title="后移一位"
                    onClick={(event) => {
                      event.stopPropagation();
                      const target = state.wallpapers[index + 1];
                      if (target) moveWallpaper(wallpaper.id, target.id);
                    }}
                  >
                    <ChevronRight size={14} aria-hidden="true" />
                  </button>
                  <span className="wp-grip" title="按住卡片拖动排序" aria-hidden="true">
                    <GripVertical size={13} />
                  </span>
                  <button
                    type="button"
                    className="wp-action wp-delete"
                    aria-label={`删除 ${stripExtension(wallpaper.asset.name)}`}
                    title="删除壁纸"
                    onClick={(event) => {
                      event.stopPropagation();
                      handleDelete(wallpaper.id, wallpaper.asset.name);
                    }}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}

        <button
          type="button"
          className="rail-add"
          onClick={onPick}
          disabled={importing}
          aria-label="添加素材"
        >
          <span className="rail-add-icon">
            {importing ? (
              <LoaderCircle size={18} className="spin" aria-hidden="true" />
            ) : (
              <Plus size={18} aria-hidden="true" />
            )}
          </span>
          <span>{importing ? '本地解析中…' : '拖入 / 点击添加'}</span>
          <em>PNG · GIF · MP4</em>
        </button>
      </div>
    </section>
  );
}
