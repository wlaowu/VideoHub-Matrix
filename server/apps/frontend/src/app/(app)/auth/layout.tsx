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
                <img src="/icons/videohub.svg" width="36" height="36" alt="" />
                <span>
                  VideoHub <strong>Matrix</strong>
                </span>
              </div>
              <div className="vh-brand-copy">
                <p>视频矩阵工作台</p>
                <span>在同一工作区管理工作站、采集记录与频道排期。</span>
              </div>
              <svg aria-hidden="true" className="vh-brand-art" viewBox="0 0 480 302" fill="none">
                <defs>
                  <pattern id="matrix-grid" width="32" height="32" patternUnits="userSpaceOnUse">
                    <circle cx="1" cy="1" r="1" fill="#97e9d3" opacity=".35" />
                  </pattern>
                  <linearGradient id="matrix-film" x1="0" x2="1" y1="1" y2="0">
                    <stop stopColor="#41ceb0" stopOpacity=".04" />
                    <stop offset="1" stopColor="#5bffd3" stopOpacity=".38" />
                  </linearGradient>
                </defs>
                <rect width="480" height="302" fill="url(#matrix-grid)" />
                <g transform="translate(82 54) skewY(-12)">
                  {[0, 1, 2].map((i) => (
                    <g key={i} transform={`translate(${i * 51} ${i * 38})`}>
                      <rect
                        width="214"
                        height="136"
                        rx="14"
                        fill="#113e40"
                        stroke="#60ceac"
                        strokeOpacity={0.36 + i * 0.24}
                      />
                      <rect width="214" height="136" rx="14" fill="url(#matrix-film)" />
                      {Array.from({ length: 9 }, (_, j) => (
                        <rect
                          key={j}
                          x={15 + j * 21}
                          y="12"
                          width="11"
                          height="5"
                          rx="1.5"
                          fill="#9df9d7"
                          opacity=".42"
                        />
                      ))}
                      {Array.from({ length: 9 }, (_, j) => (
                        <rect
                          key={j}
                          x={15 + j * 21}
                          y="119"
                          width="11"
                          height="5"
                          rx="1.5"
                          fill="#9df9d7"
                          opacity=".42"
                        />
                      ))}
                    </g>
                  ))}
                  <path
                    d="M194 123Q194 118 199 121L233 141Q238 144 233 147L199 167Q194 170 194 165Z"
                    fill="#b3ffdf"
                  />
                </g>
              </svg>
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
            <LogoTextComponent />
            <div className="flex">{children}</div>
          </div>
        </div>
      </div>
    </MantineWrapper>
  );
}
