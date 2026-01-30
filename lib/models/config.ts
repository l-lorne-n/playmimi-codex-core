/**
 * Model Configuration
 * 定义可用的 AI 模型及其配置
 */

export const MODELS = {
  'gemini-3-flash': {
    id: 'gemini-3-flash',
    displayName: 'Mimo Tiny',
    provider: 'google',
    gatewayId: 'google/gemini-3-flash',
    googleSdkId: 'gemini-3-flash-preview',
    isPaid: false,
    labelType: 'limited-free' as const, // 限时免费
    inputCostUsdPerMtok: 0,
    outputCostUsdPerMtok: 0,
    gatewayOnly: false,
    hidden: true, // 免费模型暂时禁用
  },
  'gemini-3-flash-paid': {
    id: 'gemini-3-flash-paid',
    displayName: 'Mimo Tiny+',
    provider: 'google',
    gatewayId: 'google/gemini-3-flash',
    googleSdkId: 'gemini-3-flash-preview',
    isPaid: true,
    labelType: 'paid' as const, // 付费
    inputCostUsdPerMtok: 1.00,
    outputCostUsdPerMtok: 4.00,
    gatewayOnly: false,
    hidden: false,
  },
  'gemini-3-pro': {
    id: 'gemini-3-pro',
    displayName: 'Mimo Neo',
    provider: 'google',
    gatewayId: 'google/gemini-3-pro-preview',
    googleSdkId: 'gemini-3-pro-preview',
    isPaid: true,
    labelType: 'paid' as const, // 付费
    inputCostUsdPerMtok: 3.00,
    outputCostUsdPerMtok: 15.00,
    gatewayOnly: false,
    hidden: true, // 暂时隐藏
  },
  'claude-opus-4.5': {
    id: 'claude-opus-4.5',
    displayName: 'Mimo Strong',
    provider: 'anthropic',
    gatewayId: 'anthropic/claude-opus-4.5',
    googleSdkId: '', // Not available via Google SDK
    isPaid: true,
    labelType: 'paid' as const, // 付费
    inputCostUsdPerMtok: 6.00,
    outputCostUsdPerMtok: 30.00,
    gatewayOnly: true, // 仅在 GATEWAY 模式下可用
    hidden: false,
  },
} as const;

export type ModelId = keyof typeof MODELS;
export type ModelConfig = typeof MODELS[ModelId];

export const DEFAULT_MODEL: ModelId = 'gemini-3-flash-paid';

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
 * 检查是否在 GATEWAY 模式下运行
 * 注意：此函数只能在服务端调用
 */
export function isGatewayMode(): boolean {
  return process.env.DEFAULT_AI_PROVIDER === 'GATEWAY' || !process.env.DEFAULT_AI_PROVIDER;
}

/**
 * 获取可用的模型列表
 * @param gatewayMode - 是否在 GATEWAY 模式下（用于客户端，需要从服务端传入）
 */
export function getAvailableModels(gatewayMode: boolean): ModelConfig[] {
  return Object.values(MODELS).filter(model => {
    // 隐藏的模型不显示
    if (model.hidden) {
      return false;
    }
    // 如果模型需要 gateway 模式，但当前不是 gateway 模式，则过滤掉
    if (model.gatewayOnly && !gatewayMode) {
      return false;
    }
    return true;
  });
}

/**
 * 验证模型 ID 在当前模式下是否可用
 * 隐藏（禁用）的模型也视为不可用
 */
export function isModelAvailable(modelId: string, gatewayMode: boolean): boolean {
  if (!isValidModelId(modelId)) {
    return false;
  }
  const model = MODELS[modelId];
  if (model.hidden) {
    return false;
  }
  if (model.gatewayOnly && !gatewayMode) {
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
