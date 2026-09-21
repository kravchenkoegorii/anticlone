import Joi from 'joi';

export const environmentSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  ORCHESTRATOR_PORT: Joi.number().port().default(3001),
  DATABASE_URL: Joi.string()
    .uri({ scheme: ['postgresql', 'postgres'] })
    .required(),
  REDIS_URL: Joi.string()
    .uri({ scheme: ['redis', 'rediss'] })
    .required(),
  ANALYZER_GRPC_URL: Joi.string().required(),
  ANALYSIS_QUEUE_NAME: Joi.string().min(1).default('analysis'),
  ANALYSIS_QUEUE_CONCURRENCY: Joi.number().integer().min(1).max(32).default(2),
  ANALYSIS_JOB_TIMEOUT_MS: Joi.number().integer().min(1_000).default(300_000),
  ANALYSIS_CANDIDATE_BATCH_SIZE: Joi.number().integer().min(1).default(1_000),
  S3_ENDPOINT: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .required(),
  S3_ACCESS_KEY: Joi.string().min(1).default('antiplagiarism'),
  S3_SECRET_KEY: Joi.string().min(8).default('antiplagiarism-secret'),
  S3_REGION: Joi.string().min(1).default('us-east-1'),
  S3_ANALYSIS_ARTIFACTS_BUCKET: Joi.string().min(3).default('analysis-artifacts'),
});
