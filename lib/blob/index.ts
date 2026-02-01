import { put, del, list, head, copy } from '@vercel/blob';

/**
 * 获取项目版本的 Blob 路径前缀
 */
function getVersionPath(projectId: string, version: number): string {
  return `projects/${projectId}/v${version}`;
}

/**
 * 获取文件的完整 Blob 路径
 */
function getFilePath(projectId: string, version: number, filePath: string): string {
  // 确保 filePath 不以 / 开头
  const cleanPath = filePath.startsWith('/') ? filePath.slice(1) : filePath;
  return `${getVersionPath(projectId, version)}/${cleanPath}`;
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
  const blobPath = getFilePath(projectId, version, filePath);

  const blob = await put(blobPath, content, {
    access: 'public',
    addRandomSuffix: false,
    allowOverwrite: true,
  });

  return blob.url;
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

  const blobPath = getFilePath(projectId, version, filePath);

  const blob = await put(blobPath, buffer, {
    access: 'public',
    contentType: mimeType,
    addRandomSuffix: false,
    allowOverwrite: true,
  });

  console.log(`[blob] Binary file uploaded: ${filePath} -> ${blob.url}, size: ${buffer.length} bytes`);

  return blob.url;
}

/**
 * 读取文件内容
 */
export async function readFile(
  projectId: string,
  version: number,
  filePath: string
): Promise<string | null> {
  const blobPath = getFilePath(projectId, version, filePath);
  
  try {
    const blobInfo = await head(blobPath);
    if (!blobInfo) return null;
    
    const response = await fetch(blobInfo.url);
    if (!response.ok) return null;
    
    return await response.text();
  } catch {
    return null;
  }
}

/**
 * 列出项目版本的所有文件
 */
export async function listFiles(
  projectId: string,
  version: number
): Promise<{ path: string; url: string; size: number }[]> {
  const prefix = getVersionPath(projectId, version);
  const allBlobs: { path: string; url: string; size: number }[] = [];
  let cursor: string | undefined;

  do {
    const result = await list({ prefix, cursor });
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

/**
 * 删除文件
 */
export async function deleteFile(
  projectId: string,
  version: number,
  filePath: string
): Promise<void> {
  const blobPath = getFilePath(projectId, version, filePath);
  await del(blobPath);
}

/**
 * 复制整个版本的文件到新版本（用于版本快照）
 */
export async function copyVersion(
  projectId: string,
  fromVersion: number,
  toVersion: number
): Promise<void> {
  const files = await listFiles(projectId, fromVersion);

  await Promise.all(
    files.map(async (file) => {
      const response = await fetch(file.url);
      const contentType = response.headers.get('content-type') || '';

      if (contentType.startsWith('image/') || contentType.startsWith('audio/') || contentType.startsWith('video/')) {
        const arrayBuffer = await response.arrayBuffer();
        const base64 = Buffer.from(arrayBuffer).toString('base64');
        await writeBinaryFile(projectId, toVersion, file.path, base64, contentType);
      } else {
        const content = await response.text();
        await writeFile(projectId, toVersion, file.path, content);
      }
    })
  );
}

/**
 * 获取游戏预览 URL（index.html）
 */
export async function getPreviewUrl(
  projectId: string,
  version: number
): Promise<string | null> {
  const blobPath = getFilePath(projectId, version, 'index.html');

  try {
    const blobInfo = await head(blobPath);
    return blobInfo?.url ?? null;
  } catch {
    return null;
  }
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

  const blob = await put(blobPath, buffer, {
    access: 'public',
    contentType: mimeType,
    addRandomSuffix: false,
    allowOverwrite: true,
  });

  console.log(`[blob] Cover image uploaded: ${blobPath} -> ${blob.url}`);

  return blob.url;
}

/**
 * 列出样本模板的所有文件
 * 样本文件存储在 blob 的 samples/{template}/ 前缀下
 */
export async function listSampleFiles(
  template: string
): Promise<{ path: string; url: string; size: number }[]> {
  const prefix = `samples/${template}`;
  const allBlobs: { path: string; url: string; size: number }[] = [];
  let cursor: string | undefined;

  do {
    const result = await list({ prefix, cursor });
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

/**
 * 将样本模板的文件复制到项目版本中
 * 使用 Vercel Blob copy API 进行服务端复制（无需下载/上传）
 */
export async function copySampleToProject(
  template: string,
  projectId: string,
  version: number
): Promise<{ copiedFiles: string[] }> {
  const sampleFiles = await listSampleFiles(template);

  if (sampleFiles.length === 0) {
    throw new Error(`No sample files found for template: ${template}`);
  }

  const copiedFiles: string[] = [];

  await Promise.all(
    sampleFiles.map(async (file) => {
      const destPath = getFilePath(projectId, version, file.path);
      await copy(file.url, destPath, {
        access: 'public',
        addRandomSuffix: false,
      });
      copiedFiles.push(file.path);
    })
  );

  console.log(`[blob] Copied ${copiedFiles.length} files from template "${template}" to project ${projectId} v${version}`);

  return { copiedFiles };
}
