import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client } from 'minio';

@Injectable()
export class ObjectStorageService {
  private readonly bucket: string;
  private readonly client: Client;

  constructor(config: ConfigService) {
    const endpoint = new URL(config.getOrThrow<string>('S3_ENDPOINT'));
    this.bucket = config.getOrThrow<string>('S3_BUCKET');
    this.client = new Client({
      endPoint: endpoint.hostname,
      ...(endpoint.port === '' ? {} : { port: Number(endpoint.port) }),
      useSSL: endpoint.protocol === 'https:',
      accessKey: config.getOrThrow<string>('S3_ACCESS_KEY'),
      secretKey: config.getOrThrow<string>('S3_SECRET_KEY'),
    });
  }

  async ping(): Promise<void> {
    const exists = await this.client.bucketExists(this.bucket);
    if (!exists) {
      throw new Error(`Object storage bucket does not exist: ${this.bucket}`);
    }
  }
}
