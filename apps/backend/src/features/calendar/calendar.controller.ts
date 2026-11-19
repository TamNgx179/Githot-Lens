import { Body, Controller, Delete, Get, Param, Post, UseGuards, Req, Query } from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { CalendarService } from './calendar.service.js';
import { CalendarDeleteDto, CalendarExchangeDto, CalendarSelectDto, CalendarSyncDto, CalendarWriteDto, CalendarViewDto } from './calendar.dto.js';
import { AccessTokenGuard } from '../rbac/guards/access-token.guard.js';
import type { Principal } from '../auth/security/session.service.js';
class CalendarPageDto { @IsOptional() @IsString() @MaxLength(4096) pageToken?: string; }
@Controller('calendar')
@UseGuards(AccessTokenGuard)
export class CalendarController {
  constructor(private readonly calendar: CalendarService) {}
  @Get('connections') status(@Req() r: { user: Principal }) { return this.calendar.status(r.user.userId); }
  @Post('connections/start') start(@Req() r: { user: Principal }) { return this.calendar.start(r.user); }
  @Post('connections/exchange') exchange(@Req() r: { user: Principal }, @Body() dto: CalendarExchangeDto) { return this.calendar.exchange(r.user, dto); }
  @Delete('connections') disconnect(@Req() r: { user: Principal }) { return this.calendar.disconnect(r.user.userId); }
  @Post('calendars/list') list(@Req() r: { user: Principal }, @Body() dto: CalendarPageDto) { return this.calendar.calendars(r.user.userId, dto.pageToken); }
  @Post('calendars/select') select(@Req() r: { user: Principal }, @Body() dto: CalendarSelectDto) { return this.calendar.select(r.user.userId, dto.calendarId); }
  @Get('events') events(@Req() r: { user: Principal }, @Query() view: CalendarViewDto) { return this.calendar.events(r.user.userId, view.timezone); }
  @Get('export') exportCached(@Req() r: { user: Principal }) { return this.calendar.exportCached(r.user.userId); }
  @Get('colors') colors(@Req() r: { user: Principal }) { return this.calendar.colors(r.user.userId); }
  @Get('events/:id') inspectEvent(@Req() r: { user: Principal }, @Param('id') id: string, @Query() view: CalendarViewDto) { return this.calendar.inspectEvent(r.user.userId, id, view.timezone); }
  @Post('events') write(@Req() r: { user: Principal }, @Body() dto: CalendarWriteDto) { return this.calendar.write(r.user.userId, dto); }
  @Post('events/delete') remove(@Req() r: { user: Principal }, @Body() dto: CalendarDeleteDto) { return this.calendar.remove(r.user.userId, dto); }
  @Post('sync') sync(@Req() r: { user: Principal }, @Body() dto: CalendarSyncDto) { return this.calendar.requestSync(r.user.userId, dto); }
  @Get('operations/:id') operation(@Req() r: { user: Principal }, @Param('id') id: string, @Query() view: CalendarViewDto) { return this.calendar.operation(r.user.userId, id, view.timezone); }
  @Post('operations/:id/retry') retry(@Req() r: { user: Principal }, @Param('id') id: string) { return this.calendar.retryDelete(r.user.userId, id); }
}
