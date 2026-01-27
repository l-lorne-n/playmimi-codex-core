import { generateText } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import type { GoogleGenerativeAIProviderOptions } from '@ai-sdk/google';

// 使用 Gemini 2.5 Flash 的图像生成能力
const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_AI_API_KEY,
});

// 支持的宽高比类型
type AspectRatio = '1:1' | '16:9' | '9:16' | '3:4' | '4:3' | '2:3' | '3:2' | '4:5' | '5:4' | '21:9';

// 尺寸到宽高比的映射
const sizeToAspectRatio: Record<string, AspectRatio> = {
  '256x256': '1:1',
  '512x512': '1:1',
  '1024x1024': '1:1',
  '1024x576': '16:9',
  '576x1024': '9:16',
  '768x1024': '3:4',
  '1024x768': '4:3',
};

/**
 * 图片生成结果
 */
export interface GeneratedImageResult {
  /** 原始 base64 数据（不含 data URL 前缀） */
  base64: string;
  /** MIME 类型，如 image/png */
  mimeType: string;
}

/**
 * 使用 AI 生成图片
 * @param prompt 图片描述
 * @param size 图片尺寸（可选）
 * @returns 图片的 base64 数据和 MIME 类型
 */
export async function generateImage(
  prompt: string,
  size?: '256x256' | '512x512' | '1024x1024'
): Promise<GeneratedImageResult> {
  // 确定宽高比
  const aspectRatio: AspectRatio = size ? (sizeToAspectRatio[size] ?? '1:1') : '1:1';

  console.log(`[generateImage] Generating image with prompt: "${prompt.substring(0, 50)}..."`);

  // 使用 Gemini 2.5 Flash 的图像生成能力
  // 图像会作为 files 数组返回
  const model = process.env.DEFAULT_AI_PROVIDER === "GATEWAY"
    ? "google/gemini-2.5-flash-image"
    : google('gemini-2.5-flash-image');

  const result = await generateText({
    model,
    prompt: `Generate an image: ${prompt}`,
    providerOptions: {
      google: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: {
          aspectRatio,
        },
      } satisfies GoogleGenerativeAIProviderOptions,
    },
  });

  // 从响应中提取图片文件
  if (result.files && result.files.length > 0) {
    for (const file of result.files) {
      if (file.mediaType.startsWith('image/')) {
        console.log(`[generateImage] Image generated, mimeType: ${file.mediaType}, size: ${file.base64.length} chars`);
        return {
          base64: file.base64,
          mimeType: file.mediaType,
        };
      }
    }
  }

  // 如果没有找到图片，抛出错误
  throw new Error('No image generated in response');
}

/**
 * 为游戏生成封面图
 * @param gameTitle 游戏标题
 * @returns 图片的 base64 数据和 MIME 类型
 */
export async function generateCoverImage(
  gameTitle: string
): Promise<GeneratedImageResult> {
  const prompt = `Create a visually appealing game cover art for a game titled "${gameTitle}".
The image should be eye-catching, colorful, and suitable as a thumbnail/cover for a casual game.
Style: modern, playful, game-like aesthetic. No text in the image.`;

  console.log(`[generateCoverImage] Generating cover for: "${gameTitle}"`);

  const coverModel = process.env.DEFAULT_AI_PROVIDER === "GATEWAY"
    ? "google/gemini-2.5-flash-image"
    : google('gemini-2.5-flash-image');

  const result = await generateText({
    model: coverModel,
    prompt,
    providerOptions: {
      google: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: {
          aspectRatio: '16:9',
        },
      } satisfies GoogleGenerativeAIProviderOptions,
    },
  });

  if (result.files && result.files.length > 0) {
    for (const file of result.files) {
      if (file.mediaType.startsWith('image/')) {
        console.log(`[generateCoverImage] Cover generated, mimeType: ${file.mediaType}`);
        return {
          base64: file.base64,
          mimeType: file.mediaType,
        };
      }
    }
  }

  throw new Error('No cover image generated');
}
