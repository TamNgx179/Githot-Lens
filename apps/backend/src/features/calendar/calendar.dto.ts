import { Equals, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
export class CalendarExchangeDto {
  @IsUUID() attemptId!: string;
  @IsString() @Length(1, 4096) serverAuthCode!: string;
  @Equals(true) consent!: boolean;
}
export class CalendarSelectDto { @IsString() @Length(1, 1024) calendarId!: string; }
export class CalendarViewDto { @IsOptional() @IsString() @Length(1, 80) timezone?: string; }
export class CalendarSyncDto {
  @IsOptional() @IsString() @Length(1, 80) timezone?: string;
  @IsOptional() @IsIn(['manual', 'automatic']) trigger?: 'manual' | 'automatic';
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
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) endDate?: string;
  @IsOptional() @IsObject() recurrence?: Record<string, unknown> | null;
  @IsOptional() @IsString() @Length(1, 128) colorKey?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(40320) reminderMinutes?: number | null;
  @IsOptional() @IsIn(['instance', 'series']) scope?: 'instance' | 'series';
  @IsOptional() @IsString() @Length(1, 64) originalStartTime?: string;
  /** Omitted keeps the provider value; an empty string clears it on edit. */
  @ValidateIf((_dto, value) => value !== undefined) @IsString() @MaxLength(200) location?: string;
}
export class CalendarDeleteDto {
  @IsString() @Length(1, 1024) calendarId!: string;
  @IsInt() @Min(1) generation!: number;
  @IsUUID() clientRequestId!: string;
  @Equals(true) confirmed!: boolean;
  @IsString() @Length(1, 1024) eventId!: string;
  @IsString() @Length(1, 256) etag!: string;
  @IsOptional() @IsIn(['instance', 'series']) scope?: 'instance' | 'series';
  @IsOptional() @IsString() @Length(1, 64) originalStartTime?: string;
}
