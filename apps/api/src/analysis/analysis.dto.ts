import { IsIn, IsOptional, IsString } from 'class-validator';

export class CreateAnalysisRunDto {
  @IsOptional()
  @IsIn(['raw', 'compact', 'tokens', 'syntax'])
  representation?: 'raw' | 'compact' | 'tokens' | 'syntax';
}

export class RetryAnalysisRunDto {
  @IsOptional()
  @IsString()
  reason?: string;
}
