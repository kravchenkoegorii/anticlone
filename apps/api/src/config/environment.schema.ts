import Joi from 'joi';

export const environmentSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  API_PORT: Joi.number().port().default(3000),
  DATABASE_URL: Joi.string()
    .uri({ scheme: ['postgresql', 'postgres'] })
    .required(),
  REDIS_URL: Joi.string()
    .uri({ scheme: ['redis', 'rediss'] })
    .required(),
  S3_ENDPOINT: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .required(),
  S3_ACCESS_KEY: Joi.string().min(1).default('antiplagiarism'),
  S3_SECRET_KEY: Joi.string().min(8).default('antiplagiarism-secret'),
  S3_REGION: Joi.string().min(1).default('us-east-1'),
  S3_RAW_UPLOADS_BUCKET: Joi.string().min(3).default('raw-uploads'),
  S3_SOURCE_BUNDLES_BUCKET: Joi.string().min(3).default('source-bundles'),
  S3_ANALYSIS_ARTIFACTS_BUCKET: Joi.string().min(3).default('analysis-artifacts'),
  S3_REPORTS_BUCKET: Joi.string().min(3).default('reports'),
  AUTH_ACCESS_SECRET: Joi.string().min(32).required(),
  AUTH_REFRESH_PEPPER: Joi.string().min(32).required(),
  AUTH_ACCESS_TTL_SECONDS: Joi.number().integer().min(60).default(900),
  AUTH_REFRESH_TTL_SECONDS: Joi.number().integer().min(3600).default(2_592_000),
  COOKIE_SECURE: Joi.boolean().default(false),
});
