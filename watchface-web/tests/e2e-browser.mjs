import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inspectFace } from '../src/export/facePackager.ts';
import { encodeJpeg444 } from '../src/export/jpegEncoder.ts';
import { encodePalettePng } from '../src/export/pngEncoder.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const distDir = path.join(projectRoot, 'dist');
const edgePath = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
      const relative = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const filePath = path.join(distDir, relative);
      if (!filePath.startsWith(distDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'content-type': MIME[ext] ?? 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({ server, port: address.port });
    });
  });
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map();
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', (event) => reject(new Error(`WebSocket 连接失败: ${event.message ?? ''}`)));
      this.ws.addEventListener('message', (event) => {
        const message = JSON.parse(event.data);
        if (message.id) {
          const entry = this.pending.get(message.id);
          if (!entry) return;
          this.pending.delete(message.id);
          if (message.error) entry.reject(new Error(`${entry.method}: ${message.error.message}`));
          else entry.resolve(message.result);
          return;
        }
        const handler = this.handlers.get(message.method);
        if (handler) handler(message.params);
      });
    });
  }

  send(method, params = {}) {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, handler) {
    this.handlers.set(method, handler);
  }

  close() {
    this.ws.close();
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(label, fn, timeoutMs = 30000, intervalMs = 150) {
  const started = Date.now();
  let lastValue;
  while (Date.now() - started < timeoutMs) {
    lastValue = await fn();
    if (lastValue) return lastValue;
    await sleep(intervalMs);
  }
  throw new Error(`等待超时：${label}（最后值：${JSON.stringify(lastValue)}）`);
}

function makeGradientRgba(width, height) {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      rgba[p] = Math.round((x / (width - 1)) * 255);
      rgba[p + 1] = Math.round((y / (height - 1)) * 255);
      rgba[p + 2] = 120;
      rgba[p + 3] = 255;
    }
  }
  return rgba;
}

