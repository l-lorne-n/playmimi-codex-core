import { auth } from "@clerk/nextjs/server";
import { db, projects, messages } from "@/lib/db";
import { eq, and, gte, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
  // 验证用户身份
  const { userId } = await auth();
  if (!userId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { projectId, messageId, originalContent } = await request.json();

  if (!projectId || (!messageId && !originalContent)) {
    return new Response("Missing projectId or message identifier", { status: 400 });
  }

  // 获取项目信息以验证权限（排除已删除的项目）
  const project = await db.query.projects.findFirst({
    where: and(eq(projects.id, projectId), isNull(projects.deletedAt)),
  });

  if (!project) {
    return new Response("Project not found", { status: 404 });
  }

  if (project.userId !== userId) {
    return new Response("Forbidden", { status: 403 });
  }

  // 获取被编辑的消息
  // Try to find by ID first (for messages loaded from DB), then by content (for newly created messages)
  let editedMessage = null;
  
  // Check if messageId looks like a valid UUID
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (messageId && uuidRegex.test(messageId)) {
    editedMessage = await db.query.messages.findFirst({
      where: eq(messages.id, messageId),
    });
  }
  
  // If not found by ID, try to find by content + projectId + role
  if (!editedMessage && originalContent) {
    editedMessage = await db.query.messages.findFirst({
      where: and(
        eq(messages.projectId, projectId),
        eq(messages.role, 'user'),
        eq(messages.content, originalContent)
      ),
      orderBy: (messages, { desc }) => [desc(messages.createdAt)],
    });
  }

  if (!editedMessage) {
    return new Response("Message not found", { status: 404 });
  }

  // 获取回滚版本号（消息发送时的版本，即 agent 将从此版本开始工作）
  const rollbackVersion = editedMessage.versionBefore ?? 0;

  console.log('[chat/edit] Rolling back from message:', editedMessage.id, 'to version:', rollbackVersion);

  // 删除该消息及其之后的所有消息
  await db.delete(messages).where(
    and(
      eq(messages.projectId, projectId),
      gte(messages.createdAt, editedMessage.createdAt)
    )
  );

  console.log('[chat/edit] Deleted messages from edit point onwards');

  // 更新项目版本号到回滚版本
  await db
    .update(projects)
    .set({
      currentVersion: rollbackVersion,
      updatedAt: new Date(),
    })
    .where(eq(projects.id, projectId));

  console.log('[chat/edit] Updated project.currentVersion to:', rollbackVersion);

  // If edit point is at/before compaction cutoff, clear rolling summary so user can branch from old history.
  if (project.contextSummaryCutoffAt && editedMessage.createdAt <= project.contextSummaryCutoffAt) {
    await db
      .update(projects)
      .set({
        contextSummary: null,
        contextSummaryCutoffAt: null,
        contextSummaryUpdatedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(projects.id, projectId));
    console.log('[chat/edit] Cleared rolling context summary due to rollback before cutoff');
  }

  return NextResponse.json({
    success: true,
    rollbackVersion
  });
}
