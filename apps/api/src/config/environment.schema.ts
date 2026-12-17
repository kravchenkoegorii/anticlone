import Joi from 'joi';

export const environmentSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  API_PORT: Joi.number().port().default(3000),
  WEB_ORIGINS: Joi.string().default('http://localhost:5173'),
  DATABASE_URL: Joi.string()
    .uri({ scheme: ['postgresql', 'postgres'] })
    .required(),
  REDIS_URL: Joi.string()
    .uri({ scheme: ['redis', 'rediss'] })
    .required(),
  S3_ENDPOINT: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .required(),
  S3_PUBLIC_ENDPOINT: Joi.string()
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
  UPLOAD_PART_SIZE_BYTES: Joi.number().integer().min(5_242_880).default(8_388_608),
  UPLOAD_MAX_ARCHIVE_BYTES: Joi.number().integer().min(1_048_576).default(4_294_967_296),
  UPLOAD_SESSION_TTL_SECONDS: Joi.number().integer().min(900).default(172_800),
  UPLOAD_URL_TTL_SECONDS: Joi.number().integer().min(60).max(3600).default(1_800),
  UPLOAD_MAX_ACTIVE_PER_USER: Joi.number().integer().min(1).max(20).default(8),
  INGEST_MAX_FILES: Joi.number().integer().min(1).default(50_000),
  INGEST_MAX_UNCOMPRESSED_BYTES: Joi.number().integer().min(1).default(17_179_869_184),
  INGEST_MAX_SOURCE_FILE_BYTES: Joi.number().integer().min(1).default(4_194_304),
  INGEST_MAX_DEPTH: Joi.number().integer().min(1).default(32),
  INGEST_MAX_COMPRESSION_RATIO: Joi.number().min(1).default(200),
  SOURCE_BUNDLE_MAX_UNCOMPRESSED_BYTES: Joi.number().integer().min(1_024).default(100_663_296),
  ANALYSIS_RUNS_PER_HOUR: Joi.number().integer().min(1).default(10),
  ANALYSIS_QUEUE_NAME: Joi.string().min(1).default('analysis'),
  ANALYSIS_CANDIDATE_BATCH_SIZE: Joi.number().integer().min(1).default(1_000),
});
