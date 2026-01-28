import { generateText } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import type { GoogleGenerativeAIProviderOptions } from '@ai-sdk/google';
import { removeBackground } from './rembg';

// Using Gemini 2.5 Flash image generation capabilities
const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_AI_API_KEY,
});

/**
 * Strip data URL prefix from base64 string if present
 * e.g., "data:image/png;base64,iVBOR..." -> "iVBOR..."
 */
function stripDataUrlPrefix(base64: string): string {
  const dataUrlMatch = base64.match(/^data:[^;]+;base64,(.+)$/);
  if (dataUrlMatch) {
    return dataUrlMatch[1];
  }
  return base64;
}

// Supported aspect ratio types
type AspectRatio = '1:1' | '16:9' | '9:16' | '3:4' | '4:3' | '2:3' | '3:2' | '4:5' | '5:4' | '21:9';

// Size to aspect ratio mapping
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
 * Image generation result
 */
export interface GeneratedImageResult {
  /** Raw base64 data (without data URL prefix) */
  base64: string;
  /** MIME type, e.g. image/png */
  mimeType: string;
}

/**
 * Generate image using AI
 * @param prompt Image description
 * @param size Image size (optional)
 * @param transparent If true, remove background after generation (optional)
 * @returns Image base64 data and MIME type
 */
export async function generateImage(
  prompt: string,
  size?: '256x256' | '512x512' | '1024x1024',
  transparent?: boolean
): Promise<GeneratedImageResult> {
  // Determine aspect ratio
  const aspectRatio: AspectRatio = size ? (sizeToAspectRatio[size] ?? '1:1') : '1:1';

  console.log(`[generateImage] Generating image with prompt: "${prompt.substring(0, 50)}..."${transparent ? ' (transparent)' : ''}`);

  // Using Gemini 2.5 Flash image generation capabilities
  // Images are returned in the files array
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

  // Extract image file from response
  if (result.files && result.files.length > 0) {
    for (const file of result.files) {
      if (file.mediaType.startsWith('image/')) {
        // Strip data URL prefix if present (e.g., "data:image/png;base64,...")
        let cleanBase64 = stripDataUrlPrefix(file.base64);
        let mimeType = file.mediaType;

        // If transparent mode, remove background (non-blocking on failure)
        if (transparent) {
          console.log(`[generateImage] Removing background...`);
          try {
            cleanBase64 = await removeBackground(cleanBase64);
            // After rembg, the image is always PNG with transparency
            mimeType = 'image/png';
            console.log(`[generateImage] Background removed successfully`);
          } catch (rembgError) {
            // Log error but continue with original image
            console.error(`[generateImage] Failed to remove background, using original image:`, rembgError);
          }
        }

        console.log(`[generateImage] Image generated, mimeType: ${mimeType}, size: ${cleanBase64.length} chars`);
        return {
          base64: cleanBase64,
          mimeType,
        };
      }
    }
  }

  // If no image found, throw error
  throw new Error('No image generated in response');
}

/**
 * Generate cover image for a game
 * @param gameTitle Game title
 * @returns Image base64 data and MIME type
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
        // Strip data URL prefix if present
        const cleanBase64 = stripDataUrlPrefix(file.base64);
        console.log(`[generateCoverImage] Cover generated, mimeType: ${file.mediaType}`);
        return {
          base64: cleanBase64,
          mimeType: file.mediaType,
        };
      }
    }
  }

  throw new Error('No cover image generated');
}
