import { IsIn, IsOptional, IsString } from 'class-validator';

export class CreateAnalysisRunDto {
  @IsOptional()
  @IsIn(['raw', 'formatted', 'tokens', 'blind', 'consistent', 'syntax'])
  representation?: 'raw' | 'formatted' | 'tokens' | 'blind' | 'consistent' | 'syntax';
}

export class RetryAnalysisRunDto {
  @IsOptional()
  @IsString()
  reason?: string;
}
