import {
  IsBoolean,
  ValidateIf,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
export class UpdateProfileDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(80)
  displayName?: string;
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(24)
  @Matches(/^[+\d ()-]*$/)
  phone?: string;
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(240)
  address?: string;
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(175000)
  avatar?: string;
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  pushEnabled?: boolean;
}
