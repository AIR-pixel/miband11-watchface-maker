import type { DateFormat } from '../domain/types.ts';

export type TapAction = 'auto' | 'none' | 'cycle' | 'info' | 'anim';

export interface LuaAodOptions {
  enabled: boolean;
  showTime: boolean;
  showDate: boolean;
  color: string;
  /** AOD 时间行 Y 偏移（与真二进制 AOD 子工程共用参数） */
  timeY?: number;
  /** AOD 日期行 Y 偏移 */
  dateY?: number;
  /** AOD 底图模式（与真二进制 AOD 子工程共用参数） */
  bgMode?: 'none' | 'black';
}

export interface LuaStyleOptions {
  timeEnabled: boolean;
  timePosition: string;
  timeColor: string;
  timeSize: string;
  timeStroke?: boolean;
  showSeconds: boolean;
  dateEnabled: boolean;
  datePosition: string;
  dateColor: string;
  dateStroke?: boolean;
  dateFormat: DateFormat;
}

export interface LuaWallpaperSpec {
  frameCount: number;
  ext: string;
  framePad?: number;
  style?: LuaStyleOptions;
  /** 仅用于导出弹层/协议兼容；真机 AOD 由二进制 AOD 子工程承担，不写入 Lua */
  aod?: LuaAodOptions;
}

export interface LuaGenerateOptions {
  wallpapers: LuaWallpaperSpec[];
  fps: number;
  style?: LuaStyleOptions;
  aodMasterEnabled?: boolean;
  faceId?: string;
  tap?: TapAction;
}

const DEFAULT_STYLE: LuaStyleOptions = {
  timeEnabled: true,
  timePosition: 'top',
  timeColor: '#FFFFFF',
  timeSize: 'md',
  timeStroke: false,
  showSeconds: false,
  dateEnabled: true,
  datePosition: 'top',
  dateColor: '#FFE8CF',
  dateStroke: false,
  dateFormat: 'dot',
};

export function luaDatePattern(format: DateFormat): string {
  return format === 'slash' ? '%m/%d' : '%m.%d';
}

function luaString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;
}

function luaBool(value: boolean): string {
  return value ? 'true' : 'false';
}

