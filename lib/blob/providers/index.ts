import type { StorageProvider } from '../types';
import { VercelBlobProvider } from './vercel-blob';
import { S3Provider } from './s3';
import { LocalProvider } from './local';

const providers: Record<string, () => StorageProvider> = {
  blob: () => new VercelBlobProvider(),
  s3: () => new S3Provider(),
  local: () => new LocalProvider(),
};

let cachedProvider: StorageProvider | undefined;

export function getProvider(name?: string): StorageProvider {
  if (cachedProvider) return cachedProvider;

  const providerName = name || process.env.STORAGE_PROVIDER || 'blob';
  const factory = providers[providerName];

  if (!factory) {
    throw new Error(
      `Unknown storage provider: "${providerName}". Available: ${Object.keys(providers).join(', ')}`
    );
  }

  cachedProvider = factory();
  return cachedProvider;
}
