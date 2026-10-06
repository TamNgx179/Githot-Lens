import { IsEmail, IsString, MinLength, MaxLength, IsOptional } from 'class-validator';
export class EmailDto { @IsEmail() @MaxLength(254) email!: string; }
export class LoginDto extends EmailDto { @IsString() @MinLength(1) @MaxLength(128) password!: string; }
export class RegisterDto extends EmailDto { @IsString() @MinLength(12) @MaxLength(128) password!: string; }
export class GoogleLoginDto { @IsString() @MinLength(1) @MaxLength(8192) idToken!: string; }
export class TokenDto { @IsString() @MinLength(1) @MaxLength(2048) token!: string; }
export class RefreshDto { @IsOptional() @IsString() @MinLength(1) @MaxLength(2048) refreshToken?: string; }
export class DeleteAccountDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(128) currentPassword?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(8192) idToken?: string;
}
export class ResetPasswordDto extends TokenDto { @IsString() @MinLength(12) @MaxLength(128) newPassword!: string; }
export class ChangePasswordDto {
  @IsString() @MinLength(1) @MaxLength(128) currentPassword!: string;
  @IsString() @MinLength(12) @MaxLength(128) newPassword!: string;
}