function hexColorToLua(color: string): string {
  const t = (color || '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(t)) return `0x${t.toUpperCase()}`;
  if (/^[0-9a-fA-F]{3}$/.test(t)) {
    const full = t
      .split('')
      .map((ch) => ch + ch)
      .join('')
      .toUpperCase();
    return `0x${full}`;
  }
  return '0xFFFFFF';
}

function normalizePosition(position: string): string {
  return position === 'center' || position === 'bottom' ? position : 'top';
}

function normalizeSize(size: string): string {
  return size === 'sm' || size === 'lg' ? size : 'md';
}

function luaPrefix(index: number): string {
  return index === 0 ? 'face' : `w${index + 1}`;
}

/**
 * 生成 lua/main.lua —— 序列帧动画 + 时间/日期叠加 + 点击交互 + 省电钩子。
 *
 * 结构与 watchface-tool/watchface_tool/lua.py ≡ watchface-android/core/face/LuaGen.java 对齐：
 *  - lvgl.Timer / img:set{src=} / lvgl.Label(root, {...}) / lvgl.Font("montserrat", size, "normal")
 *  - SCRIPT_PATH 前缀 + dataman.subscribe("timeMinuteLow")
 *  - pageOnPause/pageOnResume + ScreenStateChangedCB(pre, now, reason)（now == "ON"）双省电钩子
 * 扩展：每张壁纸独立的时间/日期样式（分区、字号、颜色、秒数、描边、日期格式），
 * 以及可配置的点击交互（切换壁纸 / 显隐时间日期 / 暂停动画 / 无）。
 * AOD 由 .face 二进制子工程（Shape=30/32）承担，不写入 Lua。
 */
export function generateMainLua(options: LuaGenerateOptions): string {
  const fps = Math.max(1, Math.round(options.fps || 8));
  const period = Math.round(1000 / fps);
  const fallbackStyle = options.style ?? DEFAULT_STYLE;
  const specs = options.wallpapers.length
    ? options.wallpapers
    : [{ frameCount: 1, ext: 'png', style: fallbackStyle }];
  const styles = specs.map((item) => item.style ?? fallbackStyle);
  const hasTime = styles.some((style) => style.timeEnabled);
  const hasDate = styles.some((style) => style.dateEnabled);
  const needSecondsTimer = styles.some((style) => style.timeEnabled && style.showSeconds);
  const firstExt = specs[0]?.ext || 'png';
  const firstStyle = styles[0];
  const wallCount = specs.length;
  const desc = `${wallCount} 张壁纸 / 首张 ${Math.max(1, Math.round(specs[0].frameCount))} 帧 / ${fps} fps`;
  const faceId = options.faceId ?? 'bandcraft';

  const out: string[] = [];

  out.push(`-- 小米手环 11 动态表盘
-- ${desc}
-- Face ID: ${faceId}
local lvgl = require("lvgl")
local dataman = require("dataman")

local SCRIPT_PATH = rawget(_G, "SCRIPT_PATH") or ""

local function imgPath(src)
    return SCRIPT_PATH .. src
end

-- 根对象
local root = lvgl.Object(nil, {
    w = lvgl.HOR_RES(),
    h = lvgl.VER_RES(),
    bg_color = 0x000000,
    bg_opa = lvgl.OPA(100),
    border_width = 0,
    pad_all = 0,
})
root:clear_flag(lvgl.FLAG.SCROLLABLE)
root:add_flag(lvgl.FLAG.EVENT_BUBBLE)

local refreshTime = nil
local clockTimer = nil
local animPaused = false
`);

  const rows = specs
    .map((item, index) => {
      const style = styles[index];
      return `    {
        prefix = ${luaString(luaPrefix(index))}, ext = ${luaString(item.ext || firstExt)}, count = ${Math.max(1, Math.round(item.frameCount))}, period = ${period},
        time = {
            enabled = ${luaBool(style.timeEnabled)},
            position = ${luaString(normalizePosition(style.timePosition))},
            color = ${hexColorToLua(style.timeColor)},
            size = ${luaString(normalizeSize(style.timeSize))},
            stroke = ${luaBool(Boolean(style.timeStroke))},
            showSeconds = ${luaBool(style.showSeconds)},
        },
        date = {
            enabled = ${luaBool(style.dateEnabled)},
            position = ${luaString(normalizePosition(style.datePosition))},
            color = ${hexColorToLua(style.dateColor)},
            stroke = ${luaBool(Boolean(style.dateStroke))},
            fmt = ${luaString(luaDatePattern(style.dateFormat))},
            includeWeekday = ${luaBool(style.dateFormat === 'dot-week')},
        },
    },`;
    })
    .join('\n');

  out.push(`
-- ===== 壁纸（${wallCount} 张，点击可切换）=====
local EXT = ${luaString(firstExt)}
local WALLS = {
${rows}
}
local wallObjs = {}
local activeWall = 1

for wi, w in ipairs(WALLS) do
    local ext = w.ext or EXT
    local srcs = {}
    for i = 1, w.count do
        srcs[i] = imgPath(string.format("%s_%02d." .. ext, w.prefix, i))
    end
    w.srcs = srcs
    w.cur = 1

    local img = root:Image { src = srcs[1] }
    img:set {
        w = lvgl.HOR_RES(),
        h = lvgl.VER_RES(),
        align = { type = lvgl.ALIGN.TOP_MID, x_ofs = 0, y_ofs = 0 },
    }
    if wi ~= 1 then img:add_flag(lvgl.FLAG.HIDDEN) end

    local timer = lvgl.Timer {
        period = w.period,
        cb = function()
            w.cur = w.cur % #srcs + 1
            img:set { src = srcs[w.cur] }
        end,
    }
    if wi ~= 1 then pcall(function() timer:pause() end) end

    wallObjs[wi] = { img = img, timer = timer }
end

local function showWall(k)
    if k < 1 or k > #wallObjs then return end
    for i, o in ipairs(wallObjs) do
        if i == k then
            o.img:clear_flag(lvgl.FLAG.HIDDEN)
            pcall(function() o.timer:resume() end)
        else
            o.img:add_flag(lvgl.FLAG.HIDDEN)
            pcall(function() o.timer:pause() end)
        end
    end
    activeWall = k
    if refreshTime then refreshTime() end
end
`);

  if (hasTime || hasDate) {
    const decls: string[] = [];
    if (hasTime) {
      decls.push(`local timeLabel = lvgl.Label(root, {
    text = "",
    text_font = lvgl.Font("montserrat", 46, "normal"),
    text_color = ${hexColorToLua(firstStyle.timeColor)},
    align = { type = lvgl.ALIGN.TOP_MID, x_ofs = 0, y_ofs = 30 },
})
`);
    }
    if (hasDate) {
      decls.push(`local dateLabel = lvgl.Label(root, {
    text = "",
    text_font = lvgl.Font("montserrat", 13, "normal"),
    text_color = ${hexColorToLua(firstStyle.dateColor)},
    align = { type = lvgl.ALIGN.TOP_MID, x_ofs = 0, y_ofs = 86 },
})
`);
    }

    const secondsBlock = needSecondsTimer
      ? `
clockTimer = lvgl.Timer {
    period = 1000,
    cb = function()
        if not animPaused and infoVisible then refreshTime() end
    end,
}
`
      : '';

    out.push(`
-- ===== 时间 / 日期（叠加在动图上，按当前壁纸样式实时切换）=====
local infoVisible = true
${decls.join('')}
local ZONE_Y = { top = 104, center = 260, bottom = 428 }
local TIME_SIZE = { sm = 36, md = 46, lg = 56 }
local TIME_SIZE_SEC = { sm = 26, md = 33, lg = 40 }
local DATE_SIZE = 13
local LABEL_GAP = 9
local WEEKDAYS = { [1] = "日", [2] = "一", [3] = "二", [4] = "三", [5] = "四", [6] = "五", [7] = "六" }

local function setLabel(label, text, visible, size, color, yOfs, stroke)
    if label == nil then return end
    if not visible then
        label:add_flag(lvgl.FLAG.HIDDEN)
        return
    end
    label:set {
        text = text,
        text_font = lvgl.Font("montserrat", size, "normal"),
        text_color = color,
        align = { type = lvgl.ALIGN.TOP_MID, x_ofs = 0, y_ofs = yOfs },
    }
    if type(label.set_style) == "function" then
        pcall(function()
            if stroke then
                label:set_style { text_outline = { color = color, width = 2 } }
            else
                label:set_style { text_outline = { color = color, width = 0 } }
            end
        end)
    end
    label:clear_flag(lvgl.FLAG.HIDDEN)
end

local function computeLayout(style)
    local showT = style.time.enabled
    local showD = style.date.enabled
    local timeSize = TIME_SIZE[style.time.size] or 46
    if style.time.showSeconds then
        timeSize = TIME_SIZE_SEC[style.time.size] or 33
    end
    local dateSize = DATE_SIZE
    local timeY = nil
    local dateY = nil
    local function place(zone)
        local zoneY = ZONE_Y[zone] or ZONE_Y.top
        if showT and showD and style.time.position == zone and style.date.position == zone then
            local total = timeSize + LABEL_GAP + dateSize
            local top = zoneY - total / 2
            timeY = top + timeSize / 2
            dateY = top + timeSize + LABEL_GAP + dateSize / 2
        else
            if showT and style.time.position == zone then timeY = zoneY end
            if showD and style.date.position == zone then dateY = zoneY end
        end
    end
    place("top")
    place("center")
    place("bottom")
    return timeSize, dateSize, timeY, dateY
end

refreshTime = function()
    local w = WALLS[activeWall]
    if w == nil then return end
    local t = os.time()
    local timeSize, dateSize, timeY, dateY = computeLayout(w)
    local timeText = os.date("%H:%M", t)
    if w.time.showSeconds then timeText = os.date("%H:%M:%S", t) end
    local dateText = os.date(w.date.fmt, t)
    if w.date.includeWeekday then
        local wd = os.date("*t", t).wday
        dateText = dateText .. " 周" .. (WEEKDAYS[wd] or "")
    end
    setLabel(timeLabel, timeText, infoVisible and w.time.enabled and timeY ~= nil, timeSize, w.time.color, math.floor((timeY or 0) - timeSize / 2), w.time.stroke)
    setLabel(dateLabel, dateText, infoVisible and w.date.enabled and dateY ~= nil, dateSize, w.date.color, math.floor((dateY or 0) - dateSize / 2), w.date.stroke)
end

refreshTime()
pcall(function()
    dataman.subscribe("timeMinuteLow", root, function(obj, value)
        refreshTime()
    end)
end)
${secondsBlock}
local function setInfoVisible(v)
    infoVisible = v
    refreshTime()
end
`);
  }

  out.push(`
-- ===== 省电：切页 + 息屏双钩子 =====
local function pauseAll()
    for _, o in ipairs(wallObjs) do
        pcall(function() o.timer:pause() end)
    end
    if clockTimer then pcall(function() clockTimer:pause() end) end
end

local function resumeActive()
    local o = wallObjs[activeWall]
    if o then pcall(function() o.timer:resume() end) end
    if clockTimer and not animPaused then pcall(function() clockTimer:resume() end) end
end

pageOnPause = function()
    pauseAll()
end

pageOnResume = function()
    if animPaused then return end
    resumeActive()
end

function ScreenStateChangedCB(pre, now, reason)
    if pre ~= "ON" and now == "ON" then
        if not animPaused then resumeActive() end
    elseif pre == "ON" and now ~= "ON" then
        pauseAll()
    end
end
`);

  let tap: TapAction = options.tap ?? 'auto';
  if (tap === 'auto') tap = wallCount > 1 ? 'cycle' : 'none';
  if (tap === 'cycle' && wallCount < 2) tap = 'none';
  if (tap === 'info' && !hasTime && !hasDate) tap = 'none';

  if (tap !== 'none') {
    let tapDesc = '';
    let tapBody = '';
    if (tap === 'cycle') {
      tapDesc = '短按切换壁纸';
      tapBody = `    if #wallObjs > 1 then
        showWall(activeWall % #wallObjs + 1)
    end`;
    } else if (tap === 'info') {
      tapDesc = '短按显示 / 隐藏时间日期';
      tapBody = '    setInfoVisible(not infoVisible)';
    } else if (tap === 'anim') {
      tapDesc = '短按暂停 / 继续动画';
      tapBody = `    animPaused = not animPaused
    if animPaused then pauseAll() else resumeActive() end`;
    }
    out.push(`
-- ===== 点击交互：${tapDesc} =====
root:add_flag(lvgl.FLAG.CLICKABLE)

root:onevent(lvgl.EVENT.SHORT_CLICKED, function(obj, code)
${tapBody}
end)
`);
  }

  return out.join('');
}
