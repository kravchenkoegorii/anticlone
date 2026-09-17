import * as grpc from '@grpc/grpc-js';
import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { service as healthService } from 'grpc-health-check';

const analysisServiceName = 'antiplagiarism.analysis.v1.AnalysisService';

interface HealthCheckRequest {
  service: string;
}

interface HealthCheckResponse {
  status: 'UNKNOWN' | 'SERVING' | 'NOT_SERVING' | 'SERVICE_UNKNOWN' | number;
}

@Injectable()
export class AnalyzerHealthService implements OnModuleDestroy {
  private readonly client: grpc.Client;
  private readonly checkDefinition: grpc.MethodDefinition<HealthCheckRequest, HealthCheckResponse>;

  constructor(@Inject(ConfigService) config: ConfigService) {
    this.client = new grpc.Client(
      config.getOrThrow<string>('ANALYZER_GRPC_URL'),
      grpc.credentials.createInsecure(),
    );
    this.checkDefinition = healthService.Check as grpc.MethodDefinition<
      HealthCheckRequest,
      HealthCheckResponse
    >;
  }

  onModuleDestroy(): void {
    this.client.close();
  }

  async ping(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.client.makeUnaryRequest(
        this.checkDefinition.path,
        this.checkDefinition.requestSerialize,
        this.checkDefinition.responseDeserialize,
        { service: analysisServiceName },
        { deadline: Date.now() + 2_000 },
        (error, response) => {
          if (error !== null) {
            reject(error);
            return;
          }
          if (response?.status !== 'SERVING' && response?.status !== 1) {
            reject(new Error(`Analyzer is not serving: ${String(response?.status)}`));
            return;
          }
          resolve();
        },
      );
    });
  }
}
