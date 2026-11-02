import { IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

export const REPORT_REASONS = ['incorrect', 'harmful', 'privacy', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const REPORT_CONSENT_VERSION = 'report-v1';
export const REPORT_LIMITS = { excerptChars: 4000, noteChars: 500, perOwnerPerDay: 20, retentionDays: 90 } as const;

/**
 * BR-25: only the answer excerpt the user previewed and the chosen reason; never the conversation,
 * prompt history, documents or calendar data.
 */
export class CreateReportDto {
  /** Client-generated UUID; resending after a lost response returns the same receipt. */
  @IsUUID('4') clientReportId!: string;
  @IsIn(['ai-answer']) kind!: 'ai-answer';
  @IsIn(REPORT_REASONS) reason!: ReportReason;
  @IsString() @MinLength(1) @MaxLength(REPORT_LIMITS.excerptChars) excerpt!: string;
  @IsOptional() @IsString() @MaxLength(REPORT_LIMITS.noteChars) note?: string;
  /** Model label the app showed for this answer, if any. */
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9 ._:/-]{1,120}$/) model?: string;
  @IsIn([REPORT_CONSENT_VERSION]) consentVersion!: string;
}

export class TriageReportDto {
  @IsIn(['reviewed', 'dismissed']) status!: 'reviewed' | 'dismissed';
  @IsString() @MinLength(5) @MaxLength(300) reason!: string;
}
