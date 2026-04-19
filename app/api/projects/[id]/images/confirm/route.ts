import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { and, eq, isNull } from 'drizzle-orm';
import { getUserRole, isMaintainerOrAbove } from '@/lib/auth';
import { db, projects } from '@/lib/db';
import { writeProjectAssetImage } from '@/lib/storage';

const allowedMimeTypes = ['image/png', 'image/jpeg', 'image/webp'] as const;
const assetPathPattern = /^assets\/[a-zA-Z0-9/_-]+\.(png|jpg|jpeg|webp)$/;
const maxDecodedBytes = 10 * 1024 * 1024;
const maxBase64Length = Math.ceil(maxDecodedBytes * 4 / 3) + 16;

function normalizeBase64Payload(base64: string): string {
  const withoutDataUrl = base64.replace(/^data:[^;]+;base64,/, '');
  return withoutDataUrl.replace(/\s/g, '');
}

function isSafeAssetPath(assetPath: string): boolean {
  const segments = assetPath.split('/');
  return !assetPath.includes('..') && segments.every((segment) => segment.length > 0 && segment !== '.');
}

function isLikelyBase64(base64: string): boolean {
  return /^[A-Za-z0-9+/]+={0,2}$/.test(base64) && base64.length % 4 === 0;
}

const confirmBodySchema = z.object({
  assetPath: z.string().trim().min(1).max(260).regex(assetPathPattern, 'Asset path must stay inside assets/ and use a supported image extension'),
  base64: z.string().trim().min(1).max(maxBase64Length),
  mimeType: z.enum(allowedMimeTypes),
});

function getExpectedExtensions(mimeType: (typeof allowedMimeTypes)[number]): string[] {
  switch (mimeType) {
    case 'image/png':
      return ['png'];
    case 'image/jpeg':
      return ['jpg', 'jpeg'];
    case 'image/webp':
      return ['webp'];
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { userId, role } = userInfo;
  const { id: projectId } = await params;
  const project = await db.query.projects.findFirst({
    where: and(eq(projects.id, projectId), isNull(projects.deletedAt)),
  });

  if (!project) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  if (project.userId !== userId && !isMaintainerOrAbove(role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  let parsedBody: z.infer<typeof confirmBodySchema>;

  try {
    const body = await request.json();
    const result = confirmBodySchema.safeParse(body);

    if (!result.success) {
      return NextResponse.json({ error: 'Invalid confirm request', details: result.error.flatten() }, { status: 400 });
    }

    parsedBody = result.data;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const assetExtension = parsedBody.assetPath.split('.').pop()?.toLowerCase();
  const allowedExtensions = getExpectedExtensions(parsedBody.mimeType);
  if (!assetExtension || !allowedExtensions.includes(assetExtension)) {
    return NextResponse.json({ error: 'Asset path extension does not match mime type' }, { status: 400 });
  }

  if (!isSafeAssetPath(parsedBody.assetPath)) {
    return NextResponse.json({ error: 'Invalid asset path' }, { status: 400 });
  }

  const normalizedBase64 = normalizeBase64Payload(parsedBody.base64);
  if (!isLikelyBase64(normalizedBase64)) {
    return NextResponse.json({ error: 'Invalid base64 image payload' }, { status: 400 });
  }

  let byteSize = 0;
  try {
    const buffer = Buffer.from(normalizedBase64, 'base64');
    byteSize = buffer.length;

    if (byteSize === 0) {
      return NextResponse.json({ error: 'Empty image payload' }, { status: 400 });
    }

    if (byteSize > maxDecodedBytes) {
      return NextResponse.json({ error: 'Image payload exceeds 10MB limit' }, { status: 400 });
    }
  } catch {
    return NextResponse.json({ error: 'Invalid base64 image payload' }, { status: 400 });
  }

  try {
    const asset = await writeProjectAssetImage(
      projectId,
      project.currentVersion,
      parsedBody.assetPath,
      normalizedBase64,
      parsedBody.mimeType,
    );

    return NextResponse.json({
      success: true,
      asset: {
        projectId,
        version: project.currentVersion,
        path: asset.path,
        url: asset.url,
        mimeType: parsedBody.mimeType,
        byteSize,
      },
    });
  } catch (error) {
    console.error('[image-confirm] Failed to persist approved image:', error);
    return NextResponse.json({ error: 'Failed to persist approved image' }, { status: 500 });
  }
}
