import { LoaderCircle, UploadCloud } from 'lucide-react';

export function DropOverlay({ importing }: { importing: boolean }) {
  return (
    <div className="drop-overlay" aria-live="polite">
      <div className="drop-overlay-card">
        <span className="drop-overlay-icon">
          {importing ? (
            <LoaderCircle size={30} className="spin" aria-hidden="true" />
          ) : (
            <UploadCloud size={30} aria-hidden="true" />
          )}
        </span>
        <strong>{importing ? '正在本地解析素材…' : '松手导入素材'}</strong>
        <span>
          {importing
            ? 'GIF 与短视频正在逐帧读取，请稍候'
            : 'PNG · JPG · WebP · GIF · MP4 · WebM · MOV'}
        </span>
      </div>
    </div>
  );
}
