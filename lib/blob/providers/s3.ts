import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  CopyObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';
import type { StorageProvider, StorageFileEntry, PutOptions } from '../types';

export class S3Provider implements StorageProvider {
  readonly name = 's3';
  private client: S3Client;
  private bucket: string;
  private publicBaseUrl: string;

  constructor() {
    const region = process.env.S3_REGION;
    const bucket = process.env.S3_BUCKET;
    const accessKeyId = process.env.S3_ACCESS_KEY_ID;
    const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;

    if (!region || !bucket || !accessKeyId || !secretAccessKey) {
      throw new Error(
        'S3 storage requires S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY environment variables'
      );
    }

    this.bucket = bucket;
    this.publicBaseUrl =
      process.env.S3_PUBLIC_URL ||
      `https://${bucket}.s3.${region}.amazonaws.com`;

    this.client = new S3Client({
      region,
      credentials: { accessKeyId, secretAccessKey },
    });
  }

  private getPublicUrl(key: string): string {
    return `${this.publicBaseUrl}/${key}`;
  }

  async put(
    path: string,
    content: string | Buffer,
    options?: PutOptions
  ): Promise<string> {
    const body =
      typeof content === 'string' ? Buffer.from(content, 'utf-8') : content;

    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: path,
        Body: body,
        ContentType:
          options?.contentType ||
          (typeof content === 'string'
            ? 'text/plain; charset=utf-8'
            : undefined),
      })
    );

    return this.getPublicUrl(path);
  }

  async get(path: string): Promise<string | null> {
    try {
      const response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: path,
        })
      );
      return (await response.Body?.transformToString('utf-8')) ?? null;
    } catch (err: unknown) {
      if (isNotFoundError(err)) return null;
      throw err;
    }
  }

  async del(path: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: path,
      })
    );
  }

  async list(prefix: string): Promise<StorageFileEntry[]> {
    const allFiles: StorageFileEntry[] = [];
    let continuationToken: string | undefined;

    do {
      const response = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: prefix + '/',
          ContinuationToken: continuationToken,
        })
      );

      if (response.Contents) {
        for (const obj of response.Contents) {
          if (obj.Key) {
            allFiles.push({
              path: obj.Key.replace(`${prefix}/`, ''),
              url: this.getPublicUrl(obj.Key),
              size: obj.Size || 0,
            });
          }
        }
      }

      continuationToken = response.IsTruncated
        ? response.NextContinuationToken
        : undefined;
    } while (continuationToken);

    return allFiles;
  }

  async head(path: string): Promise<string | null> {
    try {
      await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: path,
        })
      );
      return this.getPublicUrl(path);
    } catch (err: unknown) {
      if (isNotFoundError(err)) return null;
      throw err;
    }
  }

  async copy(sourceUrl: string, destPath: string): Promise<string> {
    // If source URL is from the same bucket, use server-side copy
    if (sourceUrl.startsWith(this.publicBaseUrl)) {
      const sourceKey = sourceUrl.replace(`${this.publicBaseUrl}/`, '');
      await this.client.send(
        new CopyObjectCommand({
          Bucket: this.bucket,
          CopySource: `${this.bucket}/${sourceKey}`,
          Key: destPath,
        })
      );
    } else {
      // Cross-origin: download and re-upload
      const response = await fetch(sourceUrl);
      const buffer = Buffer.from(await response.arrayBuffer());
      const contentType =
        response.headers.get('content-type') || undefined;
      await this.put(destPath, buffer, { contentType });
    }

    return this.getPublicUrl(destPath);
  }
}

function isNotFoundError(err: unknown): boolean {
  if (err && typeof err === 'object') {
    const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
    return (
      e.name === 'NoSuchKey' ||
      e.name === 'NotFound' ||
      e.$metadata?.httpStatusCode === 404
    );
  }
  return false;
}
