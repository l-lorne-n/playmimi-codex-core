import { put, del, list, head } from '@vercel/blob';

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
  });
  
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
  
  const { blobs } = await list({ prefix });
  
  return blobs.map((blob) => ({
    // 提取相对路径
    path: blob.pathname.replace(`${prefix}/`, ''),
    url: blob.url,
    size: blob.size,
  }));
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
      const content = await response.text();
      await writeFile(projectId, toVersion, file.path, content);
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
