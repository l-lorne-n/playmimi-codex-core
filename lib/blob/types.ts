/**
 * A single file entry returned by list operations.
 */
export interface StorageFileEntry {
  /** Relative path within the prefix (e.g., "index.html", "assets/bg.png") */
  path: string;
  /** Public URL to access this file */
  url: string;
  /** File size in bytes */
  size: number;
}

/**
 * Options for writing a file.
 */
export interface PutOptions {
  /** MIME content type (required for binary files) */
  contentType?: string;
}

/**
 * Core storage provider interface.
 *
 * All paths are logical paths like "projects/{id}/v{ver}/file.js".
 * The provider is responsible for mapping these to its native storage structure.
 */
export interface StorageProvider {
  /** Provider identifier */
  readonly name: string;

  /**
   * Write content (string or Buffer) to a path.
   * Overwrites if the file already exists.
   * @returns The public URL of the written file.
   */
  put(
    path: string,
    content: string | Buffer,
    options?: PutOptions
  ): Promise<string>;

  /**
   * Read file content as text.
   * @returns The text content, or null if the file does not exist.
   */
  get(path: string): Promise<string | null>;

  /**
   * Delete a file at the given path.
   */
  del(path: string): Promise<void>;

  /**
   * List all files under a given prefix.
   * Must handle pagination internally and return all results.
   * @returns Array of file entries with paths relative to the prefix.
   */
  list(prefix: string): Promise<StorageFileEntry[]>;

  /**
   * Get the public URL for a file, or null if it does not exist.
   */
  head(path: string): Promise<string | null>;

  /**
   * Copy a file from a source URL (or path) to a destination path.
   * Implementations should use server-side copy when possible.
   * @param sourceUrl The source URL or path to copy from.
   * @param destPath The destination logical path.
   * @returns The public URL of the copied file.
   */
  copy(sourceUrl: string, destPath: string): Promise<string>;
}
