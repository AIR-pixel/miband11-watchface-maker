import { useMemo } from 'react';
import { AlertTriangle, HardDrive } from 'lucide-react';
import { FIXED_OVERHEAD_BYTES, SEGMENT_COLORS } from '../domain/constants';
import {
  estimateWallpaperBytes,
  formatBytes,
  formatMegabytes,
  summarizeStorage,
  type BudgetStatus,
} from '../domain/size';
import { useWorkshop } from '../state/WorkshopContext';

const STATUS_LABELS: Record<BudgetStatus, string> = {
  ok: '预算充足',
  near: '接近上限',
  over: '超出预算',
};

export function StorageMeter() {
  const { state } = useWorkshop();
  const summary = useMemo(() => summarizeStorage(state.wallpapers), [state.wallpapers]);

  const segments = state.wallpapers
    .map((wallpaper, index) => ({
      id: wallpaper.id,
      name: wallpaper.asset.name,
      bytes: estimateWallpaperBytes(wallpaper),
      color: SEGMENT_COLORS[index % SEGMENT_COLORS.length],
    }))
    .filter((segment) => segment.bytes > 0);

  const budget = summary.budgetBytes;
  const hasDynamic = state.wallpapers.some(
    (wallpaper) => wallpaper.asset.kind === 'gif' || wallpaper.asset.kind === 'video',
  );

  return (
    <footer className={`storage-card status-${summary.status}`} aria-label="预估体积预算">
      <div className="storage-top">
        <div className="storage-heading">
          <span className="storage-icon" aria-hidden="true">
            <HardDrive size={16} />
          </span>
          <div>
            <strong>预估体积</strong>
            <span>
              目标预算 ≤ {formatMegabytes(summary.budgetBytes)} · 含 <b>431 KB</b> 固定预览开销
            </span>
          </div>
        </div>

        <div className="storage-numbers">
          <span className="storage-usage">{formatMegabytes(summary.totalBytes)}</span>
          <span className="storage-budget">/ {formatMegabytes(summary.budgetBytes)}</span>
          <span className={`storage-pill pill-${summary.status}`}>
            <i aria-hidden="true" />
            {STATUS_LABELS[summary.status]} · {summary.percent}%
          </span>
        </div>
      </div>

      <div
        className={`storage-bar ${summary.status === 'over' ? 'is-over' : ''}`}
        role="progressbar"
        aria-label="预估体积占目标预算比例"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, summary.percent)}
        aria-valuetext={`${formatMegabytes(summary.totalBytes)}，占预算 ${summary.percent}%`}
      >
        <div
          className="storage-seg storage-seg-base"
          style={{ width: `${(FIXED_OVERHEAD_BYTES / budget) * 100}%` }}
          title={`固定预览开销 ${formatBytes(FIXED_OVERHEAD_BYTES)}`}
        />
        {segments.map((segment) => (
          <div
            key={segment.id}
            className="storage-seg"
            style={{
              width: `${(segment.bytes / budget) * 100}%`,
              backgroundColor: segment.color,
            }}
            title={`${segment.name} · 预估 ${formatBytes(segment.bytes)}`}
          />
        ))}
        {summary.status === 'over' && <div className="storage-overflow" aria-hidden="true" />}
        {state.wallpapers.length === 0 && (
          <div className="storage-empty-overlay">等待添加壁纸</div>
        )}
      </div>

      <div className="storage-legend">
        <span>
          <i className="legend-dot dot-base" aria-hidden="true" />
          固定预览开销 {formatBytes(summary.baseBytes)}
        </span>
        <span>
          <i className="legend-dot dot-assets" aria-hidden="true" />
          壁纸素材 {formatBytes(summary.assetsBytes)}
        </span>
        {summary.status === 'over' ? (
          <span className="legend-over">
            <AlertTriangle size={12} aria-hidden="true" />
            超出 {formatBytes(summary.overflowBytes)}
          </span>
        ) : (
          <span>
            <i className="legend-dot dot-remain" aria-hidden="true" />
            剩余 {formatBytes(summary.remainingBytes)}
          </span>
        )}
        <span className="legend-note">
          预估 = 431 KB + 各壁纸转码后估算
          {hasDynamic ? '（GIF / 视频按估算帧数 × 单帧转码估算字节）' : ''}
        </span>
      </div>
    </footer>
  );
}
