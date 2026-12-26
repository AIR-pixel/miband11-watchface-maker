/** 浏览器端资源安全上限，避免不可信素材在解码 / 抽帧阶段耗尽内存。 */
export const MAX_GIF_FILE_BYTES = 40 * 1024 * 1024;
export const MAX_GIF_DIMENSION = 2048;
export const MAX_GIF_FRAMES = 600;
/** 累计解码像素上限（约 160 MB RGBA）。 */
export const MAX_GIF_DECODED_PIXELS = 40_000_000;
export const MAX_IMAGE_FILE_BYTES = 30 * 1024 * 1024;
export const MAX_IMAGE_DIMENSION = 8192;
export const MAX_VIDEO_FILE_BYTES = 120 * 1024 * 1024;
/** 导出前帧准备阶段的 RGBA 常驻内存上限（96 MiB）。 */
export const MAX_PREP_BYTES = 96 * 1024 * 1024;
export const MAX_WALLPAPERS = 12;
