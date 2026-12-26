# 小米手环 11 表盘网页版（watchface-web）

面向 **小米手环 11（212×520 / Vela OS）** 的纯前端动态表盘一站式工作台：在浏览器本地完成素材创作、真机比例预览、`.face` 打包导出与表盘体检拆包，全程不上传任何文件、不依赖后端或外部 CDN。

在线入口：<https://air-pixel.github.io/miband11-watchface-maker/>

## 核心功能

- **创作工坊**：导入 PNG / JPG / WebP / GIF / MP4 / WebM / MOV，或使用内置程序化模板（目标倒计时、呼吸番茄钟、流体极光、像素夜空）生成动态壁纸。
- **自由裁剪与预览**：按 212×520 表盘比例自由裁剪、缩放、拖拽排序壁纸，模拟器实时呈现时间、日期、文字样式与息屏（AOD）效果。
- **主屏文字与 AOD**：每张壁纸独立的时间/日期分区、字号、颜色、秒数、描边与日期格式；真二进制 AOD 子工程（Shape=30/32，AOD 屏不运行 Lua），支持纯黑底图、时间/日期 Y 偏移与颜色。
- **智能打包导出**：PNG 256/128/64 色或 4:4:4 JPEG 60–90，智能格式择优、3.5 MB 体积预算寻优、实时体积构成（预览 / 帧图 / AOD / Lua / 容器）；可自定义表盘标题、10 位数字 ID、点击交互（自动 / 切壁纸 / 显隐信息 / 暂停动画 / 无）；Lua 严格对齐老仓库 `lua.py` ≡ `LuaGen.java` 基线（`lvgl.Timer`、`img:set{src=}`、`SCRIPT_PATH`、`dataman.subscribe("timeMinuteLow")`、`pageOnPause/Resume` + `ScreenStateChangedCB`）。
- **表盘体检与拆包**：拖入或选择 `.face` 文件（支持无 AOD 与真二进制 AOD 容器，也可载入内置示例），自动解析索引/描述块/尾部位图、检查体积构成与格式合规性、给出评分与诊断项，并支持逐帧大图查看、单帧下载、Lua 脚本查看/复制，以及把拆出的帧导回工坊二次编辑。

## 技术亮点

- **零后端纯静态**：React 19 + TypeScript + Vite，构建产物为纯静态资源，`base` 设为 `'./'`，可部署到任意子路径或静态托管平台。
- **全本地处理**：图片解码、裁剪、GIF 逐帧解析、JPEG/调色板 PNG 编码、`.face` 封包与拆包全部在浏览器端完成。
- **Web Worker 打包引擎**：帧编码、AOD 素材生成与打包在独立 Worker 中执行，支持进度回报，不阻塞主线程交互。
- **自带编码器与协议实现**：手写 JPEG 4:4:4 与调色板 PNG 编码器、`.face` 索引/描述块/尾部打包器（含 AOD）、Lua 生成器及体检分析器，均有单元测试覆盖。
- **无外部依赖资源**：favicon 为内联 SVG，字体使用系统字体栈，不请求任何第三方 CDN。

## 本地运行

```bash
npm ci
npm run dev      # 启动开发服务器 http://127.0.0.1:5173
```

## 构建与预览

```bash
npm run build    # 类型检查并构建到 dist/
npm run preview  # 本地预览生产包 http://127.0.0.1:4173
```

## 测试

```bash
npm test           # Node 单元测试（打包、AOD、Lua 基线、编码、预算寻优、体检分析等）
npm run test:e2e   # 构建产物的无头浏览器端到端测试（需先执行 npm run build，依赖本机 Microsoft Edge）
```

## 自动部署

仓库根目录 `.github/workflows/deploy-web.yml` 会在 `watchface-web/` 变更推送到 `main` 时自动执行
`npm ci` → `npm test` → `npm run build` 并部署到 GitHub Pages（仓库 Settings → Pages → Source 需选择 **GitHub Actions**）。

## 目录结构

```
src/
  components/   页面组件（工坊、模拟器、裁剪、导出弹层、体检器等）
  domain/       表盘尺寸、类型与默认值等常量
  export/       编码器、.face 打包器（含 AOD）、AOD 子工程、Lua 生成器与 Web Worker
  inspect/      .face 解析、体检分析、示例表盘与 Lua 高亮
  media/        素材导入、GIF/帧序列解码、内置素材
  procedural/   程序化动态模板与壁纸生成
  render/       表盘画布渲染（主屏 / AOD）
  state/        全局状态与偏好
  styles/       设计令牌与样式
tests/          单元测试与端到端测试
```
