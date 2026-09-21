import { IsIn, IsOptional, IsString } from 'class-validator';

export class CreateAnalysisRunDto {
  @IsOptional()
  @IsIn(['raw', 'formatted', 'tokens', 'blind', 'consistent', 'syntax'])
  representation?: 'raw' | 'formatted' | 'tokens' | 'blind' | 'consistent' | 'syntax';

  @IsOptional()
  @IsIn(['project', 'file', 'function'])
  scope?: 'project' | 'file' | 'function';

  @IsOptional()
  @IsIn(['all-pairs', 'inverted-fingerprints'])
  candidateStrategy?: 'all-pairs' | 'inverted-fingerprints';
}

export class RetryAnalysisRunDto {
  @IsOptional()
  @IsString()
  reason?: string;
}
