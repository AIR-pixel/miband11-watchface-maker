import { createWallpaperFromAsset, makeId, type WallpaperOverrides } from '../domain/defaults';
import type { MediaAsset, Wallpaper } from '../domain/types';
import { dataUrlToBlob, makeThumbnailDataUrl } from './thumbnails';

const ART_W = 424;
const ART_H = 1040;

function mulberry32(seed: number): () => number {
  let value = seed;
  return () => {
    value += 0x6d2b79f5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createArtCanvas(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = ART_W;
  canvas.height = ART_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D 不可用');
  return { canvas, ctx };
}

function addGrain(
  ctx: CanvasRenderingContext2D,
  rng: () => number,
  count: number,
  maxAlpha: number,
): void {
  for (let i = 0; i < count; i += 1) {
    const x = Math.floor(rng() * ART_W);
    const y = Math.floor(rng() * ART_H);
    const light = rng() > 0.45;
    ctx.fillStyle = light
      ? `rgba(255,255,255,${(rng() * maxAlpha).toFixed(3)})`
      : `rgba(0,0,0,${(rng() * maxAlpha * 1.2).toFixed(3)})`;
    ctx.fillRect(x, y, rng() > 0.82 ? 2 : 1, 1);
  }
}

function drawAurora(): HTMLCanvasElement {
  const { canvas, ctx } = createArtCanvas();
  const rng = mulberry32(20261);

  const bg = ctx.createLinearGradient(0, 0, 0, ART_H);
  bg.addColorStop(0, '#030713');
  bg.addColorStop(0.32, '#07182C');
  bg.addColorStop(0.64, '#0A2A33');
  bg.addColorStop(1, '#04100F');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, ART_W, ART_H);

  for (let i = 0; i < 130; i += 1) {
    const x = rng() * ART_W;
    const y = rng() * ART_H * 0.62;
    const radius = 0.35 + rng() * 1.3;
    ctx.globalAlpha = 0.22 + rng() * 0.68;
    ctx.fillStyle = rng() > 0.76 ? '#BDF6FF' : '#FFFFFF';
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  const horizonGlow = ctx.createRadialGradient(
    ART_W * 0.5,
    ART_H * 0.72,
    10,
    ART_W * 0.5,
    ART_H * 0.72,
    ART_W * 0.82,
  );
  horizonGlow.addColorStop(0, 'rgba(82,240,198,0.3)');
  horizonGlow.addColorStop(0.45, 'rgba(52,140,210,0.12)');
  horizonGlow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = horizonGlow;
  ctx.fillRect(0, 0, ART_W, ART_H);

  const ribbons = [
    {
      y: 318,
      amp: 70,
      height: 200,
      shift: 0,
      blur: 20,
      colors: ['rgba(77,240,194,0)', 'rgba(77,240,194,0.52)', 'rgba(86,124,255,0)'],
    },
    {
      y: 250,
      amp: 84,
      height: 156,
      shift: 110,
      blur: 11,
      colors: ['rgba(120,255,214,0)', 'rgba(120,255,214,0.42)', 'rgba(104,92,255,0)'],
    },
    {
      y: 392,
      amp: 52,
      height: 178,
      shift: -70,
      blur: 26,
      colors: ['rgba(86,124,255,0)', 'rgba(86,124,255,0.34)', 'rgba(77,240,194,0)'],
    },
  ];

  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (const ribbon of ribbons) {
    ctx.save();
    ctx.filter = `blur(${ribbon.blur}px)`;
    const grad = ctx.createLinearGradient(0, ribbon.y - 90, 0, ribbon.y + ribbon.height + 70);
    grad.addColorStop(0, ribbon.colors[0]);
    grad.addColorStop(0.42, ribbon.colors[1]);
    grad.addColorStop(1, ribbon.colors[2]);
    ctx.fillStyle = grad;

    const top: Array<[number, number]> = [];
    for (let x = -60; x <= ART_W + 60; x += 20) {
      const t = (x + ribbon.shift) / ART_W;
      const y =
        ribbon.y +
        Math.sin(t * Math.PI * 2.1 + ribbon.shift * 0.013) * ribbon.amp +
        Math.sin(t * Math.PI * 4.3) * ribbon.amp * 0.24;
      top.push([x, y]);
    }

    ctx.beginPath();
    ctx.moveTo(top[0][0], top[0][1]);
    for (const [x, y] of top) ctx.lineTo(x, y);
    for (let i = top.length - 1; i >= 0; i -= 1) {
      const [x, y] = top[i];
      const drop = ribbon.height * (0.72 + 0.28 * Math.sin((x + ribbon.shift) / 95));
      ctx.lineTo(x + 34 * Math.sin((x + ribbon.shift) / 72), y + drop);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.filter = 'blur(1.4px)';
  ctx.strokeStyle = 'rgba(190,255,236,0.56)';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  for (let x = -40; x <= ART_W + 40; x += 8) {
    const t = (x + 20) / ART_W;
    const y = 322 + Math.sin(t * Math.PI * 2.1 + 0.26) * 70 + Math.sin(t * Math.PI * 4.3) * 17;
    if (x === -40) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();

  const horizon = 766;
  const horizonHaze = ctx.createLinearGradient(0, horizon - 130, 0, horizon + 50);
  horizonHaze.addColorStop(0, 'rgba(105,240,210,0)');
  horizonHaze.addColorStop(1, 'rgba(105,240,210,0.2)');
  ctx.fillStyle = horizonHaze;
  ctx.fillRect(0, horizon - 130, ART_W, 180);

  ctx.fillStyle = '#04100F';
  ctx.beginPath();
  ctx.moveTo(0, ART_H);
  ctx.lineTo(0, horizon + 18);
  const ridge: Array<[number, number]> = [
    [52, horizon - 36],
    [110, horizon + 2],
    [178, horizon - 68],
    [250, horizon - 4],
    [312, horizon - 50],
    [372, horizon + 6],
    [424, horizon - 22],
  ];
  for (const [x, y] of ridge) ctx.lineTo(x, y);
  ctx.lineTo(ART_W, ART_H);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#020908';
  ctx.beginPath();
  ctx.moveTo(0, ART_H);
  ctx.lineTo(0, horizon + 84);
  ctx.quadraticCurveTo(ART_W * 0.25, horizon + 40, ART_W * 0.52, horizon + 92);
  ctx.quadraticCurveTo(ART_W * 0.78, horizon + 128, ART_W, horizon + 70);
  ctx.lineTo(ART_W, ART_H);
  ctx.closePath();
  ctx.fill();

  const bottomMist = ctx.createLinearGradient(0, ART_H - 240, 0, ART_H);
  bottomMist.addColorStop(0, 'rgba(4,14,14,0)');
  bottomMist.addColorStop(1, 'rgba(2,8,8,0.86)');
  ctx.fillStyle = bottomMist;
  ctx.fillRect(0, ART_H - 240, ART_W, 240);

  addGrain(ctx, rng, 9000, 0.035);
  return canvas;
}

function drawSunset(): HTMLCanvasElement {
  const { canvas, ctx } = createArtCanvas();
  const rng = mulberry32(77123);

  const bg = ctx.createLinearGradient(0, 0, 0, ART_H);
  bg.addColorStop(0, '#160B2A');
  bg.addColorStop(0.2, '#3A1544');
  bg.addColorStop(0.42, '#7A264F');
  bg.addColorStop(0.6, '#D64A4B');
  bg.addColorStop(0.75, '#FF7845');
  bg.addColorStop(0.9, '#FFB35D');
  bg.addColorStop(1, '#FFDFA5');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, ART_W, ART_H);

  for (let i = 0; i < 46; i += 1) {
    ctx.globalAlpha = 0.2 + rng() * 0.55;
    ctx.fillStyle = '#FFE9D2';
    ctx.beginPath();
    ctx.arc(rng() * ART_W, rng() * ART_H * 0.24, 0.4 + rng() * 1.05, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  const sunX = ART_W * 0.56;
  const sunY = ART_H * 0.58;
  const sunGlow = ctx.createRadialGradient(sunX, sunY, 20, sunX, sunY, 280);
  sunGlow.addColorStop(0, 'rgba(255,238,178,0.62)');
  sunGlow.addColorStop(0.36, 'rgba(255,156,90,0.3)');
  sunGlow.addColorStop(1, 'rgba(255,120,70,0)');
  ctx.fillStyle = sunGlow;
  ctx.fillRect(0, 0, ART_W, ART_H);

  const sun = ctx.createRadialGradient(sunX - 24, sunY - 28, 8, sunX, sunY, 92);
  sun.addColorStop(0, '#FFF9DF');
  sun.addColorStop(0.5, '#FFD477');
  sun.addColorStop(1, '#FF9A4C');
  ctx.fillStyle = sun;
  ctx.beginPath();
  ctx.arc(sunX, sunY, 88, 0, Math.PI * 2);
  ctx.fill();

  // 复古横纹云带切过落日
  const bands: Array<[number, number, number, string]> = [
    [sunY - 30, 22, 0.7, 'rgba(168,52,74,0.55)'],
    [sunY + 2, 14, 0.82, 'rgba(214,74,75,0.62)'],
    [sunY + 26, 18, 0.9, 'rgba(240,104,68,0.6)'],
    [sunY + 52, 12, 0.96, 'rgba(255,140,76,0.56)'],
  ];
  for (const [y, height, widthFactor, color] of bands) {
    const width = ART_W * widthFactor;
    const x = (ART_W - width) / 2 + 16;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, height / 2);
    ctx.fill();
  }

  const drawRidge = (baseY: number, peaks: Array<[number, number]>, fill: string) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(0, ART_H);
    ctx.lineTo(0, baseY);
    for (const [x, y] of peaks) ctx.lineTo(x, y);
    ctx.lineTo(ART_W, baseY);
    ctx.lineTo(ART_W, ART_H);
    ctx.closePath();
    ctx.fill();
  };

  drawRidge(
    748,
    [
      [0, 748],
      [64, 692],
      [122, 726],
      [196, 660],
      [268, 720],
      [330, 676],
      [392, 714],
      [424, 692],
    ],
    'rgba(86,28,72,0.86)',
  );
  drawRidge(
    812,
    [
      [0, 824],
      [80, 762],
      [150, 804],
      [232, 744],
      [300, 792],
      [368, 750],
      [424, 802],
    ],
    '#2B1038',
  );
  drawRidge(
    906,
    [
      [0, 936],
      [90, 874],
      [170, 920],
      [250, 864],
      [335, 916],
      [424, 868],
    ],
    '#110A1B',
  );

  const water = ctx.createLinearGradient(0, 880, 0, ART_H);
  water.addColorStop(0, 'rgba(17,10,27,0)');
  water.addColorStop(0.35, 'rgba(13,8,22,0.72)');
  water.addColorStop(1, '#07040E');
  ctx.fillStyle = water;
  ctx.fillRect(0, 880, ART_W, ART_H - 880);

  for (let i = 0; i < 13; i += 1) {
    const y = 910 + i * 9.5;
    const width = (152 - i * 9) * (0.7 + rng() * 0.35);
    const alpha = Math.max(0.05, 0.5 - i * 0.035);
    ctx.fillStyle = `rgba(255,${186 + Math.floor(rng() * 30)},${104 + Math.floor(rng() * 30)},${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.roundRect(sunX - width / 2 + (rng() - 0.5) * 28, y, width, 3.2, 2);
    ctx.fill();
  }

  const bottom = ctx.createLinearGradient(0, ART_H - 150, 0, ART_H);
  bottom.addColorStop(0, 'rgba(5,3,11,0)');
  bottom.addColorStop(1, 'rgba(5,3,11,0.85)');
  ctx.fillStyle = bottom;
  ctx.fillRect(0, ART_H - 150, ART_W, 150);

  addGrain(ctx, rng, 9000, 0.04);
  return canvas;
}

function drawMint(): HTMLCanvasElement {
  const { canvas, ctx } = createArtCanvas();
  const rng = mulberry32(9907);

  const bg = ctx.createLinearGradient(0, 0, 0, ART_H);
  bg.addColorStop(0, '#F8F2E6');
  bg.addColorStop(0.34, '#E4F3E8');
  bg.addColorStop(0.68, '#C5EADC');
  bg.addColorStop(1, '#9FDAC6');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, ART_W, ART_H);

  const glowA = ctx.createRadialGradient(ART_W * 0.14, ART_H * 0.16, 0, ART_W * 0.14, ART_H * 0.16, 290);
  glowA.addColorStop(0, 'rgba(255,255,255,0.86)');
  glowA.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glowA;
  ctx.fillRect(0, 0, ART_W, ART_H);

  const glowB = ctx.createRadialGradient(ART_W * 0.88, ART_H * 0.3, 0, ART_W * 0.88, ART_H * 0.3, 250);
  glowB.addColorStop(0, 'rgba(255,224,192,0.78)');
  glowB.addColorStop(1, 'rgba(255,224,192,0)');
  ctx.fillStyle = glowB;
  ctx.fillRect(0, 0, ART_W, ART_H);

  const sunX = ART_W * 0.68;
  const sunY = ART_H * 0.24;
  const sun = ctx.createRadialGradient(sunX - 18, sunY - 20, 4, sunX, sunY, 78);
  sun.addColorStop(0, '#FFF8EA');
  sun.addColorStop(0.7, '#FFE5C4');
  sun.addColorStop(1, '#FFD7AD');
  ctx.fillStyle = sun;
  ctx.beginPath();
  ctx.arc(sunX, sunY, 74, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(22,53,44,0.1)';
  ctx.lineWidth = 1.4;
  for (const radius of [112, 146, 184]) {
    ctx.beginPath();
    ctx.arc(sunX, sunY, radius, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 远山
  ctx.fillStyle = 'rgba(108,186,165,0.72)';
  ctx.beginPath();
  ctx.moveTo(0, 760);
  ctx.bezierCurveTo(84, 690, 160, 700, 232, 742);
  ctx.bezierCurveTo(304, 784, 360, 722, ART_W, 690);
  ctx.lineTo(ART_W, ART_H);
  ctx.lineTo(0, ART_H);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = 'rgba(70,150,134,0.86)';
  ctx.beginPath();
  ctx.moveTo(0, 842);
  ctx.bezierCurveTo(96, 784, 188, 812, 260, 842);
  ctx.bezierCurveTo(332, 872, 384, 806, ART_W, 786);
  ctx.lineTo(ART_W, ART_H);
  ctx.lineTo(0, ART_H);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(255,255,255,0.36)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 760);
  ctx.bezierCurveTo(84, 690, 160, 700, 232, 742);
  ctx.bezierCurveTo(304, 784, 360, 722, ART_W, 690);
  ctx.stroke();

  // 近山
  const near = ctx.createLinearGradient(0, 860, 0, ART_H);
  near.addColorStop(0, '#3B8277');
  near.addColorStop(1, '#163E3A');
  ctx.fillStyle = near;
  ctx.beginPath();
  ctx.moveTo(0, 934);
  ctx.bezierCurveTo(82, 872, 156, 884, 224, 924);
  ctx.bezierCurveTo(296, 966, 360, 894, ART_W, 858);
  ctx.lineTo(ART_W, ART_H);
  ctx.lineTo(0, ART_H);
  ctx.closePath();
  ctx.fill();

  // 雾带
  const mist = ctx.createLinearGradient(0, 790, 0, 880);
  mist.addColorStop(0, 'rgba(255,255,255,0)');
  mist.addColorStop(0.5, 'rgba(255,255,255,0.34)');
  mist.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = mist;
  ctx.fillRect(0, 790, ART_W, 90);

  // 植物枝叶
  ctx.save();
  ctx.strokeStyle = 'rgba(16,54,47,0.62)';
  ctx.fillStyle = 'rgba(16,54,47,0.6)';
  ctx.lineCap = 'round';
  const stems: Array<[number, number, number, number, number, number]> = [
    [58, ART_H + 10, 84, 900, 40, 806],
    [92, ART_H + 10, 128, 930, 118, 842],
  ];
  for (const [x0, y0, cx, cy, x1, y1] of stems) {
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x1, y1);
    ctx.stroke();
    const leaves: Array<[number, number, number]> = [
      [cx - 18, cy - 8, -0.7],
      [cx + 10, cy - 52, 0.6],
      [x1 + 8, y1 + 62, -0.55],
      [cx + 16, cy - 10, 0.85],
      [x1 - 14, y1 + 28, 0.7],
    ];
    for (const [lx, ly, angle] of leaves) {
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.ellipse(0, 0, 23, 8.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.restore();

  const bottom = ctx.createLinearGradient(0, ART_H - 180, 0, ART_H);
  bottom.addColorStop(0, 'rgba(12,40,36,0)');
  bottom.addColorStop(1, 'rgba(12,40,36,0.55)');
  ctx.fillStyle = bottom;
  ctx.fillRect(0, ART_H - 180, ART_W, 180);

  addGrain(ctx, rng, 8000, 0.028);
  return canvas;
}

interface BuiltinSpec {
  name: string;
  canvas: HTMLCanvasElement;
  overrides: WallpaperOverrides;
}

function createBuiltinWallpaper(spec: BuiltinSpec): Wallpaper {
  const dataUrl = spec.canvas.toDataURL('image/png');
  const blob = dataUrlToBlob(dataUrl);
  const url = URL.createObjectURL(blob);
  const thumbnail = makeThumbnailDataUrl(spec.canvas, spec.canvas.width, spec.canvas.height);

  const asset: MediaAsset = {
    id: makeId('asset'),
    name: spec.name,
    kind: 'image',
    mime: 'image/png',
    size: blob.size,
    url,
    width: spec.canvas.width,
    height: spec.canvas.height,
    duration: null,
    builtin: true,
  };

  return createWallpaperFromAsset(asset, thumbnail, spec.overrides);
}

/** 首屏内置三张本地生成的高质量示例壁纸，便于直接体验切换与实时预览。 */
export function createBuiltinWallpapers(): Wallpaper[] {
  return [
    createBuiltinWallpaper({
      name: '极光夜航.png',
      canvas: drawAurora(),
      overrides: {
        time: { color: '#F5FFFB' },
        date: { color: '#B9F2E4' },
        aod: { color: '#8BE8C6', showDate: true },
      },
    }),
    createBuiltinWallpaper({
      name: '落日熔金.png',
      canvas: drawSunset(),
      overrides: {
        time: { color: '#FFF7E8' },
        date: { color: '#FFE2B8' },
        aod: { color: '#FFC27A', showDate: true },
      },
    }),
    createBuiltinWallpaper({
      name: '薄荷晨雾.png',
      canvas: drawMint(),
      overrides: {
        time: { color: '#16352C' },
        date: { color: '#2B5A4D' },
        aod: { color: '#FFE3BD', showDate: true },
      },
    }),
  ];
}
