import {
  Body,
  CanActivate,
  Controller,
  createParamDecorator,
  ExecutionContext,
  Get,
  HttpCode,
  Injectable,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { getCookieUrlFromDomain } from '@gitroom/helpers/subdomain/subdomain.management';
import { getApiConfig } from '@gitroom/nestjs-libraries/matrix/config';
import { MatrixSession, MatrixSessions } from '@gitroom/nestjs-libraries/matrix/session';
import { LoginUserDto } from '@gitroom/nestjs-libraries/dtos/auth/login.user.dto';

import { IsString, MaxLength } from 'class-validator';

class ChangePassword {
  @IsString() @MaxLength(72) currentPassword: string;
  @IsString() @MaxLength(72) newPassword: string;
}

function cookieOptions() {
  const { secure, origin } = getApiConfig();
  return {
    secure,
    httpOnly: true,
    sameSite: 'lax' as const,
    domain: getCookieUrlFromDomain(origin),
    path: '/',
  };
}

// Only share verified web identity during one HTTP request. The domain still
// rechecks membership under the organization lock before returning any data.
const resolved = new WeakMap<Request, MatrixSession | null>();
export async function resolveWebSession(req: Request, sessions: MatrixSessions) {
  if (resolved.has(req)) return resolved.get(req);
  const token = req.cookies?.auth;
  const actor =
    typeof token === 'string' && token
      ? await sessions.resolve(token, req.cookies?.showorg || req.get('showorg'))
      : null;
  resolved.set(req, actor);
  return actor;
}

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly sessions: MatrixSessions) {}
  protected initial = false;
  async canActivate(context: ExecutionContext) {
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const session = await resolveWebSession(req, this.sessions);
    if (!session) {
      res.header('logout', 'true');
      return false;
    }
    res.header('Cache-Control', 'private, no-store');
    if (session.mustChangePassword && !this.initial) {
      res.header('X-Matrix-Password-Required', '1');
      return false;
    }
    res.locals.session = session;
    return true;
  }
}

export const CurrentSession = createParamDecorator(
  (_, context: ExecutionContext): MatrixSession =>
    context.switchToHttp().getResponse<Response>().locals.session,
);

@Injectable()
class InitialSessionGuard extends SessionGuard {
  protected initial = true;
}

@Injectable()
export class SessionWriteGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<Request>();
    // A cross-origin HTML form cannot add this header. Only the configured Web origin passes preflight.
    return (
      !['orgId', 'organizationId', 'role', 'matrixGrant', 'verification'].some((key) =>
        Object.prototype.hasOwnProperty.call(req.body ?? {}, key),
      ) &&
      req.get('origin') === getApiConfig().origin &&
      req.get('x-matrix-csrf') === '1' &&
      req.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json'
    );
  }
}

@Controller()
export class SessionController {
  constructor(private readonly sessions: MatrixSessions) {}

  @Get('/auth/can-register')
  registration() {
    return { register: false };
  }

  @Post('/auth/login')
  @UseGuards(SessionWriteGuard)
  async login(@Body() credentials: LoginUserDto, @Res() res: Response) {
    const session =
      credentials.provider === 'LOCAL' &&
      typeof credentials.password === 'string' &&
      !credentials.providerToken &&
      (await this.sessions.login(credentials.email, credentials.password));
    if (!session) return res.status(400).type('text/plain').send('账号、密码或管理权限无效');
    if (session.mustChangePassword) res.header('X-Matrix-Password-Required', '1');
    const options = cookieOptions();
    res.clearCookie('showorg', options);
    res.cookie('auth', session.token, { ...options, maxAge: session.maxAge });
    return res.header('reload', 'true').status(200).json({ login: true });
  }

  @Get('/user/self')
  @UseGuards(SessionGuard)
  self(@CurrentSession() user: MatrixSession) {
    const { sessionId, iat, exp, ...visible } = user;
    return visible;
  }

  @Post('/user/change-password')
  @HttpCode(200)
  @UseGuards(SessionWriteGuard, InitialSessionGuard)
  async changePassword(
    @CurrentSession() actor: MatrixSession,
    @Body() input: ChangePassword,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.sessions.changePassword(actor, input.currentPassword, input.newPassword);
    res.clearCookie('auth', cookieOptions());
    return { changed: true };
  }

  @Post('/user/logout')
  @HttpCode(200)
  @UseGuards(SessionWriteGuard)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.sessions.logout(req.cookies?.auth);
    for (const name of ['auth', 'showorg', 'impersonate']) res.clearCookie(name, cookieOptions());
    res.header('logout', 'true');
    return { logout: true };
  }
}
