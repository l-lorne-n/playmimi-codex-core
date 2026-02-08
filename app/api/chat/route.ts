import { type ModelMessage, isStaticToolUIPart, getStaticToolName, type UIMessage } from "ai";
import { start } from "workflow/api";
import { auth } from "@clerk/nextjs/server";
import { db, projects, messages, userRateLimits } from "@/lib/db";
import { eq, and, isNull } from "drizzle-orm";
import { buildSystemPrompt } from "@/lib/agent/system-prompt/index";
import * as blob from "@/lib/blob";
import { chatWorkflow } from "@/lib/agent/chat-workflow";
import { isValidModelId, isValidAnyModelId, isOfficialModelId, isCustomModelId, DEFAULT_MODEL, type ModelId, type AnyModelId, isModelFree, isModelAvailable } from "@/lib/models/config";
import { db as userDb, users } from "@/lib/db";
import { eq as eqOp } from "drizzle-orm";

// PlayKit API for server-side balance check
const PLAYKIT_PRODUCTION = 'https://api.playkit.ai';
const PLAYKIT_STAGING = 'https://lab-staging.playkit.ai';
const isProduction = process.env.NEXT_PUBLIC_ENVIRONMENT !== 'STAGING';
const PLAYKIT_API = isProduction ? PLAYKIT_PRODUCTION : PLAYKIT_STAGING;

// Cooldown period: 5 minutes (300 seconds)
const COOLDOWN_MS = 5 * 60 * 1000;

// Fetch balance from PlayKit API using player token (read-only API, no token rotation)
async function fetchBalanceFromPlayKit(playerToken: string): Promise<number | null> {
  try {
    const response = await fetch(`${PLAYKIT_API}/api/external/player-info`, {
      headers: {
        'Authorization': `Bearer ${playerToken}`,
      },
    });

    if (!response.ok) return null;

    const data = await response.json();
    return data.credits ?? null;
  } catch (err) {
    console.error('[fetchBalanceFromPlayKit] Error:', err);
    return null;
  }
}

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

  // Validate model (support both official and custom models)
  let selectedModel: AnyModelId = DEFAULT_MODEL;
  if (requestedModel && isValidAnyModelId(requestedModel)) {
    selectedModel = requestedModel;
  }

  // Determine if custom model
  let isCustomModel = false;

  if (isOfficialModelId(selectedModel)) {
    // Reject disabled (hidden) or unavailable official models
    if (!isModelAvailable(selectedModel)) {
      return Response.json(
        { error: 'model_unavailable', message: 'This model is currently unavailable. Please select a different model.' },
        { status: 400 }
      );
    }
  } else if (isCustomModelId(selectedModel)) {
    isCustomModel = true;
    // Validate user has this model enabled
    const user = await userDb.query.users.findFirst({
      where: eqOp(users.clerkId, userId),
      columns: { enabledCustomModels: true },
    });
    if (!user?.enabledCustomModels?.includes(selectedModel)) {
      return Response.json(
        { error: 'model_not_enabled', message: 'This custom model is not enabled in your settings.' },
        { status: 400 }
      );
    }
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

  // 获取项目信息（排除已删除的项目）
  const project = await db.query.projects.findFirst({
    where: and(eq(projects.id, projectId), isNull(projects.deletedAt)),
  });

  if (!project) {
    return new Response("Project not found", { status: 404 });
  }

  if (project.userId !== userId) {
    return new Response("Forbidden", { status: 403 });
  }

  // Rate limiting check (skip for custom models — user pays their own provider)
  if (!isCustomModel) {
    // Fetch balance server-side from PlayKit using player token (read-only, no token rotation)
    // The player token is passed from the frontend via X-Player-Token header
    const playerToken = request.headers.get('X-Player-Token');
    let balance: number | null = null;

    if (playerToken) {
      balance = await fetchBalanceFromPlayKit(playerToken);
    }

    // Check if using a paid model with zero balance
    if (balance !== null && balance <= 0 && isOfficialModelId(selectedModel) && !isModelFree(selectedModel)) {
      return Response.json(
        { error: 'insufficient_balance', message: 'Please top up or switch to a free model' },
        { status: 402 }
      );
    }
  }

  // For free official models, always apply cooldown (regardless of balance)
  if (!isCustomModel && isOfficialModelId(selectedModel) && isModelFree(selectedModel)) {
    const rateLimit = await db.query.userRateLimits.findFirst({
      where: eq(userRateLimits.userId, userId),
    });

    if (rateLimit) {
      const elapsed = Date.now() - rateLimit.lastFreeMessageAt.getTime();
      if (elapsed < COOLDOWN_MS) {
        const remainingSeconds = Math.ceil((COOLDOWN_MS - elapsed) / 1000);
        return Response.json(
          { error: 'rate_limited', remainingSeconds },
          { status: 429 }
        );
      }
    }

    // Update last message timestamp (before sending to ensure timing starts from send)
    await db.insert(userRateLimits)
      .values({ userId, lastFreeMessageAt: new Date() })
      .onConflictDoUpdate({
        target: userRateLimits.userId,
        set: { lastFreeMessageAt: new Date(), updatedAt: new Date() },
      });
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
  const conventionVer = project.conventionVer ?? 1;
  const systemPrompt = await buildSystemPrompt({
    gameId: project.playkitGameId,
    currentVersion: project.currentVersion,
    fileList,
    conventionVer,
  });

  // 构建消息历史
  // Now we properly include tool calls using rawMessages saved from AI SDK's response.messages
  // This preserves thought_signatures needed by Gemini 3 models for multi-turn tool calling
  const coreMessages: ModelMessage[] = [];

  for (const m of historyMessages) {
    if (m.role === "user") {
      // User messages are simple text
      coreMessages.push({ role: "user", content: m.content });
    } else if (m.role === "assistant") {
      // For assistant messages, prefer rawMessages if available (includes tool calls + thought signatures)
      if (m.rawMessages && Array.isArray(m.rawMessages) && m.rawMessages.length > 0) {
        // Use complete AI SDK messages (preserves tool calls and thought signatures)
        for (const rawMsg of m.rawMessages) {
          coreMessages.push(rawMsg as ModelMessage);
        }
      } else if (m.content && m.content.trim().length > 0) {
        // Fallback for old messages without rawMessages: use text content only
        coreMessages.push({ role: "assistant", content: m.content });
      }
      // Note: messages with only tool calls but no rawMessages will be skipped (legacy data)
    }
  }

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
  console.log("[chat] Starting workflow with version:", project.currentVersion, "fileCount:", fileList.length);

  const run = await start(chatWorkflow, [{
    messages: coreMessages,
    systemPrompt,
    projectId,
    version: project.currentVersion,
    userId,
    selectedModel,
    conventionVer,
    isCustomModel,
  }]);

  console.log("[chat] Workflow started, runId:", run.runId, "startingVersion:", project.currentVersion);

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
