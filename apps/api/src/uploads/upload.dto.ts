import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBase64,
  IsInt,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class CreateUploadDto {
  @IsString()
  @MaxLength(240)
  @Matches(/^[^/\\]+\.zip$/i, { message: 'originalName must be a ZIP filename.' })
  originalName!: string;

  @IsInt()
  @Min(1)
  expectedBytes!: number;
}

export class PresignPartDto {
  @IsInt()
  @Min(1)
  @Max(10_000)
  partNumber!: number;

  @IsBase64()
  @MaxLength(44)
  checksum!: string;
}

export class PresignPartsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PresignPartDto)
  parts!: PresignPartDto[];
}

export class CompletedPartDto extends PresignPartDto {
  @IsString()
  @MaxLength(200)
  etag!: string;

  @IsInt()
  @Min(1)
  sizeBytes!: number;
}

export class CompleteUploadDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10_000)
  @ValidateNested({ each: true })
  @Type(() => CompletedPartDto)
  parts!: CompletedPartDto[];
}
