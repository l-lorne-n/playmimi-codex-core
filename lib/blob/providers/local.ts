import fs from 'fs/promises';
import nodePath from 'path';
import type { StorageProvider, StorageFileEntry, PutOptions } from '../types';

export class LocalProvider implements StorageProvider {
  readonly name = 'local';
  private storageRoot: string;
  private publicBaseUrl: string;

  constructor() {
    this.storageRoot =
      process.env.LOCAL_STORAGE_PATH ||
      nodePath.join(process.cwd(), '.storage');
    const baseUrl =
      process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
    this.publicBaseUrl = `${baseUrl}/api/storage`;
  }

  private getAbsolutePath(logicalPath: string): string {
    return nodePath.join(this.storageRoot, logicalPath);
  }

  private getPublicUrl(logicalPath: string): string {
    return `${this.publicBaseUrl}/${logicalPath}`;
  }

  async put(
    logicalPath: string,
    content: string | Buffer,
    options?: PutOptions
  ): Promise<string> {
    const absPath = this.getAbsolutePath(logicalPath);
    await fs.mkdir(nodePath.dirname(absPath), { recursive: true });

    if (typeof content === 'string') {
      await fs.writeFile(absPath, content, 'utf-8');
    } else {
      await fs.writeFile(absPath, content);
    }

    // Store content type in a sidecar file for serving
    if (options?.contentType) {
      await fs.writeFile(
        absPath + '.__meta__',
        JSON.stringify({ contentType: options.contentType })
      );
    }

    return this.getPublicUrl(logicalPath);
  }

  async get(logicalPath: string): Promise<string | null> {
    const absPath = this.getAbsolutePath(logicalPath);
    try {
      return await fs.readFile(absPath, 'utf-8');
    } catch {
      return null;
    }
  }

  async del(logicalPath: string): Promise<void> {
    const absPath = this.getAbsolutePath(logicalPath);
    try {
      await fs.unlink(absPath);
      await fs.unlink(absPath + '.__meta__').catch(() => {});
    } catch {
      // Ignore if file doesn't exist
    }
  }

  async list(prefix: string): Promise<StorageFileEntry[]> {
    const absPrefix = this.getAbsolutePath(prefix);
    const allFiles: StorageFileEntry[] = [];

    try {
      await this.walkDir(absPrefix, prefix, allFiles);
    } catch {
      // Directory doesn't exist
    }

    return allFiles;
  }

  async head(logicalPath: string): Promise<string | null> {
    const absPath = this.getAbsolutePath(logicalPath);
    try {
      await fs.access(absPath);
      return this.getPublicUrl(logicalPath);
    } catch {
      return null;
    }
  }

  async copy(sourceUrl: string, destPath: string): Promise<string> {
    // If source is a local URL, do a filesystem copy
    if (sourceUrl.startsWith(this.publicBaseUrl)) {
      const sourcePath = sourceUrl.replace(`${this.publicBaseUrl}/`, '');
      const srcAbs = this.getAbsolutePath(sourcePath);
      const destAbs = this.getAbsolutePath(destPath);
      await fs.mkdir(nodePath.dirname(destAbs), { recursive: true });
      await fs.copyFile(srcAbs, destAbs);
      // Copy meta file too
      try {
        await fs.copyFile(srcAbs + '.__meta__', destAbs + '.__meta__');
      } catch {
        // No meta file, that's fine
      }
    } else {
      // External URL: download and write
      const response = await fetch(sourceUrl);
      const buffer = Buffer.from(await response.arrayBuffer());
      const contentType =
        response.headers.get('content-type') || undefined;
      return this.put(destPath, buffer, { contentType });
    }

    return this.getPublicUrl(destPath);
  }

  private async walkDir(
    dir: string,
    prefix: string,
    results: StorageFileEntry[]
  ): Promise<void> {
    const entries = await fs.readdir(dir, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = nodePath.join(dir, entry.name);

      // Skip metadata sidecar files
      if (entry.name.endsWith('.__meta__')) continue;

      if (entry.isDirectory()) {
        await this.walkDir(fullPath, prefix, results);
      } else {
        const stat = await fs.stat(fullPath);
        const relativePath = nodePath
          .relative(this.getAbsolutePath(prefix), fullPath)
          .replace(/\\/g, '/');
        results.push({
          path: relativePath,
          url: this.getPublicUrl(`${prefix}/${relativePath}`),
          size: stat.size,
        });
      }
    }
  }
}
