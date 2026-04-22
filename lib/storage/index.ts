import fs from 'fs/promises';
import nodePath from 'path';
import { getProvider } from './providers';

export type { StorageFileEntry, StorageProvider, PutOptions } from './types';

const REPO_SAMPLE_ROOT = nodePath.join(process.cwd(), 'sample');

function normalizeStorageIdentifierSegment(value: string | number, label: string): string {
  const normalized = String(value).trim();

  if (!normalized || normalized === '.' || normalized === '..' || normalized.includes('/') || normalized.includes('\\')) {
    throw new Error(`Invalid storage ${label}`);
  }

  return normalized;
}

function normalizeDurableFilePath(filePath: string): string {
  const cleanPath = filePath.trim().replace(/\\/g, '/').replace(/^\/+/, '');

  if (!cleanPath) {
    throw new Error('Project file path cannot be empty');
  }

  const segments = cleanPath.split('/');
  if (segments.some((segment) => segment.length === 0 || segment === '.' || segment === '..')) {
    throw new Error(`Project file path must stay within the durable version root: ${filePath}`);
  }

  return segments.join('/');
}

/**
 * 获取项目版本的 Blob 路径前缀
 */
function getVersionPath(projectId: string, version: number): string {
  const normalizedProjectId = normalizeStorageIdentifierSegment(projectId, 'project id');
  const normalizedVersion = normalizeStorageIdentifierSegment(version, 'project version');
  return `projects/${normalizedProjectId}/v${normalizedVersion}`;
}

/**
 * 获取文件的完整 Blob 路径
 */
function getFilePath(projectId: string, version: number, filePath: string): string {
  return `${getVersionPath(projectId, version)}/${normalizeDurableFilePath(filePath)}`;
}

/**
 * Strip data URL prefix from base64 string if present
 * e.g., "data:image/png;base64,iVBOR..." -> "iVBOR..."
 */
function stripDataUrlPrefix(base64: string): string {
  const dataUrlMatch = base64.match(/^data:[^;]+;base64,(.+)$/);
  if (dataUrlMatch) {
    return dataUrlMatch[1];
  }
  return base64;
}

function normalizeProjectAssetPath(filePath: string): string {
  const cleanPath = filePath.trim().replace(/\\/g, '/').replace(/^\/+/, '');

  if (!cleanPath.startsWith('assets/')) {
    throw new Error('Asset path must be inside assets/');
  }

  if (cleanPath.includes('..') || cleanPath.split('/').some(segment => segment.length === 0 || segment === '.')) {
    throw new Error('Invalid asset path');
  }

  return cleanPath;
}

function getRepoSampleRoot(template: string): string {
  return nodePath.join(REPO_SAMPLE_ROOT, template);
}

function getContentType(filePath: string): string | undefined {
  switch (nodePath.extname(filePath).toLowerCase()) {
    case '.css':
      return 'text/css; charset=utf-8';
    case '.html':
      return 'text/html; charset=utf-8';
    case '.js':
    case '.mjs':
      return 'text/javascript; charset=utf-8';
    case '.json':
      return 'application/json; charset=utf-8';
    case '.jsx':
      return 'text/jsx; charset=utf-8';
    case '.md':
      return 'text/markdown; charset=utf-8';
    case '.png':
      return 'image/png';
    case '.svg':
      return 'image/svg+xml';
    case '.ts':
      return 'text/typescript; charset=utf-8';
    case '.tsx':
      return 'text/tsx; charset=utf-8';
    case '.txt':
      return 'text/plain; charset=utf-8';
    default:
      return undefined;
  }
}

async function walkRepoSampleFiles(
  absoluteDir: string,
  rootDir: string,
  files: string[]
): Promise<void> {
  const entries = await fs.readdir(absoluteDir, { withFileTypes: true });

  for (const entry of entries) {
    const absolutePath = nodePath.join(absoluteDir, entry.name);

    if (entry.isDirectory()) {
      await walkRepoSampleFiles(absolutePath, rootDir, files);
      continue;
    }

    files.push(nodePath.relative(rootDir, absolutePath).replace(/\\/g, '/'));
  }
}

async function listRepoSampleFiles(template: string): Promise<string[]> {
  const repoSampleRoot = getRepoSampleRoot(template);

  try {
    await fs.access(repoSampleRoot);
  } catch {
    return [];
  }

  const files: string[] = [];
  await walkRepoSampleFiles(repoSampleRoot, repoSampleRoot, files);
  return files;
}

async function copyRepoSampleToProject(
  template: string,
  projectId: string,
  version: number
): Promise<{ copiedFiles: string[] }> {
  const provider = getProvider();
  const repoSampleRoot = getRepoSampleRoot(template);
  const repoSampleFiles = await listRepoSampleFiles(template);

  if (repoSampleFiles.length === 0) {
    throw new Error(`No sample files found for template: ${template}`);
  }

  const copiedFiles: string[] = [];

  await Promise.all(
    repoSampleFiles.map(async (filePath) => {
      const absolutePath = nodePath.join(repoSampleRoot, filePath);
      const content = await fs.readFile(absolutePath);
      const contentType = getContentType(filePath);

      await provider.put(getFilePath(projectId, version, filePath), content, contentType ? { contentType } : undefined);
      copiedFiles.push(filePath);
    })
  );

  console.log(`[blob] Copied ${copiedFiles.length} repo sample files from template "${template}" to project ${projectId} v${version}`);

  return { copiedFiles };
}

/**
 * 写入文件到 Blob
 */
