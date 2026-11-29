import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';

import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { ProblemException } from '../common/problem/problem.exception.js';

/** `attachment; filename=...` with an ASCII fallback and the RFC 6266 / 8187 UTF-8 form. */
export function contentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export interface PresignedDownload {
  readonly url: string;
  readonly expiresAt: Date;
}

/**
 * The S3-compatible object store, through AWS SDK v3 only (ADR-0002). Two clients share the
 * credentials: one for the API's own calls on the internal endpoint, one that only signs
 * download URLs for the public endpoint browsers use. No network call is made to presign.
 *
 * Checksums are computed only when an operation requires them, which every S3-compatible
 * store supports; the SDK's newer defaults are not universally implemented.
 */
@Injectable()
export class ObjectStorage implements OnModuleDestroy {
  private readonly logger = new Logger(ObjectStorage.name);
  private readonly client: S3Client;
  private readonly signer: S3Client;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    const { storage } = config;
    const shared: S3ClientConfig = {
      region: storage.region,
      credentials: { accessKeyId: storage.accessKeyId, secretAccessKey: storage.secretAccessKey },
      forcePathStyle: storage.forcePathStyle,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      maxAttempts: 2,
    };
    this.client = new S3Client({ ...shared, endpoint: storage.endpoint });
    this.signer = new S3Client({ ...shared, endpoint: storage.publicEndpoint });
  }

  get attachmentsBucket(): string {
    return this.config.storage.attachmentsBucket;
  }

  get exportsBucket(): string {
    return this.config.storage.exportsBucket;
  }

  get attachmentUrlTtlSeconds(): number {
    return this.config.storage.attachmentUrlTtlSeconds;
  }

  get exportUrlTtlSeconds(): number {
    return this.config.storage.exportUrlTtlSeconds;
  }

  async put(
    bucket: string,
    key: string,
    body: Buffer | string,
    contentType: string,
  ): Promise<void> {
    await this.call('store an object', () =>
      this.client.send(
        new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
      ),
    );
  }

  /** Best effort: used to clean up after a failed write, so failures are only logged. */
  async deleteQuietly(bucket: string, key: string): Promise<void> {
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    } catch (error) {
      this.logger.warn({ err: error }, 'Could not delete an object after a failed write');
    }
  }

  /**
   * A short-lived GET URL that downloads the object as a file with the given name and type,
   * whatever the object metadata says. Callers authorize the download first.
   */
  async presignDownload(
    bucket: string,
    key: string,
    download: {
      readonly filename: string;
      readonly contentType: string;
      readonly ttlSeconds: number;
    },
  ): Promise<PresignedDownload> {
    const expiresAt = new Date(Date.now() + download.ttlSeconds * 1000);
    const url = await getSignedUrl(
      this.signer,
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        ResponseContentDisposition: contentDisposition(download.filename),
        ResponseContentType: download.contentType,
      }),
      { expiresIn: download.ttlSeconds },
    );
    return { url, expiresAt };
  }

  onModuleDestroy(): void {
    this.client.destroy();
    this.signer.destroy();
  }

  private async call<T>(what: string, operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (cause) {
      this.logger.warn({ err: cause }, `Object storage unavailable: could not ${what}`);
      throw new ProblemException(
        'service-unavailable',
        'File storage is temporarily unavailable.',
        {},
        { cause },
      );
    }
  }
}
