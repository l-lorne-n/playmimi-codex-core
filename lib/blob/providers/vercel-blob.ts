import {
  put as blobPut,
  del as blobDel,
  list as blobList,
  head as blobHead,
  copy as blobCopy,
} from '@vercel/blob';
import type { StorageProvider, StorageFileEntry, PutOptions } from '../types';

export class VercelBlobProvider implements StorageProvider {
  readonly name = 'blob';

  async put(
    path: string,
    content: string | Buffer,
    options?: PutOptions
  ): Promise<string> {
    const blob = await blobPut(path, content, {
      access: 'public',
      contentType: options?.contentType,
      addRandomSuffix: false,
      allowOverwrite: true,
    });
    return blob.url;
  }

  async get(path: string): Promise<string | null> {
    try {
      const blobInfo = await blobHead(path);
      if (!blobInfo) return null;
      const response = await fetch(blobInfo.url);
      if (!response.ok) return null;
      return await response.text();
    } catch {
      return null;
    }
  }

  async del(path: string): Promise<void> {
    await blobDel(path);
  }

  async list(prefix: string): Promise<StorageFileEntry[]> {
    const allBlobs: StorageFileEntry[] = [];
    let cursor: string | undefined;

    do {
      const result = await blobList({ prefix, cursor });
      allBlobs.push(
        ...result.blobs.map((blob) => ({
          path: blob.pathname.replace(`${prefix}/`, ''),
          url: blob.url,
          size: blob.size,
        }))
      );
      cursor = result.hasMore ? result.cursor : undefined;
    } while (cursor);

    return allBlobs;
  }

  async head(path: string): Promise<string | null> {
    try {
      const blobInfo = await blobHead(path);
      return blobInfo?.url ?? null;
    } catch {
      return null;
    }
  }

  async copy(sourceUrl: string, destPath: string): Promise<string> {
    const result = await blobCopy(sourceUrl, destPath, {
      access: 'public',
      addRandomSuffix: false,
    });
    return result.url;
  }
}
