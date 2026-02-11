/**
 * Model Configuration
 * 定义可用的 AI 模型及其配置
 */

export type ProviderEntry = {
  provider: string;                              // instance name: 'google', 'gateway', 'v36', ...
  sdk: 'google' | 'anthropic' | 'gateway';      // which AI SDK adapter to use
  modelId: string;
  weight: number; // 0 = disabled
};

export const MODELS = {
  'gemini-3-flash': {
    id: 'gemini-3-flash',
    displayName: 'Mimo Tiny',
    providers: [
      { provider: 'google', sdk: 'google', modelId: 'gemini-3-flash-preview', weight: 1 },
      { provider: 'gateway', sdk: 'gateway', modelId: 'google/gemini-3-flash', weight: 0 },
    ] as const satisfies readonly ProviderEntry[],
    isPaid: false,
    labelType: 'limited-free' as const, // 限时免费
    inputCostUsdPerMtok: 0,
    outputCostUsdPerMtok: 0,
    hidden: true, // 免费模型暂时禁用
  },
  'gemini-3-flash-paid': {
    id: 'gemini-3-flash-paid',
    displayName: 'Mimo Tiny+',
    providers: [
      { provider: 'google', sdk: 'google', modelId: 'gemini-3-flash-preview', weight: 1 },
      { provider: 'gateway', sdk: 'gateway', modelId: 'google/gemini-3-flash', weight: 0 },
    ] as const satisfies readonly ProviderEntry[],
    isPaid: true,
    labelType: 'paid' as const, // 付费
    inputCostUsdPerMtok: 1.00,
    outputCostUsdPerMtok: 4.00,
    hidden: false,
  },
  'gemini-3-pro': {
    id: 'gemini-3-pro',
    displayName: 'Mimo Neo',
    providers: [
      { provider: 'google', sdk: 'google', modelId: 'gemini-3-pro-preview', weight: 1 },
      { provider: 'gateway', sdk: 'gateway', modelId: 'google/gemini-3-pro-preview', weight: 0 },
    ] as const satisfies readonly ProviderEntry[],
    isPaid: true,
    labelType: 'paid' as const, // 付费
    inputCostUsdPerMtok: 3.00,
    outputCostUsdPerMtok: 15.00,
    hidden: true, // 暂时隐藏
  },
  'claude-opus-4.5': {
    id: 'claude-opus-4.5',
    displayName: 'Mimo Strong',
    providers: [
      { provider: 'gateway', sdk: 'gateway', modelId: 'anthropic/claude-opus-4.5', weight: 0 },
      { provider: 'v36', sdk: 'anthropic', modelId: 'cc-opus-4-5-20251101', weight: 1 },
    ] as const satisfies readonly ProviderEntry[],
    isPaid: true,
    labelType: 'paid' as const, // 付费
    inputCostUsdPerMtok: 6.00,
    outputCostUsdPerMtok: 30.00,
    hidden: false,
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
export type CustomProviderType = 'anthropic' | 'google' | 'openai' | 'openrouter' | 'minimax' | 'openai-compatible' | 'ollama';

export interface CustomModelConfig {
  id: CustomModelId;
  displayName: string;
  providerType: CustomProviderType;
  providerModelId: string;
  isPaid: false;
  isCustom: true;
  // Local provider specific (openai-compatible / ollama)
  baseUrl?: string;
  contextLength?: number;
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

export function buildCustomModelConfig(customModelId: CustomModelId): CustomModelConfig {
  const { provider, modelId } = parseCustomModelId(customModelId);
  return {
    id: customModelId,
    displayName: modelId,
    providerType: provider,
    providerModelId: provider === 'openrouter' ? modelId : modelId,
    isPaid: false,
    isCustom: true,
  };
}

/**
 * Check if a model has at least one active provider (weight > 0)
 */
function hasActiveProvider(model: ModelConfig): boolean {
  return model.providers.some(p => p.weight > 0);
}

/**
 * 获取模型配置
 */
export function getModelConfig(modelId: string | undefined | null): ModelConfig {
  if (modelId && modelId in MODELS) {
    return MODELS[modelId as ModelId];
  }
  return MODELS[DEFAULT_MODEL];
}

/**
 * 验证模型 ID 是否有效
 */
export function isValidModelId(modelId: string): modelId is ModelId {
  return modelId in MODELS;
}

/**
 * 获取可用的模型列表
 */
export function getAvailableModels(): ModelConfig[] {
  return Object.values(MODELS).filter(model => {
    // 隐藏的模型不显示
    if (model.hidden) {
      return false;
    }
    // 没有活跃 provider 的模型不可用
    if (!hasActiveProvider(model)) {
      return false;
    }
    return true;
  });
}

/**
 * 验证模型 ID 在当前模式下是否可用
 * 隐藏（禁用）的模型也视为不可用
 */
export function isModelAvailable(modelId: string): boolean {
  // Custom models (custom:provider/model-id) are always available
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
 * 检查模型是否是免费模型
 */
export function isModelFree(modelId: string): boolean {
  if (!isValidModelId(modelId)) {
    return false;
  }
  return !MODELS[modelId].isPaid;
}
