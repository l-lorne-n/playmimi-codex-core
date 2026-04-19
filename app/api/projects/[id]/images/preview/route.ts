import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { and, eq, isNull } from 'drizzle-orm';
import { getUserRole, isMaintainerOrAbove } from '@/lib/auth';
import { db, projects } from '@/lib/db';
import { generateHostedImagePreview } from '@/lib/agent/host-image';

const maxPreviewBytes = 5 * 1024 * 1024;

const previewBodySchema = z.object({
  prompt: z.string().trim().min(1).max(4000),
  aspectRatio: z.enum(['1:1', '16:9', '9:16', '3:4', '4:3', '2:3', '3:2', '4:5', '5:4', '21:9']).optional(),
  transparent: z.boolean().optional(),
});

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

  let parsedBody: z.infer<typeof previewBodySchema>;

  try {
    const body = await request.json();
    const result = previewBodySchema.safeParse(body);

    if (!result.success) {
      return NextResponse.json({ error: 'Invalid preview request', details: result.error.flatten() }, { status: 400 });
    }

    parsedBody = result.data;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  try {
    const preview = await generateHostedImagePreview({
      prompt: parsedBody.prompt,
      aspectRatio: parsedBody.aspectRatio,
      transparent: parsedBody.transparent,
    });

    if (preview.image.byteSize > maxPreviewBytes) {
      return NextResponse.json({ error: 'Preview image exceeds 5MB limit' }, { status: 413 });
    }

    return NextResponse.json({
      success: true,
      preview: {
        image: preview.image,
        metadata: {
          ...preview.metadata,
          projectId,
        },
      },
    });
  } catch (error) {
    console.error('[image-preview] Failed to generate image preview:', error);
    return NextResponse.json({ error: 'Failed to generate image preview' }, { status: 500 });
  }
}
