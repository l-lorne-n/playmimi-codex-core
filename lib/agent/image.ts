import { generateText } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';

// 使用 Gemini 2.5 Flash 的图像生成能力
const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_AI_API_KEY,
});

/**
 * 使用 AI 生成图片
 * @param prompt 图片描述
 * @param size 图片尺寸（可选）
 * @returns 图片 URL
 */
export async function generateImage(
  prompt: string,
  size?: '256x256' | '512x512' | '1024x1024'
): Promise<string> {
  // 使用 Gemini 2.5 Flash 的多模态能力生成图片
  // 注意：这里使用 generateText 因为 Gemini 的图像生成是通过 text 模型实现的
  const { text } = await generateText({
    model: google('gemini-2.5-flash-preview-05-20'),
    prompt: `Generate an image with the following description: ${prompt}. 
             Size preference: ${size || '512x512'}.
             Return only the base64 encoded image data.`,
  });

  // TODO: 根据实际 API 响应格式解析图片 URL
  // 这里是占位实现，实际需要根据 Gemini API 的图像生成响应格式调整
  return text;
}
