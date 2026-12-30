import { Workstations } from '@gitroom/frontend/components/matrix/workstations';
export const dynamic = 'force-dynamic';
export const metadata = { title: '运营总览 · VideoHub Matrix' };
export default function Page() {
  return <Workstations view="overview" />;
}
