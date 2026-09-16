import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';

import { OrchestratorModule } from './orchestrator.module.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(OrchestratorModule);
  app.enableShutdownHooks();

  const port = Number(process.env.ORCHESTRATOR_PORT ?? 3001);
  await app.listen(port, '0.0.0.0');
}

void bootstrap();
