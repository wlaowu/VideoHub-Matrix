import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import { MatrixCalendar } from '@gitroom/nestjs-libraries/matrix/calendar';
import type { MatrixSession } from '@gitroom/nestjs-libraries/matrix/session';
import { GetPostsDto } from '@gitroom/nestjs-libraries/dtos/posts/get.posts.dto';
import { GetPostsListDto } from '@gitroom/nestjs-libraries/dtos/posts/get.posts.list.dto';
import { CurrentSession, SessionGuard } from './session.controller';

@Controller()
@UseGuards(SessionGuard)
export class CalendarController {
  constructor(private readonly calendar: MatrixCalendar) {}

  @Get('/integrations/list')
  channels(@CurrentSession() user: MatrixSession) {
    return this.calendar.channels(user);
  }

  @Get('/posts')
  range(@CurrentSession() user: MatrixSession, @Query() query: GetPostsDto) {
    if (Date.parse(query.startDate) > Date.parse(query.endDate)) throw new BadRequestException();
    return this.calendar.calendar(user, query);
  }

  @Get('/posts/list')
  list(@CurrentSession() user: MatrixSession, @Query() query: GetPostsListDto) {
    return this.calendar.list(user, query);
  }

  @Get('/posts/tags')
  tags(@CurrentSession() user: MatrixSession) {
    return this.calendar.tags(user);
  }
}
