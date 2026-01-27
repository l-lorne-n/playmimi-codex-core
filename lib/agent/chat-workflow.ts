/**
 * PlayMimi Chat Workflow
 * 使用 Workflow DevKit 实现可恢复的 AI 对话流程
 */
import { streamText, stepCountIs } from "ai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { getWritable } from "workflow";
import { z } from "zod";
import * as blob from "@/lib/blob";
import { generateImage as aiGenerateImage } from "./image";
import type { ModelMessage } from "ai";

// 初始化 Google AI
const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_AI_API_KEY,
});

// ============================================
// Step Functions (带自动重试能力)
// ============================================

/**
 * 写入文件 - 带自动重试
 */
async function writeFileStep(
  projectId: string,
  version: number,
  path: string,
  content: string
) {
  "use step";
  const url = await blob.writeFile(projectId, version, path, content);
  return { success: true, path, url };
}

/**
 * 读取文件 - 带自动重试
 */
async function readFileStep(
  projectId: string,
  version: number,
  path: string
) {
  "use step";
  const content = await blob.readFile(projectId, version, path);
  if (content === null) {
    return { success: false, error: `文件不存在: ${path}` };
  }
  return { success: true, path, content };
}

/**
 * 列出文件 - 带自动重试
 */
async function listFilesStep(projectId: string, version: number) {
  "use step";
  const files = await blob.listFiles(projectId, version);
  return {
    success: true,
    version,
    files: files.map((f) => ({ path: f.path, size: f.size })),
  };
}

/**
 * 删除文件 - 带自动重试
 */
async function deleteFileStep(
  projectId: string,
  version: number,
  path: string
) {
  "use step";
  await blob.deleteFile(projectId, version, path);
  return { success: true, path, message: `已删除: ${path}` };
}

/**
 * 复制版本文件 - 带自动重试
 */
async function copyVersionStep(
  projectId: string,
  fromVersion: number,
  toVersion: number
) {
  "use step";

  await blob.copyVersion(projectId, fromVersion, toVersion);

  return { success: true, fromVersion, toVersion };
}

/**
 * Tool call data type
 */
interface ToolCallData {
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
}

/**
 * 保存 Assistant 消息到数据库 - 带自动重试
 */
async function saveAssistantMessageStep(
  projectId: string,
  content: string,
  toolCalls: ToolCallData[],
  versionCreated: number | undefined,
  versionBefore: number
) {
  "use step";

  const { db, messages } = await import("@/lib/db");

  await db.insert(messages).values({
    projectId,
    role: "assistant",
    content: content || "",
    toolCalls: toolCalls.map(tc => ({
      id: tc.toolCallId,
      toolName: tc.toolName,
      input: tc.args,
    })),
    versionCreated,
    versionBefore,
  });

  console.log("[saveAssistantMessageStep] Assistant message saved to database");

  return { success: true };
}

/**
 * 更新项目版本号 - 带自动重试
 */
async function updateProjectVersionStep(
  projectId: string,
  newVersion: number
) {
  "use step";

  const { db, projects } = await import("@/lib/db");
  const { eq } = await import("drizzle-orm");

  await db.update(projects).set({
    currentVersion: newVersion,
    updatedAt: new Date(),
  }).where(eq(projects.id, projectId));

  console.log("[updateProjectVersionStep] Version updated to:", newVersion);

  return { success: true, newVersion };
}

/**
 * 生成图片 - 带自动重试
 * @param path 完整文件路径，由 agent 决定（如 "assets/girl.png"）
 */
async function generateImageStep(
  projectId: string,
  version: number,
  prompt: string,
  path: string,
  size?: "256x256" | "512x512" | "1024x1024"
) {
  "use step";
  try {
    // 生成图片，返回 base64 和 mimeType
    const imageResult = await aiGenerateImage(prompt, size);

    // 上传到 agent 指定的路径
    const url = await blob.writeBinaryFile(
      projectId,
      version,
      path,
      imageResult.base64,
      imageResult.mimeType
    );

    console.log(`[generateImageStep] Image saved: ${path} -> ${url}`);

    return {
      success: true,
      path,
      url,
      prompt,
    };
  } catch (error) {
    console.error(`[generateImageStep] Error:`, error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "图片生成失败",
    };
  }
}

/**
 * LLM 生成步骤 - 带自动重试
 * 版本管理：第一次写操作时创建新版本，后续操作在新版本下进行
 */
