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
 * 生成图片 - 带自动重试
 */
async function generateImageStep(
  projectId: string,
  version: number,
  prompt: string,
  filename: string,
  size?: "256x256" | "512x512" | "1024x1024"
) {
  "use step";
  try {
    const imageUrl = await aiGenerateImage(prompt, size);

    // 下载图片并保存到 Blob
    const response = await fetch(imageUrl);
    const imageBuffer = await response.arrayBuffer();
    const base64 = Buffer.from(imageBuffer).toString("base64");
    const dataUrl = `data:image/png;base64,${base64}`;

    // 保存到 assets 文件夹
    const assetPath = `assets/${filename}`;
    const blobUrl = await blob.writeFile(projectId, version, assetPath, dataUrl);

    return {
      success: true,
      path: assetPath,
      url: blobUrl,
      prompt,
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "图片生成失败",
    };
  }
}

/**
 * LLM 生成步骤 - 带自动重试
 */
async function generateStep(
  systemPrompt: string,
  messages: ModelMessage[],
  projectId: string,
  version: number
) {
  "use step";

  // 获取可写流（写入 SSE 格式字符串）
  const writable = getWritable<string>();
  const writer = writable.getWriter();

  // 定义工具
  const tools = {
    writeFile: {
      description: "写入或更新项目中的文件",
      inputSchema: z.object({
        path: z.string().describe("文件路径"),
        content: z.string().describe("文件内容"),
      }),
      execute: async ({ path, content }: { path: string; content: string }) => {
        return writeFileStep(projectId, version, path, content);
      },
    },
    readFile: {
      description: "读取项目中的文件",
      inputSchema: z.object({
        path: z.string().describe("文件路径"),
      }),
      execute: async ({ path }: { path: string }) => {
        return readFileStep(projectId, version, path);
      },
    },
    listFiles: {
      description: "列出项目所有文件",
      inputSchema: z.object({}),
      execute: async () => {
        return listFilesStep(projectId, version);
      },
    },
    deleteFile: {
      description: "删除项目中的文件",
      inputSchema: z.object({
        path: z.string().describe("文件路径"),
      }),
      execute: async ({ path }: { path: string }) => {
        return deleteFileStep(projectId, version, path);
      },
    },
    generateImage: {
      description: "使用 AI 生成图片",
      inputSchema: z.object({
        prompt: z.string().describe("图片描述"),
        filename: z.string().describe("文件名"),
        size: z
          .enum(["256x256", "512x512", "1024x1024"])
          .optional()
          .describe("图片尺寸"),
      }),
      execute: async ({
        prompt,
        filename,
        size,
      }: {
        prompt: string;
        filename: string;
        size?: "256x256" | "512x512" | "1024x1024";
      }) => {
        return generateImageStep(projectId, version, prompt, filename, size);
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
    });
  } finally {
    // 确保关闭 writer
    await writer.close();
  }

  return { text: fullText, toolCalls };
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

  // 执行 LLM 生成步骤
  const result = await generateStep(systemPrompt, messages, projectId, version);

  console.log("[chatWorkflow] Workflow completed, result:", {
    textLength: result.text?.length,
    toolCallsCount: result.toolCalls?.length,
    toolNames: result.toolCalls?.map(tc => tc.toolName),
  });

  return result;
}
