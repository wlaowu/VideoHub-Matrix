export const dynamic = 'force-dynamic';
import { MatrixCalendar } from '@gitroom/frontend/components/matrix/calendar';
import { Metadata } from 'next';
import { isGeneralServerSide } from '@gitroom/helpers/utils/is.general.server.side';
export const metadata: Metadata = {
  title: `${isGeneralServerSide() ? 'Postiz Calendar' : 'Gitroom Launches'}`,
  description: '',
};
export default async function Index() {
  return <MatrixCalendar />;
}
