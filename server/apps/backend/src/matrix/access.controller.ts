import {
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  Injectable,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsEmail, IsInt, IsNotEmpty, IsString, MaxLength, Min } from 'class-validator';
import { MatrixMembers } from '@gitroom/nestjs-libraries/matrix/members';
import { MatrixChannels } from '@gitroom/nestjs-libraries/matrix/channels';
import type { MatrixSession } from '@gitroom/nestjs-libraries/matrix/session';
import { CurrentSession, SessionGuard, SessionWriteGuard } from './session.controller';

class NewOperator {
  @IsEmail() @MaxLength(254) email: string;
  @IsString() @MaxLength(72) initialPassword: string;
}
class Target {
  @IsString() @IsNotEmpty() memberId: string;
}
class Transfer extends Target {
  @IsString() @IsNotEmpty() channelId: string;
  @IsInt() @Min(0) revision: number;
}

@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    const user: MatrixSession = ctx.switchToHttp().getResponse().locals.session;
    return user.role === 'ADMIN' || user.role === 'SUPERADMIN';
  }
}
@Controller('/matrix')
@UseGuards(SessionGuard, AdminGuard)
export class AccessController {
  constructor(private readonly members: MatrixMembers, private readonly channels: MatrixChannels) {}
  @Get('members')
  list(@CurrentSession() actor: MatrixSession) {
    return this.members.list(actor);
  }

  @Post('members')
  @UseGuards(SessionWriteGuard)
  create(@CurrentSession() actor: MatrixSession, @Body() input: NewOperator) {
    return this.members.create(actor, input.email, input.initialPassword);
  }
  @Post('members/disable')
  @UseGuards(SessionWriteGuard)
  disable(@CurrentSession() actor: MatrixSession, @Body() input: Target) {
    return this.members.disable(actor, input.memberId);
  }
  @Post('channels/transfer')
  @UseGuards(SessionWriteGuard)
  transfer(@CurrentSession() actor: MatrixSession, @Body() input: Transfer) {
    return this.channels.transfer(actor, input);
  }
}
