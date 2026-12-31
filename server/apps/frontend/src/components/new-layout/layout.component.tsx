'use client';

import { Button } from '@gitroom/frontend/components/matrix/ui';
import React, { ReactNode, useCallback, useEffect, useState } from 'react';
import { Logo } from '@gitroom/frontend/components/new-layout/logo';
const ModeComponent = dynamic(() => import('@gitroom/frontend/components/layout/mode.component'), {
  ssr: false,
});

import clsx from 'clsx';
import dynamic from 'next/dynamic';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { redirect, usePathname } from 'next/navigation';
import useSWR, { SWRConfig } from 'swr';
import { ToolTip } from '@gitroom/frontend/components/layout/top.tip';
import { Toaster } from '@gitroom/react/toaster/toaster';
import { ContextWrapper } from '@gitroom/frontend/components/layout/user.context';
import { MantineWrapper } from '@gitroom/react/helpers/mantine.wrapper';
import { Title } from '@gitroom/frontend/components/layout/title';
import { TopMenu } from '@gitroom/frontend/components/layout/top.menu';
import { LanguageComponent } from '@gitroom/frontend/components/layout/language.component';
import NotificationComponent from '@gitroom/frontend/components/notifications/notification.component';
import { setUserTimezone } from '@gitroom/frontend/components/layout/set.timezone';
import { MatrixWorkspace } from '@gitroom/frontend/components/matrix/workspace';
import { isMatrixPage, isMatrixMember, landingPage } from '@gitroom/frontend/matrix/web';
import { LogoutComponent } from '@gitroom/frontend/components/layout/logout.component';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export const LayoutComponent = ({ children }: { children: ReactNode }) => {
  const fetch = useFetch();

  const t = useT();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);
  const load = useCallback(
    async (path: string) => {
      const response = await fetch(path);
      if (!response.ok) throw new Error('Cannot load current user');
      const user = await response.json();
      if (!isMatrixMember(user)) throw new Error('Access denied');
      return user;
    },
    [fetch],
  );
  const { data: user, error } = useSWR('/user/self', load, {
    // set before anything renders a date in the user's timezone
    onSuccess: (data) => setUserTimezone(data?.timezoneName),
    revalidateOnFocus: true,
    revalidateOnReconnect: true,
    refreshInterval: 15000,
    refreshWhenOffline: false,
    refreshWhenHidden: false,
  });

  if (error) {
    return (
      <MantineWrapper>
        <Toaster />
        <div className="flex items-center gap-[12px] p-[20px]">
          <span role="alert">{t('access_denied', 'Unable to verify access.')}</span>
          <LogoutComponent isShort />
        </div>
      </MantineWrapper>
    );
  }
  if (!user)
    return (
      <MantineWrapper>
        <Toaster />
        <main className="vh-loading-screen" role="status" aria-live="polite" aria-busy="true">
          <Logo />
          <div>
            <strong>VideoHub Matrix</strong>
            <span>正在核对工作区…</span>
          </div>
        </main>
      </MantineWrapper>
    );
  if (pathname === '/') redirect(landingPage(user));

  return (
    <SWRConfig
      key={[user.orgId, user.memberId, user.accessRevision].join('/')}
      value={{ provider: () => new Map() }}
    >
      <ContextWrapper user={user}>
        <MantineWrapper>
          <ToolTip />
          <Toaster />
          {isMatrixPage(pathname) ? (
            <MatrixWorkspace route={pathname}>{children}</MatrixWorkspace>
          ) : (
            <div className="flex flex-col min-h-screen min-w-screen text-newTextColor p-[12px] mobile:p-[8px] mobile:pb-[80px]">
              <div className="flex-1 flex gap-[8px] mobile:gap-0">
                {menuOpen && (
                  <div
                    className="hidden mobile:block fixed inset-0 bg-newBackdrop opacity-60 z-[490]"
                    onClick={() => setMenuOpen(false)}
                  />
                )}
                <div
                  className={clsx(
                    'flex flex-col bg-newBgColorInner w-[80px] rounded-[12px] mobile:fixed mobile:top-0 mobile:bottom-0 mobile:start-0 mobile:z-[491] mobile:rounded-none mobile:overflow-y-auto mobile:overflow-x-hidden',
                    !menuOpen && 'mobile:hidden',
                  )}
                  onClick={() => setMenuOpen(false)}
                >
                  <div
                    id="left-menu"
                    className="fixed h-full w-[64px] start-[20px] flex flex-1 top-0 mobile:static mobile:h-auto mobile:min-h-full mobile:mx-auto"
                  >
                    <div className="flex flex-col h-full gap-[32px] mobile:gap-[16px] flex-1 min-w-0 pt-[12px] pb-[20px] mobile:pb-[12px]">
                      <div className="flex justify-center">
                        <Logo />
                      </div>
                      <TopMenu />
                    </div>
                  </div>
                </div>
                <div className="flex-1 min-w-0 bg-newBgLineColor rounded-[12px] overflow-hidden flex flex-col gap-[1px] blurMe">
                  {/* relative: the notifications popup spans this bar on phones */}
                  <div className="relative flex bg-newBgColorInner h-[80px] mobile:h-[64px] px-[20px] mobile:px-[12px] gap-[12px] items-center">
                    <Button
                      variant="icon"
                      className="hidden mobile:flex -ms-[6px]"
                      onClick={() => setMenuOpen(true)}
                      aria-label="Open menu"
                    >
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="22"
                        height="22"
                        viewBox="0 0 24 24"
                        fill="none"
                      >
                        <path
                          d="M3 6H21M3 12H21M3 18H21"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                        />
                      </svg>
                    </Button>
                    <div className="text-[24px] mobile:text-[20px] font-[600] flex flex-1 min-w-0">
                      <Title />
                    </div>
                    <div className="flex gap-[20px] mobile:gap-[10px] items-center text-textItemBlur">
                      <div className="hover:text-newTextColor">
                        <ModeComponent />
                      </div>
                      <div className="w-[1px] h-[20px] bg-blockSeparator mobile:hidden" />
                      <LanguageComponent />
                      <LogoutComponent isShort />
                      <NotificationComponent />
                    </div>
                  </div>
                  <div className="flex flex-1 min-w-0 gap-[1px] mobile:flex-col">{children}</div>
                </div>
              </div>
            </div>
          )}
        </MantineWrapper>
      </ContextWrapper>
    </SWRConfig>
  );
};
