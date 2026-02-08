import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import nodePath from 'path';

const STORAGE_ROOT =
  process.env.LOCAL_STORAGE_PATH ||
  nodePath.join(process.cwd(), '.storage');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.tsx': 'text/plain; charset=utf-8',
};

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path: pathSegments } = await params;
  const filePath = pathSegments.join('/');

  // Security: prevent directory traversal
  const absPath = nodePath.resolve(STORAGE_ROOT, filePath);
  if (!absPath.startsWith(nodePath.resolve(STORAGE_ROOT))) {
    return new NextResponse('Forbidden', { status: 403 });
  }

  try {
    const data = await fs.readFile(absPath);

    // Try to get content type from sidecar meta file
    let contentType: string | undefined;
    try {
      const meta = JSON.parse(
        await fs.readFile(absPath + '.__meta__', 'utf-8')
      );
      contentType = meta.contentType;
    } catch {
      // Fallback to extension-based lookup
      const ext = nodePath.extname(filePath).toLowerCase();
      contentType = MIME_TYPES[ext] || 'application/octet-stream';
    }

    return new NextResponse(data, {
      headers: {
        'Content-Type': contentType!,
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  } catch {
    return new NextResponse('Not Found', { status: 404 });
  }
}
