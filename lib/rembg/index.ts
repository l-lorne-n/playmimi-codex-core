import { getProvider } from './providers';
import type { RembgResponse, RembgOptions } from './types';

/**
 * Remove background from an image using the specified provider
 * @param imageBase64 - The base64-encoded image to process
 * @param options - Optional configuration (provider selection)
 * @returns RembgResponse with the processed image (background removed)
 *
 * @example
 * ```typescript
 * import { removeBackground } from '@/lib/rembg'
 *
 * const result = await removeBackground(base64ImageString)
 * // result.imageBase64 contains the image with background removed
 * ```
 */
export async function removeBackground(
  imageBase64: string,
  options?: RembgOptions
): Promise<RembgResponse> {
  const provider = getProvider(options?.provider);
  return provider.removeBackground(imageBase64);
}

// Re-export types for convenience
export type { RembgResponse, RembgProvider, RembgOptions } from './types';
