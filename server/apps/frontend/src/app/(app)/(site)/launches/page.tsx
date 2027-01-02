export const dynamic = 'force-dynamic';
import { MatrixCalendar } from '@gitroom/frontend/components/matrix/calendar';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: '发布日历 · VideoHub Matrix',
  description: '',
};
export default async function Index() {
  return <MatrixCalendar />;
}
