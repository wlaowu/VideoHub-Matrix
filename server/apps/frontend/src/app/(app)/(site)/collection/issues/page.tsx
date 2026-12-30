import { CollectionPage } from '@gitroom/frontend/components/matrix/collection';
export const dynamic = 'force-dynamic';
export const metadata = { title: '异常原单 · VideoHub Matrix' };
export default function Page() {
  return <CollectionPage view="issues" />;
}
