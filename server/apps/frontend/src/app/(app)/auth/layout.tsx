export const dynamic = 'force-dynamic';
import { headers } from 'next/headers';
import { ReactNode } from 'react';
import { LogoTextComponent } from '@gitroom/frontend/components/ui/logo-text.component';
import { MantineWrapper } from '@gitroom/react/helpers/mantine.wrapper';
import { Toaster } from '@gitroom/react/toaster/toaster';
export default async function AuthLayout({ children }: { children: ReactNode }) {
  if ((await headers()).get('x-matrix-surface') === 'workspace')
    return (
      <MantineWrapper>
        <Toaster />
        <div className="vh-login" data-matrix-theme="emerald">
          <div className="vh-login-card">
            <div className="vh-brand">
              <img src="/icons/videohub.svg" width="36" height="36" alt="" />
              <span>
                VideoHub <strong>Matrix</strong>
              </span>
            </div>
            {children}
          </div>
        </div>
      </MantineWrapper>
    );
  return (
    <MantineWrapper>
      <Toaster />
      <div className="bg-[#0E0E0E] flex flex-1 p-[12px] justify-center min-h-screen w-screen text-white">
        <div className="flex flex-col py-[40px] px-[20px] flex-1 lg:w-[600px] lg:flex-none rounded-[12px] text-white p-[12px] bg-[#1A1919]">
          <div className="w-full max-w-[440px] mx-auto justify-center gap-[20px] h-full flex flex-col text-white">
            <LogoTextComponent />
            <div className="flex">{children}</div>
          </div>
        </div>
      </div>
    </MantineWrapper>
  );
}
