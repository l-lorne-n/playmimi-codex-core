import { type ModelMessage } from "ai";
import { start } from "workflow/api";
import { auth } from "@clerk/nextjs/server";
import { db, projects, messages } from "@/lib/db";
import { eq } from "drizzle-orm";
import { buildSystemPrompt } from "@/lib/agent/system-prompt";
import * as blob from "@/lib/blob";
import { chatWorkflow, type ChatWorkflowResult } from "@/lib/agent/chat-workflow";

export async function POST(request: Request) {
  // 验证用户身份
  const { userId } = await auth();
  if (!userId) {
    return new Response("Unauthorized", { status: 401 });
  }

  // Get projectId from query parameter (WorkflowChatTransport body option has issues)
  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId");

  const body = await request.json();

  // AI SDK 6 sends messages with parts-based structure
  interface MessagePart {
    type: string;
    text?: string;
  }
  interface IncomingMessage {
    id: string;
    role: string;
    content?: string;
    parts?: MessagePart[];
  }

  const { messages: incomingMessages } = body as {
    messages: IncomingMessage[];
  };

  if (!projectId || !incomingMessages?.length) {
    console.log("Missing data - projectId:", projectId, "messages:", incomingMessages);
    return new Response("Missing projectId or messages", { status: 400 });
  }

  // Get the latest user message
  const lastMessage = incomingMessages[incomingMessages.length - 1];
  if (lastMessage.role !== 'user') {
    return new Response("Last message must be from user", { status: 400 });
  }

  // Extract text from parts or fallback to content
  let message: string;
  if (lastMessage.parts) {
    message = lastMessage.parts
      .filter((p) => p.type === 'text' && p.text)
      .map((p) => p.text)
      .join('');
  } else if (lastMessage.content) {
    message = lastMessage.content;
  } else {
    return new Response("Message has no content", { status: 400 });
  }

  // 获取项目信息
  const project = await db.query.projects.findFirst({
    where: eq(projects.id, projectId),
  });

  if (!project) {
    return new Response("Project not found", { status: 404 });
  }

  if (project.userId !== userId) {
    return new Response("Forbidden", { status: 403 });
  }

  // 获取历史消息
  const historyMessages = await db.query.messages.findMany({
    where: eq(messages.projectId, projectId),
    orderBy: (messages, { asc }) => [asc(messages.createdAt)],
  });

  // 获取当前文件列表
  const files = await blob.listFiles(projectId, project.currentVersion);
  const fileList = files.map((f) => f.path);

  // 构建 System Prompt
  const systemPrompt = buildSystemPrompt({
    gameId: project.playkitGameId,
    currentVersion: project.currentVersion,
    fileList,
  });

  // 构建消息历史
  const coreMessages: ModelMessage[] = historyMessages.map((m) => ({
    role: m.role as "user" | "assistant",
    content: m.content,
  }));

  // 添加当前用户消息
  coreMessages.push({ role: "user", content: message });

  // 保存用户消息到数据库
  await db.insert(messages).values({
    projectId,
    role: "user",
    content: message,
    versionBefore: project.currentVersion,
  });

  // 启动 Workflow（可恢复的长流程）
  const run = await start(chatWorkflow, [{
    messages: coreMessages,
    systemPrompt,
    projectId,
    version: project.currentVersion,
  }]);

  // 监听 workflow 完成事件，保存结果
  run.returnValue
    .then(async (result: ChatWorkflowResult) => {
      console.log("[chat] Workflow completed, saving result...", {
        textLength: result.text?.length,
        toolCallsCount: result.toolCalls?.length,
        toolCalls: result.toolCalls?.map(tc => tc.toolName),
      });

      // 检查是否有文件写入操作
      const hasFileWrite = result.toolCalls?.some(
        (tc: { toolName: string }) => tc.toolName === "writeFile" || tc.toolName === "deleteFile"
      );

      // 如果有文件变更，创建新版本
      let newVersion: number | undefined;
      if (hasFileWrite) {
        newVersion = project.currentVersion + 1;

        // 复制当前版本到新版本
        await blob.copyVersion(projectId, project.currentVersion, newVersion);

        // 更新项目版本号
        await db
          .update(projects)
          .set({
            currentVersion: newVersion,
            updatedAt: new Date(),
          })
          .where(eq(projects.id, projectId));

        console.log("[chat] Version updated:", newVersion);
      }

      // 保存 AI 响应到数据库
      await db.insert(messages).values({
        projectId,
        role: "assistant",
        content: result.text || "",
        toolCalls: result.toolCalls?.map((tc: { toolCallId: string; toolName: string; args: Record<string, unknown> }) => ({
          id: tc.toolCallId,
          toolName: tc.toolName,
          input: tc.args,
        })),
        versionCreated: newVersion,
        versionBefore: project.currentVersion,
      });

      console.log("[chat] Assistant message saved to database");
    })
    .catch((error) => {
      console.error("[chat] Failed to save workflow result:", error);
    });

  // 返回可恢复的流式响应
  // x-workflow-run-id 允许客户端断线后恢复流
  return new Response(run.readable, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "x-workflow-run-id": run.runId,
    },
  });
}
