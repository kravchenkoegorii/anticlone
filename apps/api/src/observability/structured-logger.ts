import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

import type { LoggerService } from '@nestjs/common';

interface HttpRequest {
  headers: Record<string, string | string[] | undefined>;
  method: string;
  originalUrl?: string;
  url: string;
  requestId?: string;
}

interface HttpResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  once(event: 'finish', listener: () => void): void;
}

interface RequestLogContext {
  requestId: string;
  runId?: string;
  jobId?: string;
}

const requestContext = new AsyncLocalStorage<RequestLogContext>();

function headerValue(request: HttpRequest, name: string): string | undefined {
  const rawValue = request.headers[name];
  const value = (Array.isArray(rawValue) ? rawValue[0] : rawValue)?.trim();
  return value === undefined || value.length === 0 || value.length > 128 ? undefined : value;
}

const sensitiveFields = new Set([
  'authorization',
  'body',
  'code',
  'content',
  'cookie',
  'password',
  'source',
  'stack',
  'token',
]);

function serialize(value: unknown): unknown {
  if (value instanceof Error) {
    return { name: value.name, message: value.message.slice(0, 240) };
  }
  if (Array.isArray(value)) {
    return value.map(serialize);
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
        key,
        sensitiveFields.has(key.toLowerCase()) ? '[redacted]' : serialize(entry),
      ]),
    );
  }
  if (typeof value === 'string' && value.length > 1_000) {
    return `[redacted long string: ${String(value.length)} chars]`;
  }
  return value;
}

export class StructuredLogger implements LoggerService {
  constructor(private readonly service: string) {}

  log(message: unknown, ...optionalParams: unknown[]): void {
    this.write('info', message, optionalParams);
  }

  error(message: unknown, ...optionalParams: unknown[]): void {
    this.write('error', message, optionalParams);
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    this.write('warn', message, optionalParams);
  }

  debug(message: unknown, ...optionalParams: unknown[]): void {
    this.write('debug', message, optionalParams);
  }

  verbose(message: unknown, ...optionalParams: unknown[]): void {
    this.write('trace', message, optionalParams);
  }

  fatal(message: unknown, ...optionalParams: unknown[]): void {
    this.write('fatal', message, optionalParams);
  }

  private write(level: string, message: unknown, optionalParams: unknown[]): void {
    const context = requestContext.getStore();
    const finalParameter = optionalParams.at(-1);
    const nestContext = typeof finalParameter === 'string' ? finalParameter : undefined;
    const details = optionalParams
      .slice(0, nestContext === undefined ? optionalParams.length : -1)
      .map(serialize);
    const record = {
      timestamp: new Date().toISOString(),
      level,
      service: this.service,
      ...context,
      ...(nestContext === undefined ? {} : { context: nestContext }),
      message: serialize(message),
      ...(details.length === 0 ? {} : { details }),
    };
    const line = JSON.stringify(record);
    if (level === 'error' || level === 'fatal') {
      console.error(line);
    } else {
      console.log(line);
    }
  }
}

export function requestLoggingMiddleware(logger: StructuredLogger) {
  return (request: HttpRequest, response: HttpResponse, next: () => void): void => {
    const startedAt = performance.now();
    const runId = headerValue(request, 'x-run-id');
    const jobId = headerValue(request, 'x-job-id');
    const context: RequestLogContext = {
      requestId: headerValue(request, 'x-request-id') ?? randomUUID(),
      ...(runId === undefined ? {} : { runId }),
      ...(jobId === undefined ? {} : { jobId }),
    };

    requestContext.run(context, () => {
      request.requestId = context.requestId;
      response.setHeader('x-request-id', context.requestId);
      response.once('finish', () => {
        logger.log('request.completed', {
          method: request.method,
          path: (request.originalUrl ?? request.url).split('?')[0],
          statusCode: response.statusCode,
          durationMs: Math.round(performance.now() - startedAt),
        });
      });
      next();
    });
  };
}
