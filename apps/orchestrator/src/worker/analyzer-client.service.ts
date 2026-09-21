import {
  AlgorithmConfigurationSchema,
  AlgorithmId,
  AnalysisEventSchema,
  AnalysisRequestSchema,
  CancelAnalysisRequestSchema,
  CancelAnalysisResponseSchema,
  ProgrammingLanguage,
  type AnalysisEvent,
  type CancelAnalysisResponse,
} from '@antiplagiarism/contracts';
import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import * as grpc from '@grpc/grpc-js';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface AnalyzerRunRequest {
  requestId: string;
  runId: string;
  assignmentId: string;
  language: ProgrammingLanguage;
  sourceBundleObjectKeys: string[];
  algorithm: string;
  representation: string;
  scope: string;
  parameters: Record<string, string>;
  resultObjectPrefix: string;
}

const runPath = '/antiplagiarism.analysis.v1.AnalysisService/RunAnalysis';
const cancelPath = '/antiplagiarism.analysis.v1.AnalysisService/CancelAnalysis';

@Injectable()
export class AnalyzerClientService implements OnModuleDestroy {
  private readonly client: grpc.Client;
  private readonly timeoutMs: number;

  constructor(@Inject(ConfigService) config: ConfigService) {
    this.client = new grpc.Client(
      config.getOrThrow<string>('ANALYZER_GRPC_URL'),
      grpc.credentials.createInsecure(),
    );
    this.timeoutMs = config.getOrThrow<number>('ANALYSIS_JOB_TIMEOUT_MS');
  }

  onModuleDestroy(): void {
    this.client.close();
  }

  run(request: AnalyzerRunRequest): grpc.ClientReadableStream<AnalysisEvent> {
    const message = create(AnalysisRequestSchema, {
      requestId: request.requestId,
      runId: request.runId,
      assignmentId: request.assignmentId,
      language: request.language,
      sourceBundleObjectKey: '',
      sourceBundleObjectKeys: request.sourceBundleObjectKeys,
      resultObjectPrefix: request.resultObjectPrefix,
      algorithms: [
        create(AlgorithmConfigurationSchema, {
          id: mapAlgorithm(request.algorithm),
          parameters: {
            ...request.parameters,
            representation: request.representation,
            scope: request.scope,
          },
        }),
      ],
    });
    return this.client.makeServerStreamRequest(
      runPath,
      (value) => Buffer.from(toBinary(AnalysisRequestSchema, value)),
      (bytes) => fromBinary(AnalysisEventSchema, bytes),
      message,
      new grpc.Metadata(),
      { deadline: Date.now() + this.timeoutMs },
    );
  }

  async cancel(requestId: string, runId: string): Promise<CancelAnalysisResponse> {
    const message = create(CancelAnalysisRequestSchema, { requestId, runId });
    return new Promise((resolve, reject) => {
      this.client.makeUnaryRequest(
        cancelPath,
        (value) => Buffer.from(toBinary(CancelAnalysisRequestSchema, value)),
        (bytes) => fromBinary(CancelAnalysisResponseSchema, bytes),
        message,
        new grpc.Metadata(),
        { deadline: Date.now() + 2_000 },
        (error, response) => {
          if (error !== null) reject(error);
          else if (response === undefined)
            reject(new Error('Analyzer returned no cancel response.'));
          else resolve(response);
        },
      );
    });
  }
}

export function mapLanguage(value: string): ProgrammingLanguage {
  switch (value) {
    case 'JAVASCRIPT':
      return ProgrammingLanguage.JAVASCRIPT;
    case 'TYPESCRIPT':
      return ProgrammingLanguage.TYPESCRIPT;
    case 'PYTHON':
      return ProgrammingLanguage.PYTHON;
    case 'JAVA':
      return ProgrammingLanguage.JAVA;
    case 'GO':
      return ProgrammingLanguage.GO;
    default:
      return ProgrammingLanguage.UNSPECIFIED;
  }
}

export function mapAlgorithm(value: string): AlgorithmId {
  switch (value) {
    case 'EXACT_HASH':
      return AlgorithmId.EXACT_HASH;
    case 'CHARACTER_NGRAM_JACCARD':
      return AlgorithmId.CHARACTER_NGRAM_JACCARD;
    case 'TOKEN_NGRAM_JACCARD':
      return AlgorithmId.TOKEN_NGRAM_JACCARD;
    case 'WINNOWING':
      return AlgorithmId.WINNOWING;
    case 'GREEDY_STRING_TILING':
      return AlgorithmId.GREEDY_STRING_TILING;
    case 'LONGEST_COMMON_SUBSEQUENCE':
      return AlgorithmId.LONGEST_COMMON_SUBSEQUENCE;
    case 'AST_SUBTREE':
      return AlgorithmId.AST_SUBTREE;
    case 'TREE_EDIT_DISTANCE':
      return AlgorithmId.TREE_EDIT_DISTANCE;
    case 'LEVENSHTEIN':
      return AlgorithmId.LEVENSHTEIN;
    default:
      return AlgorithmId.UNSPECIFIED;
  }
}
