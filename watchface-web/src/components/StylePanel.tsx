import { useState } from 'react';
import {
  CalendarDays,
  Check,
  Clock3,
  Info,
  LoaderCircle,
  MoonStar,
  RotateCcw,
  Sparkles,
  Type,
} from 'lucide-react';
import {
  AOD_COLOR_PRESETS,
  COLOR_PRESETS,
  DATE_FORMAT_LABELS,
} from '../domain/constants';
import type {
  AodConfig,
  DateFormat,
  DateStyle,
  TextPosition,
  TimeSize,
  TimeStyle,
} from '../domain/types';
import { formatDateText } from '../render/watchfaceRenderer';
import { useToast } from '../state/ToastContext';
import { useWorkshop } from '../state/WorkshopContext';
import {
  ColorPicker,
  Segmented,
  Toggle,
  type SegmentedOption,
} from './Controls';

interface StylePanelProps {
  layoutBusy: boolean;
  onSmartLayout: () => void;
}

const POSITION_OPTIONS: Array<SegmentedOption<TextPosition>> = [
  { value: 'top', label: '顶部' },
  { value: 'center', label: '居中' },
  { value: 'bottom', label: '底部' },
];

const SIZE_OPTIONS: Array<SegmentedOption<TimeSize>> = [
  { value: 'sm', label: '小' },
  { value: 'md', label: '中' },
  { value: 'lg', label: '大' },
];

const FORMAT_OPTIONS: Array<SegmentedOption<DateFormat>> = (
  Object.keys(DATE_FORMAT_LABELS) as DateFormat[]
).map((format) => ({ value: format, label: DATE_FORMAT_LABELS[format] }));

