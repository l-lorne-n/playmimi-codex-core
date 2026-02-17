import { type ModelMessage, isStaticToolUIPart, getStaticToolName, type UIMessage } from "ai";
import { start } from "workflow/api";
import { auth } from "@clerk/nextjs/server";
import { db, projects, messages, userRateLimits } from "@/lib/db";
import { eq, and, isNull } from "drizzle-orm";
import { buildSystemPrompt } from "@/lib/agent/system-prompt/index";
import * as blob from "@/lib/blob";
import { chatWorkflow } from "@/lib/agent/chat-workflow";
import {
  isValidAnyModelId,
  isOfficialModelId,
  isCustomModelId,
  DEFAULT_MODEL,
  type AnyModelId,
  isModelFree,
  isModelAvailable,
  getOfficialModelContextLimits,
} from "@/lib/models/config";
import { db as userDb, users } from "@/lib/db";
import { eq as eqOp } from "drizzle-orm";
import {
  buildCoreMessagesFromHistory,
  compactProjectContext,
  PRE_SEND_COMPACTION_THRESHOLD,
  shouldCompactByEstimate,
  type ContextLimits,
} from "@/lib/agent/context-compaction";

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

// Chat workflow can involve multiple tool calls including image generation
// Set a generous timeout of 10 minutes for complex game generation
export const maxDuration = 600;

