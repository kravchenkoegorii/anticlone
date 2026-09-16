import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';

import { OrchestratorModule } from './orchestrator.module.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(OrchestratorModule);
  app.enableShutdownHooks();
}

void bootstrap();
