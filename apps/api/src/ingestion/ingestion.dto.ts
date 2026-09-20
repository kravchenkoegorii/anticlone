import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class StartIngestionDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  ignorePatterns?: string[];
}

export class FileOverrideDto {
  @IsString()
  @MaxLength(1_000)
  archivePath!: string;

  @IsBoolean()
  included!: boolean;
}

export class ConfirmIngestionDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20_000)
  @ValidateNested({ each: true })
  @Type(() => FileOverrideDto)
  overrides?: FileOverrideDto[];
}
