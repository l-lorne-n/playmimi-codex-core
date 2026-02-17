/**
 * Provider Configuration Types
 * Used for storing multi-key provider configs in the database
 */

export interface ProviderApiKey {
  id: string;          // unique key ID, e.g., "key_1"
  name: string;        // display name, e.g., "API_KEY1"
  encrypted: string;   // AES-256-GCM encrypted key
  iv: string;          // initialization vector
  isActive: boolean;   // which key is currently active for this provider
  baseUrl?: string;    // custom base URL for this key (e.g., proxy or region endpoint)
}

export interface LocalModelConfig {
  id: string;          // unique model ID
  name: string;        // display name
  baseUrl: string;     // e.g., "http://localhost:1234/v1"
  modelId: string;     // model ID to pass to SDK
  contextLength: number;
}

export interface CustomModelProfile {
  contextLength: number;
  maxOutputTokens?: number;
  source: 'official' | 'openrouter' | 'ollama' | 'manual';
  updatedAt: string;
}

export interface CustomModelProfile {
  contextLength: number;
  maxOutputTokens?: number;
  source: 'official' | 'openrouter' | 'ollama' | 'manual';
  updatedAt: string;
}

export interface ProviderConfig {
  apiKeys: ProviderApiKey[];
  localModels?: LocalModelConfig[];  // only for 'local' provider
}

/** Stored as JSON in the `provider_configs` column on the users table */
export type ProviderConfigMap = Record<string, ProviderConfig>;
export type CustomModelProfileMap = Record<string, CustomModelProfile>;
export type CustomModelProfileMap = Record<string, CustomModelProfile>;