export async function writeFile(
  projectId: string,
  version: number,
  filePath: string,
  content: string
): Promise<string> {
  const provider = getProvider();
  const blobPath = getFilePath(projectId, version, filePath);
  return provider.put(blobPath, content);
}

/**
 * 上传二进制文件到 Blob（从 base64 数据）
 * @param filePath 完整文件路径，由调用者决定（如 "assets/girl.png" 或 "images/bg.jpg"）
 * @returns 公开 URL
 */
export async function writeBinaryFile(
  projectId: string,
  version: number,
  filePath: string,
  base64Data: string,
  mimeType: string
): Promise<string> {
  // Strip data URL prefix if present (safety measure)
  const cleanBase64 = stripDataUrlPrefix(base64Data);

  // Remove any whitespace/newlines from base64 string
  const trimmedBase64 = cleanBase64.replace(/\s/g, '');

  // Validate base64 format (basic check)
  if (trimmedBase64.length === 0) {
    console.error(`[blob] Empty base64 data for ${filePath}`);
    throw new Error('Empty base64 data');
  }

  // 转换 base64 为 Buffer
  const buffer = Buffer.from(trimmedBase64, 'base64');

  // Validate buffer is not empty
  if (buffer.length === 0) {
    throw new Error('Empty image data');
  }

  // 检查文件大小 (最大 10MB)
  const maxSize = 10 * 1024 * 1024;
  if (buffer.length > maxSize) {
    throw new Error(`文件过大: ${buffer.length} bytes (最大 10MB)`);
  }

  const provider = getProvider();
  const blobPath = getFilePath(projectId, version, filePath);
  const url = await provider.put(blobPath, buffer, { contentType: mimeType });

  console.log(`[blob] Binary file uploaded: ${filePath} -> ${url}, size: ${buffer.length} bytes`);

  return url;
}

/**
 * Upload an approved project asset image into durable project storage.
 */
export async function writeProjectAssetImage(
  projectId: string,
  version: number,
  filePath: string,
  base64Data: string,
  mimeType: string
): Promise<{ path: string; url: string }> {
  const normalizedPath = normalizeProjectAssetPath(filePath);
  const url = await writeBinaryFile(projectId, version, normalizedPath, base64Data, mimeType);

  return {
    path: normalizedPath,
    url,
  };
}

/**
 * 读取文件内容
 */
export async function readFile(
  projectId: string,
  version: number,
  filePath: string
): Promise<string | null> {
  const provider = getProvider();
  const blobPath = getFilePath(projectId, version, filePath);
  return provider.get(blobPath);
}

/**
 * 列出项目版本的所有文件
 */
export async function listFiles(
  projectId: string,
  version: number
): Promise<{ path: string; url: string; size: number }[]> {
  const provider = getProvider();
  const prefix = getVersionPath(projectId, version);
  return provider.list(prefix);
}

/**
 * 删除文件
 */
export async function deleteFile(
  projectId: string,
  version: number,
  filePath: string
): Promise<void> {
  const provider = getProvider();
  const blobPath = getFilePath(projectId, version, filePath);
  return provider.del(blobPath);
}

/**
 * 复制整个版本的文件到新版本（用于版本快照）
 */
export async function copyVersion(
  projectId: string,
  fromVersion: number,
  toVersion: number
): Promise<void> {
  const provider = getProvider();
  const files = await listFiles(projectId, fromVersion);

  await Promise.all(
    files.map(async (file) => {
      const destPath = getFilePath(projectId, toVersion, file.path);
      await provider.copy(file.url, destPath);
    })
  );
}

/**
 * 获取某个 durable 项目版本的预览 URL（index.html）。
 * Durable blob preview remains version-based. Live workspace preview is served
 * separately from the Box runtime and is never written back into durable storage.
 */
export async function getPreviewUrl(
  projectId: string,
  version: number
): Promise<string | null> {
  const provider = getProvider();
  const blobPath = getFilePath(projectId, version, 'index.html');
  return provider.head(blobPath);
}

/**
 * 上传项目封面图（项目级别，不属于任何版本）
 */
export async function writeCoverImage(
  projectId: string,
  base64Data: string,
  mimeType: string
): Promise<string> {
  const buffer = Buffer.from(base64Data, 'base64');

  // 根据 MIME 类型确定扩展名
  const ext = mimeType === 'image/png' ? 'png' : 'jpg';
  const blobPath = `projects/${projectId}/cover.${ext}`;

  const provider = getProvider();
  const url = await provider.put(blobPath, buffer, { contentType: mimeType });

  console.log(`[blob] Cover image uploaded: ${blobPath} -> ${url}`);

  return url;
}

/**
 * 列出样本模板的所有文件
 * 样本文件存储在 blob 的 samples/{template}/ 前缀下
 */
export async function listSampleFiles(
  template: string
): Promise<{ path: string; url: string; size: number }[]> {
  const provider = getProvider();
  return provider.list(`samples/${template}`);
}

/**
 * 将样本模板的文件复制到项目版本中
 */
export async function copySampleToProject(
  template: string,
  projectId: string,
  version: number
): Promise<{ copiedFiles: string[] }> {
  const provider = getProvider();
  const sampleFiles = await listSampleFiles(template);

  if (sampleFiles.length === 0) {
    return copyRepoSampleToProject(template, projectId, version);
  }

  const copiedFiles: string[] = [];

  await Promise.all(
    sampleFiles.map(async (file) => {
      const destPath = getFilePath(projectId, version, file.path);
      await provider.copy(file.url, destPath);
      copiedFiles.push(file.path);
    })
  );

  console.log(`[blob] Copied ${copiedFiles.length} files from template "${template}" to project ${projectId} v${version}`);

  return { copiedFiles };
}
