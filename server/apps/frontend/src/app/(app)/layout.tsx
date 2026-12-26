import '../global.scss';
import 'react-tooltip/dist/react-tooltip.css';
import clsx from 'clsx';
import { cookies } from 'next/headers';
import { ReactNode } from 'react';
import LayoutContext from '@gitroom/frontend/components/layout/layout.context';
import { HtmlComponent } from '@gitroom/frontend/components/layout/html.component';
import { ChangeDirClient } from '@gitroom/frontend/components/new-layout/change.dir.client';
import { jakartaSans } from '@gitroom/frontend/fonts/plus-jakarta-sans/plus.jakarta.sans.font';
import { VariableContextComponent } from '@gitroom/react/helpers/variable.context';
import {
  cookieName,
  fallbackLng,
} from '@gitroom/react/translation/i18n.config';

export const dynamic = 'force-dynamic';
export const metadata = { icons: { icon: '/favicon.ico' } };

export default async function AppLayout({ children }: { children: ReactNode }) {
  const language = (await cookies()).get(cookieName)?.value || fallbackLng;
  return (
    <html lang={language}>
      <body
        className={clsx(jakartaSans.className, 'dark text-primary !bg-primary')}
      >
        <ChangeDirClient />
        <VariableContextComponent
          environment={process.env.NODE_ENV}
          backendUrl={process.env.NEXT_PUBLIC_BACKEND_URL!}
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
