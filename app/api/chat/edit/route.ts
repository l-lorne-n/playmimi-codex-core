import { auth } from "@clerk/nextjs/server";
import { db, projects, messages } from "@/lib/db";
import { eq, and, gte } from "drizzle-orm";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
  // 验证用户身份
  const { userId } = await auth();
  if (!userId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { projectId, messageId } = await request.json();

  if (!projectId || !messageId) {
    return new Response("Missing projectId or messageId", { status: 400 });
  }

  // 获取项目信息以验证权限
  const project = await db.query.projects.findFirst({
    where: eq(projects.id, projectId),
  });

  if (!project) {
    return new Response("Project not found", { status: 404 });
  }

  if (project.userId !== userId) {
    return new Response("Forbidden", { status: 403 });
  }

  // 获取被编辑的消息
  const editedMessage = await db.query.messages.findFirst({
    where: eq(messages.id, messageId),
  });

  if (!editedMessage) {
    return new Response("Message not found", { status: 404 });
  }

  // 获取回滚版本号
  const rollbackVersion = editedMessage.versionBefore ?? 0;

  // 删除该消息及其之后的所有消息
  await db.delete(messages).where(
    and(
      eq(messages.projectId, projectId),
      gte(messages.createdAt, editedMessage.createdAt)
    )
  );

  // 更新项目版本号到回滚版本
  await db
    .update(projects)
    .set({
      currentVersion: rollbackVersion,
      updatedAt: new Date(),
    })
    .where(eq(projects.id, projectId));

  return NextResponse.json({
    success: true,
    rollbackVersion
  });
}
