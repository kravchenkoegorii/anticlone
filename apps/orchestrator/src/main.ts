import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';

import { OrchestratorModule } from './orchestrator.module.js';
import { requestLoggingMiddleware, StructuredLogger } from './observability/structured-logger.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(OrchestratorModule, { bufferLogs: true });
  const logger = new StructuredLogger('orchestrator');
  app.useLogger(logger);
  app.use(requestLoggingMiddleware(logger));
  app.enableShutdownHooks();

  const port = Number(process.env.ORCHESTRATOR_PORT ?? 3001);
  await app.listen(port, '0.0.0.0');
}

void bootstrap();
