import type { ReactNode } from 'react';
import './global.css';
export const metadata = { title: 'VideoHub Matrix · 采集管理' };
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
