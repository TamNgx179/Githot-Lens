import { IsEmail, IsString, MinLength, MaxLength, IsOptional, Matches, IsIn } from 'class-validator';
export class EmailDto { @IsEmail() @MaxLength(254) email!: string; }
export class LoginDto extends EmailDto { @IsString() @MinLength(1) @MaxLength(128) password!: string; }
export class RegisterDto extends EmailDto { @IsString() @MinLength(8) @MaxLength(128) password!: string; }
export class GoogleLoginDto { @IsString() @MinLength(1) @MaxLength(8192) idToken!: string; }
export class NativeGoogleStartDto { @IsIn(['login', 'link', 'reauth']) purpose!: 'login' | 'link' | 'reauth'; }
export class NativeGoogleDto extends GoogleLoginDto { @IsString() @Matches(/^[A-Za-z0-9_-]{43}$/) challengeId!: string; }
export class TokenDto { @IsString() @MinLength(1) @MaxLength(2048) token!: string; }
export class RefreshDto { @IsOptional() @IsString() @MinLength(1) @MaxLength(2048) refreshToken?: string; }
export class DeleteAccountDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(128) currentPassword?: string;
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9_-]{43}$/) reauthToken?: string;
}
export class ResetPasswordDto extends TokenDto { @IsString() @MinLength(8) @MaxLength(128) newPassword!: string; }
export class ChangePasswordDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(128) currentPassword?: string;
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9_-]{43}$/) reauthToken?: string;
  @IsString() @MinLength(8) @MaxLength(128) newPassword!: string;
}
export class OAuthStartDto {
  @IsString() @Matches(/^[A-Za-z0-9_-]{43}$/) challenge!: string;
  @IsIn(['login', 'link', 'reauth']) purpose!: 'login' | 'link' | 'reauth';
}
export class OAuthExchangeDto {
  @IsString() @Matches(/^[A-Za-z0-9_-]{43}$/) code!: string;
  @IsString() @Matches(/^[A-Za-z0-9_-]{43,128}$/) verifier!: string;
}
