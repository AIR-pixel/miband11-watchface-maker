import { Download, ShieldCheck, Stethoscope, WandSparkles, Watch } from 'lucide-react';

export type WorkspaceMode = 'workshop' | 'inspector';

interface HeaderProps {
  mode: WorkspaceMode;
  onModeChange: (mode: WorkspaceMode) => void;
  onExport: () => void;
  exportDisabled?: boolean;
}

export function Header({ mode, onModeChange, onExport, exportDisabled = false }: HeaderProps) {
  return (
    <header className="app-header">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">
          <span className="brand-pill">
            <i />
          </span>
        </span>
        <div className="brand-copy">
          <span className="brand-name">BandCraft</span>
          <span className="brand-sub">小米手环 11 表盘工作台</span>
        </div>
      </div>

      <nav className="mode-switch" role="tablist" aria-label="主工作区切换">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'workshop'}
          className={`mode-tab ${mode === 'workshop' ? 'is-active' : ''}`}
          onClick={() => onModeChange('workshop')}
          data-testid="mode-workshop"
        >
          <WandSparkles size={15} aria-hidden="true" />
          创作工坊
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'inspector'}
          className={`mode-tab ${mode === 'inspector' ? 'is-active' : ''}`}
          onClick={() => onModeChange('inspector')}
          data-testid="mode-inspector"
        >
          <Stethoscope size={15} aria-hidden="true" />
          .face 体检与拆包
        </button>
      </nav>

      {mode === 'workshop' && (
        <div className="header-flow" aria-hidden="true">
          <span className="flow-step is-done">01 素材</span>
          <i />
          <span className="flow-step is-done">02 裁剪</span>
          <i />
          <span className="flow-step is-done">03 样式</span>
          <i />
          <span className="flow-step is-active">04 打包</span>
        </div>
      )}

      <div className="header-right">
        <span className="header-chip header-chip-device">
          <Watch size={14} aria-hidden="true" />
          Xiaomi Band 11 · 212×520
        </span>
        <span className="header-chip header-chip-local">
          <ShieldCheck size={14} aria-hidden="true" />
          纯本地处理
        </span>
        {mode === 'workshop' && (
          <button
            type="button"
            className="btn btn-primary export-btn"
            onClick={onExport}
            disabled={exportDisabled}
            title={exportDisabled ? '请先添加壁纸' : undefined}
          >
            <Download size={16} aria-hidden="true" />
            导出 .face
            <span className="export-soon">{exportDisabled ? '请先添加壁纸' : '纯前端'}</span>
          </button>
        )}
      </div>
    </header>
  );
}
