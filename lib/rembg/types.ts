/**
 * Response from background removal operation
 */
export interface RembgResponse {
  /** Unique identifier for the operation */
  id: string;
  /** Base64-encoded image with background removed */
  imageBase64: string;
  /** Original image dimensions (if available) */
  width?: number;
  height?: number;
}

/**
 * Provider interface for implementing different rembg providers
 */
export interface RembgProvider {
  /** Provider name identifier */
  name: string;
  /**
   * Remove background from an image
   * @param imageBase64 - Base64-encoded input image
   * @returns RembgResponse with the processed image
   */
  removeBackground(imageBase64: string): Promise<RembgResponse>;
}

/**
 * Options for the removeBackground function
 */
export interface RembgOptions {
  /** Provider to use (default: 'replicate') */
  provider?: string;
}
