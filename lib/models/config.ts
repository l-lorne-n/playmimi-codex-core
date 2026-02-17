/**
 * Model Configuration
 */

export type ProviderEntry = {
  provider: string;
  sdk: 'google' | 'anthropic' | 'gateway';
  modelId: string;
  weight: number;
};

export interface ModelContextLimits {
  contextLength: number;
  maxOutputTokens: number;
}

export const MODELS = {
  'gemini-3-flash': {
    id: 'gemini-3-flash',
    displayName: 'Mimo Tiny',
    providers: [
      { provider: 'google', sdk: 'google', modelId: 'gemini-3-flash-preview', weight: 1 },
      { provider: 'gateway', sdk: 'gateway', modelId: 'google/gemini-3-flash', weight: 0 },
    ] as const satisfies readonly ProviderEntry[],
    isPaid: false,
    labelType: 'limited-free' as const,
    inputCostUsdPerMtok: 0,
    outputCostUsdPerMtok: 0,
    hidden: true,
    contextLength: 1_000_000,
    maxOutputTokens: 65_536,
  },
  'gemini-3-flash-paid': {
    id: 'gemini-3-flash-paid',
    displayName: 'Mimo Tiny+',
    providers: [
      { provider: 'google', sdk: 'google', modelId: 'gemini-3-flash-preview', weight: 1 },
      { provider: 'gateway', sdk: 'gateway', modelId: 'google/gemini-3-flash', weight: 0 },
    ] as const satisfies readonly ProviderEntry[],
    isPaid: true,
    labelType: 'paid' as const,
    inputCostUsdPerMtok: 1.0,
    outputCostUsdPerMtok: 4.0,
    hidden: false,
    contextLength: 1_000_000,
    maxOutputTokens: 65_536,
  },
  'gemini-3-pro': {
    id: 'gemini-3-pro',
    displayName: 'Mimo Neo',
    providers: [
      { provider: 'google', sdk: 'google', modelId: 'gemini-3-pro-preview', weight: 1 },
      { provider: 'gateway', sdk: 'gateway', modelId: 'google/gemini-3-pro-preview', weight: 0 },
    ] as const satisfies readonly ProviderEntry[],
    isPaid: true,
    labelType: 'paid' as const,
    inputCostUsdPerMtok: 3.0,
    outputCostUsdPerMtok: 15.0,
    hidden: true,
    contextLength: 1_000_000,
    maxOutputTokens: 65_536,
  },
  'claude-opus-4.5': {
    id: 'claude-opus-4.5',
    displayName: 'Mimo Strong',
    providers: [
      { provider: 'gateway', sdk: 'gateway', modelId: 'anthropic/claude-opus-4.5', weight: 0 },
      { provider: 'v36', sdk: 'anthropic', modelId: 'cc-opus-4-5-20251101', weight: 1 },
    ] as const satisfies readonly ProviderEntry[],
    isPaid: true,
    labelType: 'paid' as const,
    inputCostUsdPerMtok: 6.0,
    outputCostUsdPerMtok: 30.0,
    hidden: false,
    contextLength: 200_000,
    maxOutputTokens: 32_000,
  },
} as const;

export type ModelId = keyof typeof MODELS;
export type OfficialModelId = ModelId;
export type ModelConfig = typeof MODELS[ModelId];
export type OfficialModelConfig = ModelConfig & { isCustom?: false };

export const DEFAULT_MODEL: ModelId = 'gemini-3-flash-paid';

// --- Custom model types ---

export type CustomModelId = `custom:${string}`;
export type AnyModelId = OfficialModelId | CustomModelId;
export type CustomProviderType =
  | 'anthropic'
  | 'google'
  | 'openai'
  | 'openrouter'
  | 'minimax'
  | 'openai-compatible'
  | 'ollama';

export interface CustomModelConfig {
  id: CustomModelId;
  displayName: string;
  providerType: CustomProviderType;
  providerModelId: string;
  isPaid: false;
  isCustom: true;
  baseUrl?: string;
  contextLength?: number;
  maxOutputTokens?: number;
}

export type AnyModelConfig = OfficialModelConfig | CustomModelConfig;

export function isOfficialModelId(modelId: string): modelId is OfficialModelId {
  return modelId in MODELS;
}

export function isCustomModelId(modelId: string): modelId is CustomModelId {
  return modelId.startsWith('custom:');
}

export function isValidAnyModelId(modelId: string): modelId is AnyModelId {
  return isOfficialModelId(modelId) || isCustomModelId(modelId);
}

/**
 * Parse a custom model ID into provider and model ID.
 * "custom:anthropic/claude-sonnet-4" -> { provider: "anthropic", modelId: "claude-sonnet-4" }
 * "custom:openrouter/meta-llama/llama-3-70b" -> { provider: "openrouter", modelId: "meta-llama/llama-3-70b" }
 */
export function parseCustomModelId(id: CustomModelId): { provider: CustomProviderType; modelId: string } {
  const withoutPrefix = id.slice('custom:'.length);
  const slashIndex = withoutPrefix.indexOf('/');
  if (slashIndex === -1) throw new Error(`Invalid custom model ID: ${id}`);

  const provider = withoutPrefix.slice(0, slashIndex) as CustomProviderType;
  const modelId = withoutPrefix.slice(slashIndex + 1);
  return { provider, modelId };
}

export function buildCustomModelConfig(
  customModelId: CustomModelId,
  overrides?: {
    baseUrl?: string;
    contextLength?: number;
    maxOutputTokens?: number;
  }
): CustomModelConfig {
  const { provider, modelId } = parseCustomModelId(customModelId);
  return {
    id: customModelId,
    displayName: modelId,
    providerType: provider,
    providerModelId: modelId,
    isPaid: false,
    isCustom: true,
    baseUrl: overrides?.baseUrl,
    contextLength: overrides?.contextLength,
    maxOutputTokens: overrides?.maxOutputTokens,
  };
}

/**
 * Check if a model has at least one active provider (weight > 0)
 */
function hasActiveProvider(model: ModelConfig): boolean {
  return model.providers.some((p) => p.weight > 0);
}

/**
 * Get model config
 */
export function getModelConfig(modelId: string | undefined | null): ModelConfig {
  if (modelId && modelId in MODELS) {
    return MODELS[modelId as ModelId];
  }
  return MODELS[DEFAULT_MODEL];
}

/**
 * Validate official model ID
 */
export function isValidModelId(modelId: string): modelId is ModelId {
  return modelId in MODELS;
}

/**
 * Get available official models
 */
export function getAvailableModels(): ModelConfig[] {
  return Object.values(MODELS).filter((model) => {
    if (model.hidden) {
      return false;
    }
    if (!hasActiveProvider(model)) {
      return false;
    }
    return true;
  });
}

/**
 * Check model availability in current config
 */
export function isModelAvailable(modelId: string): boolean {
  if (isCustomModelId(modelId)) {
    return true;
  }
  if (!isValidModelId(modelId)) {
    return false;
  }
  const model = MODELS[modelId];
  if (model.hidden) {
    return false;
  }
  if (!hasActiveProvider(model)) {
    return false;
  }
  return true;
}

/**
 * Check if official model is free
 */
export function isModelFree(modelId: string): boolean {
  if (!isValidModelId(modelId)) {
    return false;
  }
  return !MODELS[modelId].isPaid;
}

export function getOfficialModelContextLimits(modelId: ModelId): ModelContextLimits {
  const model = MODELS[modelId];
  return {
    contextLength: model.contextLength,
    maxOutputTokens: model.maxOutputTokens,
  };
}
