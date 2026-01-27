import { type ModelMessage, isStaticToolUIPart, getStaticToolName, type UIMessage } from "ai";
import { start } from "workflow/api";
import { auth } from "@clerk/nextjs/server";
import { db, projects, messages } from "@/lib/db";
import { eq } from "drizzle-orm";
import { buildSystemPrompt } from "@/lib/agent/system-prompt";
import * as blob from "@/lib/blob";
import { chatWorkflow } from "@/lib/agent/chat-workflow";
import { isValidModelId, DEFAULT_MODEL, type ModelId } from "@/lib/models/config";

// Plan approval constants (shared with frontend)
const PLAN_APPROVAL = {
  APPROVED: 'APPROVED: User approved the plan. Proceed with implementation.',
  REJECTED: 'REJECTED: User rejected the plan.',
} as const;

// Chat workflow can involve multiple tool calls including image generation
// Set a generous timeout of 10 minutes for complex game generation
export const maxDuration = 600;

export async function POST(request: Request) {
  // 验证用户身份
  const { userId } = await auth();
  if (!userId) {
    return new Response("Unauthorized", { status: 401 });
  }

  // Get projectId and model from query parameters
  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId");
  const requestedModel = url.searchParams.get("model");

  // Validate model (fallback to project's model or default)
  let selectedModel: ModelId = DEFAULT_MODEL;
  if (requestedModel && isValidModelId(requestedModel)) {
    selectedModel = requestedModel;
  }

  const body = await request.json();

  const { messages: incomingMessages } = body as {
    messages: UIMessage[];
  };

  if (!projectId || !incomingMessages?.length) {
    console.log("Missing data - projectId:", projectId, "messages:", incomingMessages);
    return new Response("Missing projectId or messages", { status: 400 });
  }

  // Check if this is a HITL continuation (plan tool with result)
  // When user approves/rejects via addToolOutput, the assistant message will have the tool result
  let isHITLContinuation = false;
  let planApproved = false;

  for (const msg of incomingMessages) {
    if (msg.role === 'assistant' && msg.parts) {
      for (const part of msg.parts) {
        if (isStaticToolUIPart(part) && getStaticToolName(part) === 'plan') {
          if (part.state === 'output-available' && part.output) {
            isHITLContinuation = true;
            const output = String(part.output);
            planApproved = output.startsWith('APPROVED');
            console.log("[chat] HITL continuation detected, plan approved:", planApproved);
          }
        }
      }
    }
  }

  // Get the latest user message (for normal flow)
  const lastMessage = incomingMessages[incomingMessages.length - 1];

  // Extract text from user message or handle HITL
  let message: string;
  if (isHITLContinuation) {
    // For HITL, create a synthetic message based on approval status
    message = planApproved
      ? "[User approved the plan] Please proceed with the implementation."
      : "[User rejected the plan] Please ask what changes they would like.";
  } else if (lastMessage.role === 'user') {
    // Normal user message
    if (lastMessage.parts) {
      message = lastMessage.parts
        .filter((p): p is { type: 'text'; text: string } => p.type === 'text' && 'text' in p)
        .map((p) => p.text)
        .join('');
    } else {
      return new Response("User message has no content", { status: 400 });
    }
  } else {
    return new Response("Last message must be from user or HITL continuation", { status: 400 });
  }

  if (!message) {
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
  // Note: For Gemini 3, we only include text content to avoid thought_signature errors.
  // Tool call history is not included because Gemini 3 requires thought signatures
  // for multi-turn tool calling, and these are ephemeral/encrypted.
  // The current file state is already provided via fileList in the system prompt.
  const coreMessages: ModelMessage[] = historyMessages
    .filter((m) => {
      // Include all user messages
      if (m.role === "user") return true;
      // For assistant messages, only include if there's meaningful text content
      // Skip messages that only contain tool calls with no text
      return m.content && m.content.trim().length > 0;
    })
    .map((m) => ({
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
  // 注意：数据库写入（保存 assistant 消息、更新版本号）现在在 workflow 内部完成
  // 使用 "use step" 指令确保这些操作具有持久性和自动重试能力
  const run = await start(chatWorkflow, [{
    messages: coreMessages,
    systemPrompt,
    projectId,
    version: project.currentVersion,
    userId,
    selectedModel,
  }]);

  console.log("[chat] Workflow started, runId:", run.runId);

  // 返回可恢复的流式响应
  // x-workflow-run-id 允许客户端断线后恢复流
  // 数据库写入由 workflow 内部的 step 保证完成，无需在此处等待
  return new Response(run.readable, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "x-workflow-run-id": run.runId,
    },
  });
}
