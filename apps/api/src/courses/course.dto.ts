import { ProgrammingLanguage } from '@antiplagiarism/database';
import { IsEnum, IsInt, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';

export class CreateCourseDto {
  @IsString()
  @Length(2, 120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  description?: string;
}

export class UpdateCourseDto {
  @IsOptional()
  @IsString()
  @Length(2, 120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  description?: string;
}

export class CreateAssignmentDto {
  @IsString()
  @Length(2, 160)
  name!: string;

  @IsEnum(ProgrammingLanguage)
  language!: ProgrammingLanguage;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  rawRetentionDays?: number;
}

export class UpdateAssignmentDto {
  @IsOptional()
  @IsString()
  @Length(2, 160)
  name?: string;

  @IsOptional()
  @IsEnum(ProgrammingLanguage)
  language?: ProgrammingLanguage;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  rawRetentionDays?: number;
}
