import Joi from 'joi';

export const environmentSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  REDIS_URL: Joi.string().uri().required(),
  ANALYZER_GRPC_URL: Joi.string().required(),
});
