import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getCookieUrlFromDomain } from '@gitroom/helpers/subdomain/subdomain.management';
import { isMatrixPage, matrixHome } from '@gitroom/frontend/matrix/web';
import acceptLanguage from 'accept-language';
import { cookieName, headerName, languages } from '@gitroom/react/translation/i18n.config';
acceptLanguage.languages(languages);

export function proxy(request: NextRequest) {
  const { pathname, href } = request.nextUrl;
  const authCookie = request.cookies.get('auth')?.value || request.headers.get('auth');
  const login = pathname === '/auth' || pathname === '/auth/login';

  if (pathname === '/auth/register') {
    return NextResponse.redirect(new URL('/auth/login', href));
  }
  if (pathname === '/auth/logout') {
    const response = NextResponse.redirect(new URL('/auth/login', href));
    for (const name of ['auth', 'showorg', 'impersonate']) {
      response.cookies.set(name, '', {
        path: '/',
        secure: process.env.NOT_SECURED !== 'true',
        httpOnly: true,
        sameSite: 'lax',
        maxAge: 0,
        domain: getCookieUrlFromDomain(process.env.FRONTEND_URL!),
      });
    }
    return response;
  }

  if (
    !login &&
    pathname !== '/auth/change-password' &&
    pathname !== '/' &&
    !isMatrixPage(pathname)
  ) {
    return new NextResponse(null, { status: 404 });
  }
  if (!authCookie && !login) {
    return NextResponse.redirect(new URL('/auth', href));
  }
  if (authCookie && (login || pathname === '/')) {
    return NextResponse.redirect(new URL(matrixHome, href));
  }

  const lng = request.cookies.has(cookieName)
    ? acceptLanguage.get(request.cookies.get(cookieName).value)
    : acceptLanguage.get(
        request.headers.get('Accept-Language') || request.headers.get('accept-language'),
      );

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(
    'x-matrix-surface',
    isMatrixPage(pathname) || login || pathname === '/auth/change-password'
      ? 'workspace'
      : 'upstream',
  );
  if (lng) {
    requestHeaders.set(headerName, lng);
  }

  const topResponse = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });

  if (lng) {
    topResponse.headers.set(cookieName, lng);
  }

  return topResponse;
}

export const config = {
  matcher: '/((?!_next/|icons/|form/|[\\w-]+\\.(?:ico|jpg|svg|png)$).*)',
};
