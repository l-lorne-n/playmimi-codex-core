import type { RembgProvider } from '../types';
import { ReplicateProvider } from './replicate';

const providers: Record<string, () => RembgProvider> = {
  replicate: () => new ReplicateProvider(),
};

export function getProvider(name?: string): RembgProvider {
  const providerName = name || process.env.REMBG_PROVIDER || 'replicate';
  const providerFactory = providers[providerName];
  if (!providerFactory) {
    throw new Error(
      `Unknown rembg provider: ${providerName}. Available providers: ${Object.keys(providers).join(', ')}`
    );
  }
  return providerFactory();
}

export { ReplicateProvider };