export function StylePanel({ layoutBusy, onSmartLayout }: StylePanelProps) {
  const { state, active, dispatch } = useWorkshop();
  const { notify } = useToast();
  const [tab, setTab] = useState<'text' | 'aod'>('text');

  if (!active) return null;

  const { time, date } = active.style;
  const aod = active.aod;
  const masterOn = state.aodMasterEnabled;

  const updateTime = (patch: Partial<TimeStyle>) => {
    dispatch({ type: 'updateTime', id: active.id, patch });
  };
  const updateDate = (patch: Partial<DateStyle>) => {
    dispatch({ type: 'updateDate', id: active.id, patch });
  };
  const updateAod = (patch: Partial<AodConfig>) => {
    dispatch({ type: 'updateAod', id: active.id, patch });
  };

  const handleResetStyle = () => {
    dispatch({ type: 'resetStyle', id: active.id });
    notify('已重置当前壁纸的文字与 AOD 样式', 'info');
  };

  return (
    <section className="inspector-card" aria-label="主屏文字与息屏设置">
      <div className="inspector-tabs">
        <div className="tab-group" role="tablist" aria-label="样式设置">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'text'}
            className={`tab-btn ${tab === 'text' ? 'is-active' : ''}`}
            onClick={() => setTab('text')}
          >
            <Type size={14} aria-hidden="true" />
            主屏文字
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'aod'}
            className={`tab-btn ${tab === 'aod' ? 'is-active' : ''}`}
            onClick={() => setTab('aod')}
          >
            <MoonStar size={14} aria-hidden="true" />
            息屏 AOD
            {!masterOn && <span className="tab-off-dot" title="AOD 总开关已关闭" />}
          </button>
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={handleResetStyle}
          title="重置当前壁纸的文字与 AOD 样式"
          aria-label="重置当前壁纸的文字与 AOD 样式"
        >
          <RotateCcw size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="inspector-body" role="tabpanel">
        {tab === 'text' ? (
          <>
            <div className="ai-palette-card">
              <div className="ai-palette-copy">
                <span className="ai-badge">
                  <Sparkles size={12} aria-hidden="true" />
                  构图分析
                </span>
                <strong>智能构图与避让</strong>
                <span>纹理避让与可读性分析 · WCAG 对比度配色</span>
              </div>
              <button
                type="button"
                className="btn btn-dark btn-xs"
                onClick={onSmartLayout}
                disabled={layoutBusy}
              >
                {layoutBusy ? (
                  <LoaderCircle size={13} className="spin" aria-hidden="true" />
                ) : (
                  <Sparkles size={13} aria-hidden="true" />
                )}
                {layoutBusy ? '分析中…' : '一键构图'}
              </button>
            </div>

            {active.aiNote && (
              <div className="ai-layout-note" role="status">
                <span className="ai-layout-note-tag">构图说明</span>
                <p title={active.aiNote}>{active.aiNote}</p>
              </div>
            )}

            <div className="style-section">
              <div className="section-head">
                <div className="section-name">
                  <span className="mini-icon" aria-hidden="true">
                    <Clock3 size={14} />
                  </span>
                  <h3>时间</h3>
                  <span className="section-preview">{time.showSeconds ? 'HH:mm:ss' : 'HH:mm'}</span>
                </div>
                <Toggle
                  checked={time.enabled}
                  onChange={(enabled) => updateTime({ enabled })}
                  label="显示主屏时间"
                />
              </div>
              <div className={`section-body ${time.enabled ? '' : 'is-disabled'}`}>
                <div className="field-row">
                  <span className="field-label">位置</span>
                  <Segmented
                    size="sm"
                    ariaLabel="时间位置"
                    options={POSITION_OPTIONS}
                    value={time.position}
                    onChange={(position) => updateTime({ position })}
                  />
                </div>
                <div className="field-row">
                  <span className="field-label">字号</span>
                  <Segmented
                    size="sm"
                    ariaLabel="时间字号"
                    options={SIZE_OPTIONS}
                    value={time.size}
                    onChange={(size) => updateTime({ size })}
                  />
                </div>
                <div className="field-row">
                  <span className="field-label">颜色</span>
                  <ColorPicker
                    label="时间"
                    value={time.color}
                    presets={COLOR_PRESETS}
                    onChange={(color) => updateTime({ color })}
                  />
                </div>
                <div className="field-row">
                  <span className="field-label">秒数</span>
                  <button
                    type="button"
                    className={`chip-check ${time.showSeconds ? 'is-on' : ''}`}
                    aria-pressed={time.showSeconds}
                    onClick={() => updateTime({ showSeconds: !time.showSeconds })}
                  >
                    <span className="chip-check-box">
                      {time.showSeconds && <Check size={11} aria-hidden="true" />}
                    </span>
                    显示秒数（模拟时间跳动）
                  </button>
                </div>
              </div>
            </div>

            <div className="style-section">
              <div className="section-head">
                <div className="section-name">
                  <span className="mini-icon mini-icon-warm" aria-hidden="true">
                    <CalendarDays size={14} />
                  </span>
                  <h3>日期</h3>
                  <span className="section-preview">{formatDateText(new Date(), date.format)}</span>
                </div>
                <Toggle
                  checked={date.enabled}
                  onChange={(enabled) => updateDate({ enabled })}
                  label="显示主屏日期"
                />
              </div>
              <div className={`section-body ${date.enabled ? '' : 'is-disabled'}`}>
                <div className="field-row">
                  <span className="field-label">位置</span>
                  <Segmented
                    size="sm"
                    ariaLabel="日期位置"
                    options={POSITION_OPTIONS}
                    value={date.position}
                    onChange={(position) => updateDate({ position })}
                  />
                </div>
                <div className="field-row">
                  <span className="field-label">格式</span>
                  <Segmented
                    size="sm"
                    ariaLabel="日期格式"
                    options={FORMAT_OPTIONS}
                    value={date.format}
                    onChange={(format) => updateDate({ format })}
                  />
                </div>
                <div className="field-row">
                  <span className="field-label">颜色</span>
                  <ColorPicker
                    label="日期"
                    value={date.color}
                    presets={COLOR_PRESETS}
                    onChange={(color) => updateDate({ color })}
                  />
                </div>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="aod-master-card">
              <span className="aod-master-icon" aria-hidden="true">
                <MoonStar size={17} />
              </span>
              <div className="aod-master-copy">
                <strong>息屏显示 AOD</strong>
                <span>总开关 · 关闭后所有壁纸在息屏时保持黑屏</span>
              </div>
              <Toggle
                checked={masterOn}
                onChange={(enabled) => dispatch({ type: 'setAodMaster', enabled })}
                label="全局启用息屏显示"
              />
            </div>

            {!masterOn ? (
              <div className="aod-empty">
                <span className="aod-empty-art" aria-hidden="true">
                  <MoonStar size={22} />
                </span>
                <strong>AOD 预览已关闭</strong>
                <p>开启上方总开关后，可为每张壁纸配置纯黑底极简 AOD 显示。</p>
              </div>
            ) : (
              <>
                <div className="aod-wallpaper-row">
                  <div>
                    <strong>当前壁纸参与 AOD</strong>
                    <span>可逐张开关；整包共用 1 个 AOD 屏，导出取第一张启用壁纸的参数</span>
                  </div>
                  <Toggle
                    checked={aod.enabled}
                    onChange={(enabled) => updateAod({ enabled })}
                    label="当前壁纸参与息屏显示"
                  />
                </div>

                {aod.enabled ? (
                  <div className="aod-controls">
                    <div className="aod-spec-banner">
                      <span className="aod-spec-screen" aria-hidden="true">
                        <i />
                      </span>
                      <div>
                        <strong>AOD 预览规范 · 纯黑底极简样式</strong>
                        <span>仅点亮静态时间与日期，不加载动态壁纸、不显示秒数</span>
                      </div>
                    </div>

                    <div className="field-row">
                      <span className="field-label">显示内容</span>
                      <div className="chip-row">
                        <button
                          type="button"
                          className={`chip-check ${aod.showTime ? 'is-on' : ''}`}
                          aria-pressed={aod.showTime}
                          onClick={() => updateAod({ showTime: !aod.showTime })}
                        >
                          <span className="chip-check-box">
                            {aod.showTime && <Check size={11} aria-hidden="true" />}
                          </span>
                          时间
                        </button>
                        <button
                          type="button"
                          className={`chip-check ${aod.showDate ? 'is-on' : ''}`}
                          aria-pressed={aod.showDate}
                          onClick={() => updateAod({ showDate: !aod.showDate })}
                        >
                          <span className="chip-check-box">
                            {aod.showDate && <Check size={11} aria-hidden="true" />}
                          </span>
                          日期
                        </button>
                      </div>
                    </div>

                    <div className="field-row">
                      <span className="field-label">文字颜色</span>
                      <ColorPicker
                        label="AOD 文字"
                        value={aod.color}
                        presets={AOD_COLOR_PRESETS}
                        onChange={(color) => updateAod({ color })}
                      />
                    </div>

                    <div className="field-row field-row-range">
                      <span className="field-label">时间 Y</span>
                      <input
                        type="range"
                        className="range"
                        min={0}
                        max={440}
                        step={4}
                        value={aod.timeY}
                        aria-label="AOD 时间 Y 偏移"
                        onChange={(event) => updateAod({ timeY: Number(event.target.value) })}
                      />
                      <span className="range-value">{aod.timeY}</span>
                    </div>

                    <div className="field-row field-row-range">
                      <span className="field-label">日期 Y</span>
                      <input
                        type="range"
                        className="range"
                        min={0}
                        max={460}
                        step={4}
                        value={aod.dateY}
                        aria-label="AOD 日期 Y 偏移"
                        onChange={(event) => updateAod({ dateY: Number(event.target.value) })}
                      />
                      <span className="range-value">{aod.dateY}</span>
                    </div>

                    <div className="field-row">
                      <span className="field-label">底图</span>
                      <div className="chip-row">
                        <button
                          type="button"
                          className={`chip-check ${aod.bgMode === 'black' ? 'is-on' : ''}`}
                          aria-pressed={aod.bgMode === 'black'}
                          onClick={() =>
                            updateAod({ bgMode: aod.bgMode === 'black' ? 'none' : 'black' })
                          }
                        >
                          <span className="chip-check-box">
                            {aod.bgMode === 'black' && <Check size={11} aria-hidden="true" />}
                          </span>
                          纯黑底图（+431KB）
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="aod-wallpaper-off">
                    <strong>此壁纸已退出 AOD</strong>
                    <p>切换到息屏预览时会保持黑屏。重新开启后即可继续使用当前 AOD 配置。</p>
                  </div>
                )}

                <p className="aod-note">
                  <Info size={12} aria-hidden="true" />
                  导出时写入真二进制 AOD 子工程（Shape=30/32，AOD 屏不运行 Lua）；总开关开启且至少一张壁纸启用时，整包共用 1 个 AOD 屏，参数取第一张启用 AOD 的壁纸。
                </p>
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}
