import { useState } from 'react';
import { ImagePlus, LoaderCircle, Plus, WandSparkles } from 'lucide-react';
import { suggestLayoutForWallpaper } from '../media/layoutEngine';
import { useToast } from '../state/ToastContext';
import { useWorkshop } from '../state/WorkshopContext';
import { CropEditor } from './CropEditor';
import { StorageMeter } from './StorageMeter';
import { StylePanel } from './StylePanel';
import { WallpaperRail } from './WallpaperRail';

interface WorkbenchProps {
  onPick: () => void;
  importing: boolean;
  onOpenWorkshop: () => void;
}

export function Workbench({ onPick, importing, onOpenWorkshop }: WorkbenchProps) {
  const { active, dispatch } = useWorkshop();
  const { notify } = useToast();
  const [layoutBusy, setLayoutBusy] = useState(false);

  const handleSmartLayout = async () => {
    if (!active || layoutBusy) return;
    setLayoutBusy(true);
    try {
      const suggestion = await suggestLayoutForWallpaper(active);
      if (!suggestion) {
        notify('当前画面尚未就绪，请稍后再试', 'error');
        return;
      }
      dispatch({ type: 'applyLayout', id: active.id, suggestion });
      notify(`构图分析已应用：${suggestion.explanation}`, 'success');
    } catch {
      notify('构图分析失败，请重试', 'error');
    } finally {
      setLayoutBusy(false);
    }
  };

  return (
    <section className="workbench" aria-label="表盘设计工作台">
      <WallpaperRail onPick={onPick} importing={importing} onOpenWorkshop={onOpenWorkshop} />

      {active ? (
        <div className="editor-grid">
          <CropEditor />
          <StylePanel layoutBusy={layoutBusy} onSmartLayout={handleSmartLayout} />
        </div>
      ) : (
        <div className="empty-workspace">
          <span className="empty-art" aria-hidden="true">
            <ImagePlus size={28} />
          </span>
          <h2>还没有壁纸，导入素材或直接用模板创作</h2>
          <p>
            拖入文件或打开程序化模板工坊。图片、GIF、短视频与 Canvas 2D 动态模板都只在浏览器本地处理，不会上传到任何服务器。
          </p>
          <div className="empty-tags">
            <span>PNG / JPG / WebP</span>
            <span>GIF 动图</span>
            <span>MP4 / WebM / MOV</span>
            <span>4 套程序化动态模板</span>
          </div>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={onPick} disabled={importing}>
              {importing ? (
                <LoaderCircle size={16} className="spin" aria-hidden="true" />
              ) : (
                <Plus size={16} aria-hidden="true" />
              )}
              {importing ? '正在本地解析…' : '选择素材'}
            </button>
            <button type="button" className="btn btn-secondary" onClick={onOpenWorkshop}>
              <WandSparkles size={16} aria-hidden="true" />
              程序化模板创作
            </button>
          </div>
        </div>
      )}

      <StorageMeter />
    </section>
  );
}
