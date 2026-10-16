import { Equals, IsBoolean, IsInt, IsOptional, IsString, IsUUID, Length, Matches, MaxLength, Min } from 'class-validator';
export class CalendarExchangeDto {
  @IsUUID() attemptId!: string;
  @IsString() @Length(1, 4096) serverAuthCode!: string;
  @Equals(true) consent!: boolean;
}
export class CalendarSelectDto { @IsString() @Length(1, 1024) calendarId!: string; }
export class CalendarSyncDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) startDate!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) endDate!: string;
}
export class CalendarWriteDto {
  @IsString() @Length(1, 1024) calendarId!: string;
  @IsInt() @Min(1) generation!: number;
  @IsUUID() clientRequestId!: string;
  @Equals(true) confirmed!: boolean;
  @IsString() @Length(1, 120) title!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) date!: string;
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) start!: string;
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) end!: string;
  @IsString() @Length(1, 80) timezone!: string;
  @IsOptional() @IsString() @MaxLength(1024) eventId?: string;
  @IsOptional() @IsString() @Length(1, 256) etag?: string;
  @IsOptional() @IsBoolean() allDay?: boolean;
}
export class CalendarDeleteDto {
  @IsString() @Length(1, 1024) calendarId!: string;
  @IsInt() @Min(1) generation!: number;
  @IsUUID() clientRequestId!: string;
  @Equals(true) confirmed!: boolean;
  @IsString() @Length(1, 1024) eventId!: string;
  @IsString() @Length(1, 256) etag!: string;
}
