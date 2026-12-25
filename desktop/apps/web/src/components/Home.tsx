import { LayoutPanelLeft } from 'lucide-react';
import { Button as PrimitiveButton } from './ui/primitives/button';

export function Home({ name, openSettings }: { name: string; openSettings: () => void }) {
  return (
    <>
      <header className="page-header">
        <div>
          <p className="breadcrumb">工作空间</p>
          <h1>{name}</h1>
          <p className="secondary">从这里开始，安排你的工作。</p>
        </div>
      </header>
      <section className="empty-workspace" aria-labelledby="empty-title">
        <div className="workspace-symbol">
          <LayoutPanelLeft size={42} strokeWidth={1.3} aria-hidden="true" />
        </div>
        <h2 id="empty-title">你的工作空间已就绪</h2>
        <p>这里还没有内容。可以先设置工作区名称和喜欢的外观。</p>
        <PrimitiveButton variant="default" onClick={openSettings}>
          打开设置
        </PrimitiveButton>
      </section>
      <div className="quiet-note">
        <span className="status-dot" />
        设置保存在当前 Windows 用户的本机目录。
      </div>
    </>
  );
}
