import '../global.scss';
import '@gitroom/frontend/components/matrix/workspace.css';
import { WorkspaceLanguage } from '@gitroom/frontend/components/matrix/language';
import 'react-tooltip/dist/react-tooltip.css';
import { cookies, headers } from 'next/headers';
import { ReactNode } from 'react';
import LayoutContext from '@gitroom/frontend/components/layout/layout.context';
import { HtmlComponent } from '@gitroom/frontend/components/layout/html.component';
import { ChangeDirClient } from '@gitroom/frontend/components/new-layout/change.dir.client';
import '@gitroom/frontend/fonts/matrix/typography.css';
import { VariableContextComponent } from '@gitroom/react/helpers/variable.context';
import { cookieName, fallbackLng } from '@gitroom/react/translation/i18n.config';

export const dynamic = 'force-dynamic';
export async function generateMetadata() {
  return {
    icons: {
      icon:
        (await headers()).get('x-matrix-surface') === 'workspace'
          ? '/icons/videohub.svg'
          : '/favicon.ico',
    },
  };
}

export default async function AppLayout({ children }: { children: ReactNode }) {
  const workspace = (await headers()).get('x-matrix-surface') === 'workspace';
  const language = workspace ? 'zh' : (await cookies()).get(cookieName)?.value || fallbackLng;
  // Direct NEXT_PUBLIC_* access is inlined by Next. Prefer the public API URL
  // supplied to `next start`, keeping the build value for build-only configs.
  const backendUrl =
    Reflect.get(process.env, 'NEXT_PUBLIC_BACKEND_URL') || process.env.NEXT_PUBLIC_BACKEND_URL!;
  return (
    <html lang={language}>
      <body
        className={
          workspace ? 'matrix-fonts light vh-surface' : 'matrix-fonts dark text-primary !bg-primary'
        }
      >
        {workspace ? <WorkspaceLanguage /> : <ChangeDirClient />}
        <VariableContextComponent
          environment={process.env.NODE_ENV}
          backendUrl={backendUrl}
          frontEndUrl={process.env.FRONTEND_URL!}
          isSecured={process.env.NOT_SECURED !== 'true'}
          language={language}
          isGeneral={true}
          storageProvider="local"
          uploadDirectory=""
          cloudflareUrl=""
          mainUrl=""
          plontoKey=""
          stripeClient=""
          isChatBase={false}
          billingEnabled={false}
          discordUrl=""
          genericOauth={false}
          oauthLogoUrl=""
          oauthDisplayName=""
          dub={false}
          facebookPixel=""
          xPixel=""
          xPixelEvents=""
          linkedinPixel=""
          linkedinPixelEvents=""
          telegramBotName=""
          neynarClientId=""
          appleClientId=""
          disableImageCompression={true}
          disableXAnalytics={true}
          sentryDsn=""
          extensionId=""
          automations={false}
          mediaProcessing={false}
        >
          <HtmlComponent />
          <LayoutContext>{children}</LayoutContext>
        </VariableContextComponent>
      </body>
    </html>
  );
}
