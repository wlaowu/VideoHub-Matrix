'use client';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { isMatrixAdmin } from '@gitroom/frontend/matrix/web';
import { CollectionRead } from './collection-data';
import './stations.css';

export function CollectionPage({ discovery = false }: { discovery?: boolean }) {
  const user = useUser();
  const read = useFetch();
  if (!isMatrixAdmin(user)) return <p role="alert">该页面仅限矩阵管理员访问。</p>;
  return <CollectionRead discovery={discovery} read={read} />;
}
export function DiscoveryPanel() {
  return <CollectionPage discovery />;
}