async function generateStep(
  systemPrompt: string,
  messages: ModelMessage[],
  projectId: string,
  version: number
): Promise<{
  text: string;
  toolCalls: Array<{ toolCallId: string; toolName: string; args: Record<string, unknown> }>;
  newVersion?: number;
}> {
  "use step";

  // 获取可写流（写入 SSE 格式字符串）
  const writable = getWritable<string>();
  const writer = writable.getWriter();

  // 版本管理状态
  let workingVersion = version;
  let newVersionCreated: number | undefined = undefined;

  /**
   * 确保新版本已创建（首次写操作时调用）
   * 复制当前版本到新版本，并更新 DB
   */
  async function ensureNewVersion(): Promise<number> {
    if (newVersionCreated !== undefined) {
      return newVersionCreated;
    }

    const newVersion = version + 1;
    console.log(`[generateStep] First write detected, creating version ${newVersion}`);

    // 复制当前版本到新版本
    await blob.copyVersion(projectId, version, newVersion);

    // 更新数据库版本号
    const { db, projects } = await import("@/lib/db");
    const { eq } = await import("drizzle-orm");
    await db.update(projects).set({
      currentVersion: newVersion,
      updatedAt: new Date(),
    }).where(eq(projects.id, projectId));

    workingVersion = newVersion;
    newVersionCreated = newVersion;

    console.log(`[generateStep] Version ${newVersion} created and DB updated`);
    return newVersion;
  }

  // 定义工具
  const tools = {
    writeFile: {
      description: "写入或更新项目中的文件",
      inputSchema: z.object({
        path: z.string().describe("文件路径"),
        content: z.string().describe("文件内容"),
      }),
      execute: async ({ path, content }: { path: string; content: string }) => {
        await ensureNewVersion();
        return writeFileStep(projectId, workingVersion, path, content);
      },
    },
    readFile: {
      description: "读取项目中的文件",
      inputSchema: z.object({
        path: z.string().describe("文件路径"),
      }),
      execute: async ({ path }: { path: string }) => {
        // 读取使用工作版本（如果已创建新版本则读新版本，否则读原版本）
        return readFileStep(projectId, workingVersion, path);
      },
    },
    listFiles: {
      description: "列出项目所有文件",
      inputSchema: z.object({}),
      execute: async () => {
        return listFilesStep(projectId, workingVersion);
      },
    },
    deleteFile: {
      description: "删除项目中的文件",
      inputSchema: z.object({
        path: z.string().describe("文件路径"),
      }),
      execute: async ({ path }: { path: string }) => {
        await ensureNewVersion();
        return deleteFileStep(projectId, workingVersion, path);
      },
    },
    generateImage: {
      description: "使用 AI 生成图片并保存到指定路径",
      inputSchema: z.object({
        prompt: z.string().describe("图片描述"),
        path: z.string().describe("保存路径，如 assets/girl.png"),
        size: z
          .enum(["256x256", "512x512", "1024x1024"])
          .optional()
          .describe("图片尺寸"),
      }),
      execute: async ({
        prompt,
        path,
        size,
      }: {
        prompt: string;
        path: string;
        size?: "256x256" | "512x512" | "1024x1024";
      }) => {
        await ensureNewVersion();
        return generateImageStep(projectId, workingVersion, prompt, path, size);
      },
    },
  };

  // 使用 streamText 生成响应
  const result = streamText({
    model: google("gemini-3-flash-preview"),
    system: systemPrompt,
    messages,
    tools,
    stopWhen: stepCountIs(10),
    experimental_telemetry: {
      isEnabled: true
    }
  });

  // 将流数据写入 workflow 流
  let fullText = "";
  const toolCalls: Array<{
    toolCallId: string;
    toolName: string;
    args: Record<string, unknown>;
  }> = [];

  // 使用 toUIMessageStream 转换为客户端期望的 UIMessageChunk 格式
  const uiStream = result.toUIMessageStream();

  try {
    for await (const chunk of uiStream) {
      // 将 UI 消息块序列化为 SSE 格式写入流
      // HTTP 响应流只接受 string/Buffer/Uint8Array
      await writer.write(`data: ${JSON.stringify(chunk)}\n\n`);

      // 收集完整文本
      if (chunk.type === "text-delta") {
        fullText += chunk.delta;
      }

      // 收集工具调用（tool-input-available 表示工具调用输入已完成）
      if (chunk.type === "tool-input-available") {
        console.log("[generateStep] Tool call detected:", chunk.toolName);
        toolCalls.push({
          toolCallId: chunk.toolCallId,
          toolName: chunk.toolName,
          args: chunk.input as Record<string, unknown>,
        });
      }
    }

    // 发送完成信号
    await writer.write(`data: [DONE]\n\n`);

    console.log("[generateStep] Stream completed, collected:", {
      textLength: fullText.length,
      toolCallsCount: toolCalls.length,
      toolNames: toolCalls.map(tc => tc.toolName),
      newVersion: newVersionCreated,
    });
  } finally {
    // 确保关闭 writer
    await writer.close();
  }

  return { text: fullText, toolCalls, newVersion: newVersionCreated };
}

// ============================================
// Main Workflow
// ============================================

export interface ChatWorkflowInput {
  messages: ModelMessage[];
  systemPrompt: string;
  projectId: string;
  version: number;
}

export interface ChatWorkflowResult {
  text: string;
  toolCalls: Array<{
    toolCallId: string;
    toolName: string;
    args: Record<string, unknown>;
  }>;
}

/**
 * 主聊天 Workflow
 * 可恢复、可重试的 AI 对话流程
 */
export async function chatWorkflow(
  input: ChatWorkflowInput
): Promise<ChatWorkflowResult> {
  "use workflow";

  const { messages, systemPrompt, projectId, version } = input;

  console.log("[chatWorkflow] Starting workflow for project:", projectId, "version:", version);

  // 1. 执行 LLM 生成步骤
  const result = await generateStep(systemPrompt, messages, projectId, version);

  console.log("[chatWorkflow] LLM generation completed:", {
    textLength: result.text?.length,
    toolCallsCount: result.toolCalls?.length,
    toolNames: result.toolCalls?.map(tc => tc.toolName),
  });

  // 2. 检查是否有文件变更操作
  const hasFileWrite = result.toolCalls?.some(
    tc => tc.toolName === "writeFile" || tc.toolName === "deleteFile"
  );

  // 3. 如果有文件变更，创建新版本
  let newVersion: number | undefined;
  if (hasFileWrite) {
    newVersion = version + 1;
    console.log("[chatWorkflow] File changes detected, creating new version:", newVersion);

    // 复制当前版本到新版本
    await copyVersionStep(projectId, version, newVersion);

    // 更新项目版本号
    await updateProjectVersionStep(projectId, newVersion);
  }

  // 4. 保存 assistant 消息到数据库（由 step 保证持久化）
  console.log("[chatWorkflow] Saving assistant message...");
  await saveAssistantMessageStep(
    projectId,
    result.text,
    result.toolCalls || [],
    newVersion,
    version
  );

  console.log("[chatWorkflow] Workflow completed successfully");

  return result;
}
