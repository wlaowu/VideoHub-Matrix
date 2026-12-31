import { MatrixLoadingState } from '@gitroom/frontend/components/matrix/ui';

export default function Loading() {
  return (
    <main className="vh-loading-route" aria-label="页面加载中">
      <MatrixLoadingState label="正在准备页面…" />
    </main>
  );
}