export async function POST(request: Request) {
  // 楠岃瘉鐢ㄦ埛韬唤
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
  let contextLimits: ContextLimits | null = null;
  let customModelBaseUrl: string | undefined;

  if (isOfficialModelId(selectedModel)) {
    // Reject disabled (hidden) or unavailable official models
    if (!isModelAvailable(selectedModel)) {
      return Response.json(
        { error: 'model_unavailable', message: 'This model is currently unavailable. Please select a different model.' },
        { status: 400 }
      );
    }
    contextLimits = getOfficialModelContextLimits(selectedModel);
  } else if (isCustomModelId(selectedModel)) {
    isCustomModel = true;
    // Validate user has this model enabled
    const user = await userDb.query.users.findFirst({
      where: eqOp(users.clerkId, userId),
      columns: {
        enabledCustomModels: true,
        customModelProfiles: true,
        providerConfigs: true,
      },
    });
    if (!user?.enabledCustomModels?.includes(selectedModel)) {
      return Response.json(
        { error: 'model_not_enabled', message: 'This custom model is not enabled in your settings.' },
        { status: 400 }
      );
    }

    // Resolve local provider base URL from saved local model config.
    const withoutPrefix = selectedModel.replace(/^custom:/, '');
    const slashIdx = withoutPrefix.indexOf('/');
    if (slashIdx > 0) {
      const provider = withoutPrefix.slice(0, slashIdx);
      const providerModelId = withoutPrefix.slice(slashIdx + 1);
      const localModels = user.providerConfigs?.[provider]?.localModels;
      const localModel = localModels?.find((m) => m.modelId === providerModelId);
      const customProfile = user.customModelProfiles?.[selectedModel];
      const contextLength = customProfile?.contextLength ?? localModel?.contextLength ?? 200_000;
      const maxOutputTokens = customProfile?.maxOutputTokens ?? 8192;

      contextLimits = {
        contextLength: Math.max(1, contextLength),
        maxOutputTokens: Math.max(1, maxOutputTokens),
      };

      if (localModel?.baseUrl) {
        customModelBaseUrl = localModel.baseUrl;
      }
    } else {
      const customProfile = user.customModelProfiles?.[selectedModel];
      contextLimits = {
        contextLength: Math.max(1, customProfile?.contextLength ?? 200_000),
        maxOutputTokens: Math.max(1, customProfile?.maxOutputTokens ?? 8192),
      };
    }
  }

  if (!contextLimits) {
    return Response.json(
      { error: 'model_context_unavailable', message: 'Unable to determine model context limits.' },
      { status: 400 }
    );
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

  // 鑾峰彇椤圭洰淇℃伅锛堟帓闄ゅ凡鍒犻櫎鐨勯」鐩級
  const project = await db.query.projects.findFirst({
    where: and(eq(projects.id, projectId), isNull(projects.deletedAt)),
  });

  if (!project) {
    return new Response("Project not found", { status: 404 });
  }

  if (project.userId !== userId) {
    return new Response("Forbidden", { status: 403 });
  }

  // Rate limiting check (skip for custom models 鈥?user pays their own provider)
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

  // 鑾峰彇鍘嗗彶娑堟伅
  const historyMessages = await db.query.messages.findMany({
    where: eq(messages.projectId, projectId),
    orderBy: (messages, { asc }) => [asc(messages.createdAt)],
  });

  // 鑾峰彇褰撳墠鏂囦欢鍒楄〃
  const files = await blob.listFiles(projectId, project.currentVersion);
  const fileList = files.map((f) => f.path);

  // 鏋勫缓 System Prompt
  const conventionVer = project.conventionVer ?? 1;
  const systemPrompt = await buildSystemPrompt({
    gameId: project.playkitGameId,
    currentVersion: project.currentVersion,
    fileList,
    conventionVer,
  });

  // 鏋勫缓娑堟伅鍘嗗彶
  // Now we properly include tool calls using rawMessages saved from AI SDK's response.messages
  // This preserves thought_signatures needed by Gemini 3 models for multi-turn tool calling
  const mappedHistory = historyMessages.map((m) => ({
  role: m.role,
  content: m.content,
  rawMessages: m.rawMessages,
  toolCalls: m.toolCalls,
  createdAt: m.createdAt,
}));

let contextSummary = project.contextSummary;
let contextSummaryCutoffAt = project.contextSummaryCutoffAt;
let coreMessages: ModelMessage[] = buildCoreMessagesFromHistory({
  historyMessages: mappedHistory,
  contextSummary,
  contextSummaryCutoffAt,
  includeUserMessage: message,
});

// Auto-compact before sending when estimated context is near capacity.
if (
  historyMessages.length > 0 &&
  shouldCompactByEstimate({
    systemPrompt,
    coreMessages,
    limits: contextLimits,
    threshold: PRE_SEND_COMPACTION_THRESHOLD,
  })
) {
  console.log('[chat] Pre-send compaction triggered');
  const compacted = await compactProjectContext({
    projectId,
    existingSummary: contextSummary,
    existingCutoffAt: contextSummaryCutoffAt,
  });
  if (compacted.updated) {
    contextSummary = compacted.summary ?? contextSummary;
    contextSummaryCutoffAt = compacted.cutoffAt ?? contextSummaryCutoffAt;
    coreMessages = buildCoreMessagesFromHistory({
      historyMessages: mappedHistory,
      contextSummary,
      contextSummaryCutoffAt,
      includeUserMessage: message,
    });
  }
}

  // 淇濆瓨鐢ㄦ埛娑堟伅鍒版暟鎹簱
  await db.insert(messages).values({
    projectId,
    role: "user",
    content: message,
    versionBefore: project.currentVersion,
  });

  // 鍚姩 Workflow锛堝彲鎭㈠鐨勯暱娴佺▼锛?
  // 娉ㄦ剰锛氭暟鎹簱鍐欏叆锛堜繚瀛?assistant 娑堟伅銆佹洿鏂扮増鏈彿锛夌幇鍦ㄥ湪 workflow 鍐呴儴瀹屾垚
  // 浣跨敤 "use step" 鎸囦护纭繚杩欎簺鎿嶄綔鍏锋湁鎸佷箙鎬у拰鑷姩閲嶈瘯鑳藉姏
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
    contextLimits,
    customModelBaseUrl,
  }]);

  console.log("[chat] Workflow started, runId:", run.runId, "startingVersion:", project.currentVersion);

  // 杩斿洖鍙仮澶嶇殑娴佸紡鍝嶅簲
  // x-workflow-run-id 鍏佽瀹㈡埛绔柇绾垮悗鎭㈠娴?
  // 鏁版嵁搴撳啓鍏ョ敱 workflow 鍐呴儴鐨?step 淇濊瘉瀹屾垚锛屾棤闇€鍦ㄦ澶勭瓑寰?
  return new Response(run.readable, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "x-workflow-run-id": run.runId,
    },
  });
}


