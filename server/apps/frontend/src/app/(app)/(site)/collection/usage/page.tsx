import { CollectionPage } from '@gitroom/frontend/components/matrix/collection';
export const dynamic = 'force-dynamic';
export const metadata = { title: '消费统计 · VideoHub Matrix' };
export default function Page() {
  return <CollectionPage view="usage" />;
}
