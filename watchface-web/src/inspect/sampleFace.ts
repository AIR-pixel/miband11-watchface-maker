import { SCREEN_HEIGHT, SCREEN_WIDTH } from '../domain/constants.ts';
import { packFace, type FaceFile } from '../export/facePackager.ts';
import { encodeJpeg444 } from '../export/jpegEncoder.ts';
import { generateMainLua, type LuaStyleOptions } from '../export/luaGenerator.ts';
import { encodePalettePng } from '../export/pngEncoder.ts';

export interface SampleFaceResult {
  bytes: Uint8Array;
  fileName: string;
  wallpaperCount: number;
  totalFrames: number;
}

const SAMPLE_FACE_ID = 'banddemo';
const SAMPLE_TITLE = 'BandCraft Demo';
const DYNAMIC_FRAMES = 6;

const SAMPLE_LUA_STYLE: LuaStyleOptions = {
  timeEnabled: true,
  timePosition: 'top',
  timeColor: '#FFFFFF',
  timeSize: 'md',
  showSeconds: false,
  dateEnabled: true,
  datePosition: 'top',
  dateColor: '#FFE8CF',
  dateFormat: 'dot',
};

function yieldToHost(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function renderSampleFrame(kind: 'static' | 'dynamic', frameIndex: number): Uint8Array {
  const width = SCREEN_WIDTH;
  const height = SCREEN_HEIGHT;
  const rgba = new Uint8Array(width * height * 4);
  const phase = kind === 'dynamic' ? (frameIndex / DYNAMIC_FRAMES) * Math.PI * 2 : 0;

  for (let y = 0; y < height; y += 1) {
    const ty = y / (height - 1);
    for (let x = 0; x < width; x += 1) {
      const tx = x / (width - 1);
      let r: number;
      let g: number;
      let b: number;

      if (kind === 'static') {
        // 静态首帧：深蓝夜空到暖橙地平线，叠加柔光环，方便观察渐变是否糊色。
        const dx = tx - 0.5;
        const dy = ty - 0.44;
        const dist = Math.sqrt(dx * dx + dy * dy * 0.62);
        const ring = Math.exp(-Math.pow((dist - 0.23) * 9.5, 2));
        const glow = Math.max(0, 1 - dist * 1.65);
        r = 18 + 196 * ty * ty + 118 * glow * (1 - ty * 0.25) + 84 * ring;
        g = 44 + 104 * (1 - ty) + 140 * ty * (1 - ty) * 2 + 66 * ring;
        b = 86 + 88 * (1 - ty) + 42 * glow + 30 * ring;
      } else {
        // 动态极光：随相位流动的彩色渐变波纹。
        const wave =
          Math.sin(tx * 6.4 + phase) * 0.5 +
          Math.sin(ty * 4.6 - phase * 1.25 + tx * 3.2) * 0.5;
        const lift = 0.5 + 0.5 * Math.sin(wave * 2 + phase);
        r = 44 + 150 * lift + 78 * (1 - ty);
        g = 62 + 132 * (0.5 + 0.5 * Math.sin(wave * 2 + phase + 2.1)) + 46 * ty;
        b = 96 + 118 * (0.5 + 0.5 * Math.sin(wave * 2 + phase + 4.2));
      }

      const p = (y * width + x) * 4;
      rgba[p] = Math.max(0, Math.min(255, Math.round(r)));
      rgba[p + 1] = Math.max(0, Math.min(255, Math.round(g)));
      rgba[p + 2] = Math.max(0, Math.min(255, Math.round(b)));
      rgba[p + 3] = 255;
    }
  }
  return rgba;
}

/**
 * 在前端实时生成一份带多壁纸 / 动态帧的示例 .face，供体检器一键体验。
 * 静态首帧使用 PNG（128 色），第二张壁纸为 6 帧 4:4:4 JPEG 动态壁纸。
 */
export async function buildSampleFace(): Promise<SampleFaceResult> {
  const staticFrame = renderSampleFrame('static', 0);
  const png = await encodePalettePng(staticFrame, SCREEN_WIDTH, SCREEN_HEIGHT, 128);

  const files: FaceFile[] = [{ name: 'lua/face_01.png', data: png.bytes }];

  for (let index = 0; index < DYNAMIC_FRAMES; index += 1) {
    const rgba = renderSampleFrame('dynamic', index);
    const jpeg = encodeJpeg444(rgba, SCREEN_WIDTH, SCREEN_HEIGHT, 82).bytes;
    const number = String(index + 1).padStart(2, '0');
    files.push({ name: `lua/w2_${number}.jpg`, data: jpeg });
    await yieldToHost();
  }

  const lua = generateMainLua({
    wallpapers: [
      { frameCount: 1, ext: 'png', framePad: 2 },
      { frameCount: DYNAMIC_FRAMES, ext: 'jpg', framePad: 2 },
    ],
    fps: 8,
    style: SAMPLE_LUA_STYLE,
    faceId: SAMPLE_FACE_ID,
  });
  files.push({ name: 'lua/main.lua', data: new TextEncoder().encode(lua) });

  const packed = packFace({
    files,
    title: SAMPLE_TITLE,
    faceId: SAMPLE_FACE_ID,
    firstFrameRgba: staticFrame,
    firstWallFrameCount: 1,
    wallpaperCount: 2,
  });

  return {
    bytes: packed.bytes,
    fileName: 'bandcraft-sample.face',
    wallpaperCount: 2,
    totalFrames: 1 + DYNAMIC_FRAMES,
  };
}