async function main() {
  if (!fs.existsSync(edgePath)) throw new Error('未找到 Microsoft Edge');
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error('dist 不存在，请先执行 npm run build');
  }

  const { server, port } = await startStaticServer();
  const debugPort = 9333;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bandcraft-edge-'));
  const downloadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bandcraft-dl-'));
  let edge;
  let cdp;
  try {
    edge = spawn(
      edgePath,
      [
        '--headless=new',
        `--remote-debugging-port=${debugPort}`,
        `--user-data-dir=${userDataDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-gpu',
        '--hide-scrollbars',
        '--window-size=1440,1040',
        'about:blank',
      ],
      { stdio: 'ignore' },
    );

    const target = await waitFor('Edge DevTools 端点', async () => {
      try {
        const response = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
        if (!response.ok) return null;
        const list = await response.json();
        return list.find((item) => item.type === 'page' && item.webSocketDebuggerUrl) ?? null;
      } catch {
        return null;
      }
    }, 20000);

    cdp = new CdpClient(target.webSocketDebuggerUrl);
    await cdp.connect();

    const consoleErrors = [];
    cdp.on('Runtime.exceptionThrown', (params) => {
      consoleErrors.push(params.exceptionDetails?.exception?.description ?? params.exceptionDetails?.text ?? 'exception');
    });
    cdp.on('Log.entryAdded', (params) => {
      if (params.entry?.level === 'error') consoleErrors.push(params.entry.text);
    });

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    try {
      await cdp.send('Browser.setDownloadBehavior', {
        behavior: 'allow',
        downloadPath: downloadDir,
        eventsEnabled: true,
      });
    } catch {
      await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDir });
    }

    const evaluate = async (expression, awaitPromise = false) => {
      const result = await cdp.send('Runtime.evaluate', {
        expression,
        awaitPromise,
        returnByValue: true,
      });
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      }
      return result.result.value;
    };

    // 1. 在浏览器中验证 PNG / JPEG 编码器可被 Chromium 原生解码
    const width = 212;
    const height = 520;
    const gradient = makeGradientRgba(width, height);
    const jpegBytes = encodeJpeg444(gradient, width, height, 82).bytes;
    const pngBytes = (await encodePalettePng(gradient, width, height, 128)).bytes;
    const decodeCheck = await evaluate(
      `(async () => {
        const decode = async (base64) => {
          const img = new Image();
          img.src = 'data:image/' + (base64.startsWith('/9j/') ? 'jpeg' : 'png') + ';base64,' + base64;
          await new Promise((resolve, reject) => {
            img.onload = resolve;
            img.onerror = () => reject(new Error('decode failed'));
          });
          const canvas = document.createElement('canvas');
          canvas.width = img.width;
          canvas.height = img.height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0);
          const center = ctx.getImageData(106, 260, 1, 1).data;
          return { width: img.width, height: img.height, center: Array.from(center) };
        };
        const jpeg = await decode(${JSON.stringify(Buffer.from(jpegBytes).toString('base64'))});
        const png = await decode(${JSON.stringify(Buffer.from(pngBytes).toString('base64'))});
        return { jpeg, png };
      })()`,
      true,
    );
    if (decodeCheck.jpeg.width !== width || decodeCheck.jpeg.height !== height) {
      throw new Error(`JPEG 浏览器解码尺寸异常: ${JSON.stringify(decodeCheck.jpeg)}`);
    }
    if (decodeCheck.png.width !== width || decodeCheck.png.height !== height) {
      throw new Error(`PNG 浏览器解码尺寸异常: ${JSON.stringify(decodeCheck.png)}`);
    }
    if (decodeCheck.jpeg.center[3] !== 255 || decodeCheck.png.center[3] !== 255) {
      throw new Error(`编码器解码像素透明异常: ${JSON.stringify(decodeCheck)}`);
    }

    // 2. 打开应用并点击导出 .face
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
    await waitFor('应用首屏', () =>
      evaluate(`Boolean(document.querySelector('.export-btn') && document.querySelector('.watch-canvas'))`),
    );
    const initialWallpaperCount = await evaluate(
      `document.querySelectorAll('.wallpaper-card').length`,
    );

    // 2.1 顶部双模式切换：空状态体检器 → 载入内置示例 → 切回工坊（编辑状态不丢失）
    await evaluate(`document.querySelector('[data-testid="mode-inspector"]').click()`);
    await waitFor('体检器空状态', () =>
      evaluate(`Boolean(document.querySelector('[data-testid="inspector-empty"]'))`),
    );
    await evaluate(`document.querySelector('[data-testid="sample-face-button"]').click()`);
    const emptySample = await waitFor(
      '空状态载入内置示例 .face',
      () =>
        evaluate(`(() => {
          const score = document.querySelector('[data-testid="inspector-score"]');
          if (!score) return null;
          return {
            score: Number(score.innerText.trim()),
            frames: document.querySelectorAll('[data-testid="inspector-gallery"] [data-testid="frame-thumb"]').length,
            groups: document.querySelectorAll('[data-testid="inspector-gallery"] .gallery-group').length,
          };
        })()`),
      30000,
    );
    if (emptySample.score !== 100 || emptySample.frames !== 7 || emptySample.groups !== 2) {
      throw new Error(`空状态示例 .face 体检异常：${JSON.stringify(emptySample)}`);
    }
    await evaluate(`document.querySelector('[data-testid="mode-workshop"]').click()`);
    const stateKept = await waitFor('切回工坊且编辑状态保留', () =>
      evaluate(`(() => {
        const workspace = document.querySelector('.workspace');
        if (!workspace || workspace.hidden) return null;
        return {
          wallpaperCount: document.querySelectorAll('.wallpaper-card').length,
          activeName: document.querySelector('.sim-current')?.innerText ?? '',
        };
      })()`),
    );
    if (stateKept.wallpaperCount !== initialWallpaperCount) {
      throw new Error(`切换工作区后工坊壁纸数量异常：${JSON.stringify(stateKept)}`);
    }

    await evaluate(`document.querySelector('.export-btn').click()`);
    const modalReady = await waitFor('导出弹层加载完成', () =>
      evaluate(`(() => {
        const button = document.querySelector('[data-testid="export-button"]');
        const hint = document.querySelector('[data-testid="smart-hint"]');
        const loading = document.querySelector('[data-testid="export-loading"]');
        if (!button || !hint || loading) return false;
        return !button.disabled;
      })()`),
    );
    if (!modalReady) throw new Error('导出弹层未就绪');

    const smartHint = await evaluate(`document.querySelector('[data-testid="smart-hint"]').innerText`);
    const initialComposition = await evaluate(`document.querySelector('.export-composition').innerText`);

    // 3. 点击一键适配 3.5 MB 预算
    await evaluate(`document.querySelector('[data-testid="fit-button"]').click()`);
    const fitText = await waitFor('预算寻优完成', async () => {
      const state = await evaluate(`(() => {
        const fit = document.querySelector('[data-testid="fit-result"]');
        const button = document.querySelector('[data-testid="fit-button"]');
        if (!fit) return null;
        return { text: fit.innerText, buttonDisabled: button ? button.disabled : true };
      })()`);
      if (state && !state.buttonDisabled) return state.text;
      return null;
    }, 60000);

    // 等待配置更新后的实时估算刷新
    await sleep(500);
    const fittedComposition = await evaluate(`document.querySelector('.export-composition').innerText`);

    // 4. 点击导出 .face，等待真实下载与自检报告
    await evaluate(`document.querySelector('[data-testid="export-button"]').click()`);
    const reportInfo = await waitFor(
      '导出完成报告',
      () =>
        evaluate(`(() => {
          const report = document.querySelector('[data-testid="export-report"]');
          if (!report) return null;
          const checks = Array.from(report.querySelectorAll('.export-check')).map((node) => ({
            label: node.querySelector('strong')?.innerText ?? '',
            detail: node.querySelector('span')?.innerText ?? '',
            ok: node.classList.contains('is-ok'),
          }));
          return { text: report.innerText, checks };
        })()`),
      60000,
    );

    const downloadPath = await waitFor('浏览器下载 .face', () => {
      const files = fs
        .readdirSync(downloadDir)
        .filter((name) => name.toLowerCase().endsWith('.face'));
      for (const name of files) {
        const targetFile = path.join(downloadDir, name);
        const stat = fs.statSync(targetFile);
        if (stat.size > 0) return targetFile;
      }
      return null;
    }, 20000);

    await sleep(300);
    const downloaded = fs.readFileSync(downloadPath);
    const nodeReport = inspectFace(new Uint8Array(downloaded));
    if (!nodeReport.ok) {
      throw new Error(`下载文件自检失败: ${nodeReport.errors.join('; ')}`);
    }

    const artifactDir = path.join(projectRoot, 'tests', 'artifacts');
    fs.mkdirSync(artifactDir, { recursive: true });
    const artifactPath = path.join(artifactDir, 'bandcraft.face');
    fs.writeFileSync(artifactPath, downloaded);

    const screenshotDir = path.join(projectRoot, '.screenshots');
    const dismissToasts = async () => {
      await evaluate(
        `document.querySelectorAll('.toast-close').forEach((button) => button.click())`,
      );
      await sleep(180);
    };
    const captureScreenshot = async (fileName) => {
      await dismissToasts();
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(screenshotDir, { recursive: true });
      const target = path.join(screenshotDir, fileName);
      fs.writeFileSync(target, Buffer.from(shot.data, 'base64'));
      return target;
    };

    // 5. 导出报告弹层 → 点击「立即用体检器打开验证」，把真实 .face 字节送入体检器
    const openInspectorExists = await evaluate(
      `Boolean(document.querySelector('[data-testid="open-inspector"]'))`,
    );
    if (!openInspectorExists) throw new Error('导出报告缺少「立即用体检器打开验证」按钮');
    await evaluate(`document.querySelector('[data-testid="open-inspector"]').click()`);

    const inspectorReport = await waitFor(
      '体检器显示 100 分与完整拆包',
      () =>
        evaluate(`(() => {
          const workspace = document.querySelector('.workspace');
          const scoreNode = document.querySelector('[data-testid="inspector-score"]');
          const gallery = document.querySelector('[data-testid="inspector-gallery"]');
          const lua = document.querySelector('[data-testid="inspector-lua"]');
          const budget = document.querySelector('[data-testid="inspector-budget"]');
          const canvas = document.querySelector('[data-testid="inspector-preview-canvas"]');
          if (!workspace || !workspace.hidden) return null;
          if (!scoreNode || !gallery || !lua || !budget || !canvas) return null;
          const score = Number(scoreNode.innerText.trim());
          const frameCount = gallery.querySelectorAll('[data-testid="frame-thumb"]').length;
          const groupCount = gallery.querySelectorAll('.gallery-group').length;
          const luaLines = lua.querySelectorAll('.lua-line').length;
          const diagItems = Array.from(document.querySelectorAll('.diag-item'));
          const failing = diagItems.filter(
            (node) => node.classList.contains('is-fail') || node.classList.contains('is-warn'),
          ).length;
          const budgetText = budget.innerText.replace(/\\s+/g, ' ').trim();
          const luaText = lua.innerText;
          if (!Number.isFinite(score) || frameCount === 0 || luaLines === 0) return null;
          return {
            score,
            frameCount,
            groupCount,
            luaLines,
            diagCount: diagItems.length,
            failing,
            canvas: { width: canvas.width, height: canvas.height },
            budgetHasPreview: budgetText.includes('固定 431 KB 尾部预览'),
            budgetHasExactBytes: budgetText.includes('440,972 B'),
            luaHasHook: luaText.includes('ScreenStateChangedCB'),
            fileName: document.querySelector('.inspector-file-name-row strong')?.innerText ?? '',
          };
        })()`),
      30000,
    );
    if (inspectorReport.score !== 100) {
      throw new Error(`体检器评分不是 100：${inspectorReport.score}`);
    }
    if (inspectorReport.failing !== 0) {
      throw new Error(`体检器仍有 ${inspectorReport.failing} 项异常/警告`);
    }
    if (inspectorReport.canvas.width !== 212 || inspectorReport.canvas.height !== 520) {
      throw new Error(`预览位图尺寸异常：${JSON.stringify(inspectorReport.canvas)}`);
    }
    if (!inspectorReport.budgetHasPreview || !inspectorReport.budgetHasExactBytes) {
      throw new Error('体积预算未展示固定 431 KB 预览与精确字节数');
    }
    if (!inspectorReport.luaHasHook) {
      throw new Error('Lua 查看器未显示 ScreenStateChangedCB');
    }

    const inspectorScreenshot = await captureScreenshot('phase4-inspector.png');

    // 5.1 点击缩略图查看大图并关闭
    await evaluate(`document.querySelector('[data-testid="frame-thumb"]').click()`);
    const lightbox = await waitFor('单帧大图弹层', () =>
      evaluate(`(() => {
        const box = document.querySelector('[data-testid="frame-lightbox"]');
        if (!box) return null;
        return {
          hasImage: Boolean(box.querySelector('.lightbox-preview img')),
          hasDownload: Boolean(box.querySelector('[data-testid="download-frame"]')),
          text: box.innerText.replace(/\\s+/g, ' ').trim().slice(0, 220),
        };
      })()`),
    );
    if (!lightbox.hasImage) throw new Error('单帧大图未渲染图像');
    if (!lightbox.hasDownload) throw new Error('单帧大图缺少单帧下载按钮');
    await evaluate(`document.querySelector('[data-testid="frame-lightbox"] .modal-close').click()`);
    await waitFor('关闭单帧大图', () =>
      evaluate(`!document.querySelector('[data-testid="frame-lightbox"]')`),
    );

    // 6. 点击「导入帧到创作工坊二次编辑」返回工坊并新增壁纸
    await evaluate(`document.querySelector('[data-testid="import-frames-button"]').click()`);
    const afterImport = await waitFor(
      '导入帧后回到创作工坊',
      () =>
        evaluate(`(() => {
          const workspace = document.querySelector('.workspace');
          const workshopTab = document.querySelector('[data-testid="mode-workshop"]');
          if (!workspace || workspace.hidden) return null;
          if (!workshopTab || workshopTab.getAttribute('aria-selected') !== 'true') return null;
          const count = document.querySelectorAll('.wallpaper-card').length;
          if (count <= ${initialWallpaperCount}) return null;
          return {
            wallpaperCount: count,
            activeName: document.querySelector('.sim-current')?.innerText ?? '',
          };
        })()`),
      30000,
    );

    // 7. 切回体检器并验证「载入示例 .face」内置体验
    await evaluate(`document.querySelector('[data-testid="mode-inspector"]').click()`);
    await waitFor('切回体检器', () =>
      evaluate(
        `Boolean(document.querySelector('.workspace')?.hidden && !document.querySelector('.inspector-workspace')?.hidden)`,
      ),
    );
    await evaluate(`document.querySelector('[data-testid="sample-face-toolbar"]').click()`);
    const sampleReport = await waitFor(
      '内置示例 .face 体检完成',
      () =>
        evaluate(`(() => {
          const scoreNode = document.querySelector('[data-testid="inspector-score"]');
          const fileName = document.querySelector('.inspector-file-name-row strong')?.innerText ?? '';
          if (!scoreNode || !fileName.includes('sample')) return null;
          const gallery = document.querySelector('[data-testid="inspector-gallery"]');
          return {
            score: Number(scoreNode.innerText.trim()),
            fileName,
            groupCount: gallery.querySelectorAll('.gallery-group').length,
            frameCount: gallery.querySelectorAll('[data-testid="frame-thumb"]').length,
            luaLines: document.querySelectorAll('[data-testid="inspector-lua"] .lua-line').length,
          };
        })()`),
      30000,
    );
    if (sampleReport.score !== 100) {
      throw new Error(`内置示例 .face 评分不是 100：${sampleReport.score}`);
    }
    if (sampleReport.groupCount !== 2 || sampleReport.frameCount !== 7) {
      throw new Error(`内置示例拆包数量异常：${JSON.stringify(sampleReport)}`);
    }
    const sampleScreenshot = await captureScreenshot('phase4-sample-inspector.png');

    // 8. 1280×800 桌面布局检查：无横向溢出并截图
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(400);
    const layout1280 = await evaluate(`(() => {
      const measure = () => ({
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        docScrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
        docScrollHeight: document.documentElement.scrollHeight,
        bodyScrollHeight: document.body.scrollHeight,
      });
      return measure();
    })()`);
    const inspector1280Shot = await captureScreenshot('phase4-inspector-1280x800.png');
    await evaluate(`document.querySelector('[data-testid="mode-workshop"]').click()`);
    await sleep(400);
    const workshop1280 = await evaluate(`(() => {
      const box = (selector) => {
        const node = document.querySelector(selector);
        if (!node) return null;
        const rect = node.getBoundingClientRect();
        return {
          top: Math.round(rect.top),
          bottom: Math.round(rect.bottom),
          left: Math.round(rect.left),
          right: Math.round(rect.right),
        };
      };
      return {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        docScrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
        docScrollHeight: document.documentElement.scrollHeight,
        bodyScrollHeight: document.body.scrollHeight,
        simulator: box('.simulator-card'),
        watchCanvas: box('.watch-canvas'),
        rail: box('.rail-card'),
        storage: box('.storage-card'),
        editor: box('.editor-grid'),
      };
    })()`);
    const workshop1280Shot = await captureScreenshot('phase4-workshop-1280x800.png');

    if (layout1280.docScrollWidth > layout1280.innerWidth + 1) {
      throw new Error(`体检器在 1280×800 出现横向溢出：${JSON.stringify(layout1280)}`);
    }
    if (layout1280.docScrollHeight > layout1280.innerHeight + 1) {
      throw new Error(`体检器在 1280×800 出现整页纵向溢出：${JSON.stringify(layout1280)}`);
    }
    if (workshop1280.docScrollWidth > workshop1280.innerWidth + 1) {
      throw new Error(`创作工坊在 1280×800 出现横向溢出：${JSON.stringify(workshop1280)}`);
    }
    if (workshop1280.docScrollHeight > workshop1280.innerHeight + 1) {
      throw new Error(`创作工坊在 1280×800 出现整页纵向溢出：${JSON.stringify(workshop1280)}`);
    }
    for (const key of ['simulator', 'watchCanvas', 'rail', 'storage', 'editor']) {
      const rect = workshop1280[key];
      if (!rect || rect.bottom > 800 + 1 || rect.top < 64 - 1) {
        throw new Error(`1280×800 主操作区 ${key} 未完整落在首屏：${JSON.stringify(rect)}`);
      }
    }

    const summary = {
      decodeCheck,
      smartHint,
      initialComposition: initialComposition.replace(/\s+/g, ' ').trim(),
      fitText,
      fittedComposition: fittedComposition.replace(/\s+/g, ' ').trim(),
      reportText: reportInfo.text.replace(/\s+/g, ' ').trim(),
      reportChecks: reportInfo.checks,
      download: {
        file: artifactPath,
        bytes: downloaded.length,
        fileCount: nodeReport.fileCount,
        dataEnd: nodeReport.dataEnd,
        files: nodeReport.files.map((item) => item.name),
        tail: nodeReport.tail,
      },
      inspector: {
        ...inspectorReport,
        initialWallpaperCount,
        afterImport,
        sample: sampleReport,
        screenshots: {
          inspector: inspectorScreenshot,
          sample: sampleScreenshot,
          inspector1280: inspector1280Shot,
          workshop1280: workshop1280Shot,
        },
        layout1280,
        workshop1280,
      },
      consoleErrors,
    };
    console.log(JSON.stringify(summary, null, 2));
    if (!reportInfo.checks.every((check) => check.ok)) {
      throw new Error('页面自检报告存在失败项');
    }
    if (consoleErrors.length > 0) {
      throw new Error(`浏览器控制台存在错误: ${consoleErrors.join(' | ')}`);
    }
  } finally {
    if (cdp) cdp.close();
    if (edge?.pid) {
      try {
        execFileSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
      } catch {
        // ignore
      }
    }
    server.close();
    for (const dir of [userDataDir, downloadDir]) {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        try {
          fs.rmSync(dir, { recursive: true, force: true });
          break;
        } catch {
          await sleep(250);
        }
      }
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
