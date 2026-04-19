import { generateText } from 'ai';
import type { GoogleGenerativeAIProviderOptions } from '@ai-sdk/google';
import { getGoogleModel } from '@/lib/models/providers';
import { removeBackground } from './rembg';

export type HostedImageAspectRatio = '1:1' | '16:9' | '9:16' | '3:4' | '4:3' | '2:3' | '3:2' | '4:5' | '5:4' | '21:9';

export interface HostedImagePreviewParams {
  prompt: string;
  aspectRatio?: HostedImageAspectRatio;
  transparent?: boolean;
}

export interface HostedImagePreviewResult {
  image: {
    base64: string;
    mimeType: string;
    byteSize: number;
  };
  metadata: {
    provider: 'google';
    model: 'gemini-2.5-flash-image';
    aspectRatio: HostedImageAspectRatio;
    transparent: boolean;
    generatedAt: string;
  };
}

const DEFAULT_ASPECT_RATIO: HostedImageAspectRatio = '1:1';

export const SIZE_TO_ASPECT_RATIO: Record<string, HostedImageAspectRatio> = {
  '256x256': '1:1',
  '512x512': '1:1',
  '1024x1024': '1:1',
  '1024x576': '16:9',
  '576x1024': '9:16',
  '768x1024': '3:4',
  '1024x768': '4:3',
};

export function stripDataUrlPrefix(base64: string): string {
  const dataUrlMatch = base64.match(/^data:[^;]+;base64,(.+)$/);
  if (dataUrlMatch) {
    return dataUrlMatch[1];
  }

  return base64;
}

export function resolveAspectRatio(size?: string): HostedImageAspectRatio {
  return size ? (SIZE_TO_ASPECT_RATIO[size] ?? DEFAULT_ASPECT_RATIO) : DEFAULT_ASPECT_RATIO;
}

export async function generateHostedImagePreview({
  prompt,
  aspectRatio = DEFAULT_ASPECT_RATIO,
  transparent = false,
}: HostedImagePreviewParams): Promise<HostedImagePreviewResult> {
  console.log(`[host-image] Generating preview with aspect ratio ${aspectRatio}${transparent ? ' (transparent)' : ''}`);

  const model = getGoogleModel('gemini-2.5-flash-image');
  const result = await generateText({
    model,
    prompt,
    providerOptions: {
      google: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: {
          aspectRatio,
        },
      } satisfies GoogleGenerativeAIProviderOptions,
    },
  });

  if (!result.files || result.files.length === 0) {
    throw new Error('No image generated in response');
  }

  for (const file of result.files) {
    if (!file.mediaType.startsWith('image/')) {
      continue;
    }

    let cleanBase64 = stripDataUrlPrefix(file.base64);
    let mimeType = file.mediaType;

    if (transparent) {
      try {
        cleanBase64 = await removeBackground(cleanBase64);
        mimeType = 'image/png';
      } catch (error) {
        console.error('[host-image] Background removal failed, returning original image:', error);
      }
    }

    const byteSize = Buffer.from(cleanBase64, 'base64').length;

    return {
      image: {
        base64: cleanBase64,
        mimeType,
        byteSize,
      },
      metadata: {
        provider: 'google',
        model: 'gemini-2.5-flash-image',
        aspectRatio,
        transparent,
        generatedAt: new Date().toISOString(),
      },
    };
  }

  throw new Error('No image generated in response');
}
