import { IsBoolean, IsInt, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class UpdateFlagDto {
  @IsBoolean() enabled!: boolean;
  /** Revision the operator saw; a stale value returns 409 instead of overwriting another change. */
  @IsInt() @Min(0) @Max(1_000_000_000) expectedRevision!: number;
  /** Required change note for the audit trail. Do not paste user content here. */
  @IsString() @MinLength(5) @MaxLength(300) reason!: string;
}
