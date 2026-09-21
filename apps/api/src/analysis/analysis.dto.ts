import { IsIn, IsOptional, IsString } from 'class-validator';

export class CreateAnalysisRunDto {
  @IsOptional()
  @IsIn(['raw', 'formatted', 'tokens', 'blind', 'consistent', 'syntax'])
  representation?: 'raw' | 'formatted' | 'tokens' | 'blind' | 'consistent' | 'syntax';

  @IsOptional()
  @IsIn(['project', 'file'])
  scope?: 'project' | 'file';
}

export class RetryAnalysisRunDto {
  @IsOptional()
  @IsString()
  reason?: string;
}
