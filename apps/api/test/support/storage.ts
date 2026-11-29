import {
  CreateBucketCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';

import { RUSTFS_IMAGE } from './images.js';

/** Demo-only credentials; the container lives for one test file. */
const ACCESS_KEY = 'demo-only-s3-access';
const SECRET_KEY = 'demo-only-s3-secret';

export const ATTACHMENTS_BUCKET = 'safetyboard-attachments';
export const EXPORTS_BUCKET = 'safetyboard-exports';

export interface StorageFixture {
  readonly container: StartedTestContainer;
  readonly endpoint: string;
  /** API settings pointing at this store, for `createTestApp({ env })`. */
  readonly env: Readonly<Record<string, string>>;
  /** Keys stored under a prefix, as the store lists them. */
  keys(bucket: string, prefix?: string): Promise<string[]>;
  /** The bytes of an object, read with the credentials (not through a presigned URL). */
  read(bucket: string, key: string): Promise<Buffer>;
}

/**
 * RustFS with the compose image and the buckets that `docker/storage/init.sh` creates. Talks
 * S3 only, like the API (ADR-0002).
 */
export async function startStorage(): Promise<StorageFixture> {
  const container = await new GenericContainer(RUSTFS_IMAGE)
    .withEnvironment({
      RUSTFS_VOLUMES: '/data',
      RUSTFS_ADDRESS: '0.0.0.0:9000',
      RUSTFS_ACCESS_KEY: ACCESS_KEY,
      RUSTFS_SECRET_KEY: SECRET_KEY,
    })
    .withExposedPorts(9000)
    .withWaitStrategy(Wait.forHttp('/health', 9000).forStatusCode(200))
    .withStartupTimeout(120_000)
    .start();

  const endpoint = `http://${container.getHost()}:${String(container.getMappedPort(9000))}`;
  const client = new S3Client({
    endpoint,
    region: 'us-east-1',
    credentials: { accessKeyId: ACCESS_KEY, secretAccessKey: SECRET_KEY },
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  for (const bucket of [ATTACHMENTS_BUCKET, EXPORTS_BUCKET]) {
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
  }

  return {
    container,
    endpoint,
    env: {
      S3_ENDPOINT: endpoint,
      S3_ACCESS_KEY_ID: ACCESS_KEY,
      S3_SECRET_ACCESS_KEY: SECRET_KEY,
      S3_ATTACHMENTS_BUCKET: ATTACHMENTS_BUCKET,
      S3_EXPORTS_BUCKET: EXPORTS_BUCKET,
    },
    keys: async (bucket, prefix) => {
      const listed = await client.send(
        new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix }),
      );
      return (listed.Contents ?? []).map((object) => object.Key ?? '');
    },
    read: async (bucket, key) => {
      const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return Buffer.from((await object.Body?.transformToByteArray()) ?? []);
    },
  };
}
