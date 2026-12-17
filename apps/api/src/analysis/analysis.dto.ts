import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class CreateAnalysisRunDto {
  @IsOptional()
  @IsIn(['raw', 'formatted', 'tokens', 'blind', 'consistent', 'syntax'])
  representation?: 'raw' | 'formatted' | 'tokens' | 'blind' | 'consistent' | 'syntax';

  @IsOptional()
  @IsIn(['project', 'file', 'function'])
  scope?: 'project' | 'file' | 'function';

  @IsOptional()
  @IsIn(['all-pairs', 'inverted-fingerprints', 'minhash-lsh'])
  candidateStrategy?: 'all-pairs' | 'inverted-fingerprints' | 'minhash-lsh';

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  lcsMaxTokens?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  gstMaxTokens?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  treeEditMaxNodes?: number;
}

export class RetryAnalysisRunDto {
  @IsOptional()
  @IsString()
  reason?: string;
}

export class UpdateReviewDto {
  @IsOptional()
  @IsIn(['NEEDS_REVIEW', 'ACCEPTABLE', 'SUSPICIOUS', 'CONFIRMED'])
  label?: 'NEEDS_REVIEW' | 'ACCEPTABLE' | 'SUSPICIOUS' | 'CONFIRMED';

  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  comment?: string;
}
