/**
 * Model Configuration
 * 定义可用的 AI 模型及其配置
 */

export const MODELS = {
  'gemini-3-flash': {
    id: 'gemini-3-flash',
    displayName: 'Gemini 3 Flash',
    provider: 'google',
    gatewayId: 'google/gemini-3-flash',
    googleSdkId: 'gemini-3-flash-preview',
    isPaid: false,
    labelType: 'limited-free' as const, // 限时免费
    inputCostUsdPerMtok: 0,
    outputCostUsdPerMtok: 0,
  },
  'gemini-3-pro': {
    id: 'gemini-3-pro',
    displayName: 'Gemini 3 Pro',
    provider: 'google',
    gatewayId: 'google/gemini-3-pro-preview',
    googleSdkId: 'gemini-3-pro-preview',
    isPaid: true,
    labelType: 'paid' as const, // 付费
    inputCostUsdPerMtok: 2.00,
    outputCostUsdPerMtok: 12.00,
  },
} as const;

export type ModelId = keyof typeof MODELS;
export type ModelConfig = typeof MODELS[ModelId];

export const DEFAULT_MODEL: ModelId = 'gemini-3-flash';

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
