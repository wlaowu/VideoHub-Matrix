'use client';

import { ReactNode, useCallback } from 'react';
import { FetchWrapperComponent } from '@gitroom/helpers/utils/custom.fetch';
import { matrixHome, matrixRequest } from '@gitroom/frontend/matrix/web';
import { useVariables } from '@gitroom/react/helpers/variable.context';
export function setCookie(cname: string, cvalue: string, exdays: number) {
  if (typeof document === 'undefined') {
    return;
  }
  const d = new Date();
  d.setTime(d.getTime() + exdays * 24 * 60 * 60 * 1000);
  const expires = 'expires=' + d.toUTCString();
  document.cookie = cname + '=' + cvalue + ';' + expires + ';path=/';
}
export default function LayoutContext({ children }: { children: ReactNode }) {
  const { backendUrl } = useVariables();
  const afterRequest = useCallback(
    async (url: string, options: RequestInit, response: Response) => {
      if (response.headers.get('x-matrix-password-required') === '1') {
        window.location.replace('/auth/change-password');
      } else if (url === '/user/change-password' && response.ok) {
        window.location.replace('/auth/login');
      } else if (url === '/auth/login') {
        if (response.ok) window.location.href = matrixHome;
      } else if (
        response.status === 401 ||
        response.headers.get('logout') ||
        (url === '/user/logout' && response.ok)
      ) {
        window.location.href = '/auth/logout';
      }
      return true;
    },
    []
  );
  return (
    <FetchWrapperComponent
      baseUrl={backendUrl}
      beforeRequest={matrixRequest}
      afterRequest={afterRequest}
    >
      {children}
    </FetchWrapperComponent>
  );
}
