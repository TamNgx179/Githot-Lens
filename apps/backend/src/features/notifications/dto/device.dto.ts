import { IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
export class InstallationDto {
  @IsString() @Matches(/^[a-zA-Z0-9-]{16,80}$/) installationId!: string;
}
export class DeviceDto extends InstallationDto {
  @IsString()
  @MinLength(20)
  @MaxLength(4096)
  @Matches(/^[a-zA-Z0-9_:\-]+$/)
  token!: string;
  /** Language chosen in the app; older apps do not send it. */
  @IsOptional() @IsIn(['en', 'vi']) language?: 'en' | 'vi';
}
