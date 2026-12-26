const THUMB_W = 96;
const THUMB_H = 192;

/** 把源素材（或其裁剪区域）以 contain 方式画成一张 1:2 的缩略图 data URL。 */
export function makeThumbnailDataUrl(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  sx = 0,
  sy = 0,
  sw = srcW,
  sh = srcH,
): string {
  const canvas = document.createElement('canvas');
  canvas.width = THUMB_W;
  canvas.height = THUMB_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#0D100F';
  ctx.fillRect(0, 0, THUMB_W, THUMB_H);

  const safeW = Math.max(1, sw);
  const safeH = Math.max(1, sh);
  const scale = Math.min(THUMB_W / safeW, THUMB_H / safeH);
  const dw = safeW * scale;
  const dh = safeH * scale;
  const dx = (THUMB_W - dw) / 2;
  const dy = (THUMB_H - dh) / 2;

  try {
    ctx.drawImage(source, sx, sy, safeW, safeH, dx, dy, dw, dh);
  } catch {
    // 源帧尚未就绪时返回底色缩略图即可
  }

  return canvas.toDataURL('image/webp', 0.82);
}

/** 视频缩略图抓取失败时的兜底占位图。 */
export function makeVideoPlaceholderThumbnail(): string {
  const canvas = document.createElement('canvas');
  canvas.width = THUMB_W;
  canvas.height = THUMB_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const bg = ctx.createLinearGradient(0, 0, THUMB_W, THUMB_H);
  bg.addColorStop(0, '#26302C');
  bg.addColorStop(1, '#111514');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, THUMB_W, THUMB_H);

  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.beginPath();
  ctx.moveTo(40, 82);
  ctx.lineTo(64, 96);
  ctx.lineTo(40, 110);
  ctx.closePath();
  ctx.fill();

  return canvas.toDataURL('image/webp', 0.82);
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [meta, base64] = dataUrl.split(',');
  const mime = /data:([^;]+)/.exec(meta)?.[1] ?? 'application/octet-stream';
  const binary = atob(base64 ?? '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}
