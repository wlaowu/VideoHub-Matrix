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
        <main className="vh-login" data-matrix-theme="emerald">
          <div className="vh-login-frame">
            <div className="vh-login-brand">
              <div className="vh-brand">
                <img
                  className="vh-brand-lockup"
                  src="/logo-dark.svg"
                  width="204"
                  height="40"
                  alt="VideoHub Matrix"
                />
              </div>
              <div className="vh-brand-copy">
                <p>视频矩阵工作台</p>
                <span>在同一工作区管理工作站、采集记录与频道排期。</span>
              </div>
              <img
                className="vh-brand-art"
                src="/icons/matrix-timeline.svg"
                width={432}
                height={242}
                alt=""
              />
            </div>
            <div className="vh-login-card">{children}</div>
          </div>
        </main>
      </MantineWrapper>
    );
  return (
    <MantineWrapper>
      <Toaster />
      <div className="bg-[#0E0E0E] flex flex-1 p-[12px] justify-center min-h-screen w-screen text-white">
        <div className="flex flex-col py-[40px] px-[20px] flex-1 lg:w-[600px] lg:flex-none rounded-[12px] text-white p-[12px] bg-[#1A1919]">
          <div className="w-full max-w-[440px] mx-auto justify-center gap-[20px] h-full flex flex-col text-white">
            <LogoTextComponent dark />
            <div className="flex">{children}</div>
          </div>
        </div>
      </div>
    </MantineWrapper>
  );
}
