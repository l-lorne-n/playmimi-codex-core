import type { RembgProvider } from '../types';
import { ReplicateProvider } from './replicate';

const providers: Record<string, () => RembgProvider> = {
  replicate: () => new ReplicateProvider(),
};

export function getProvider(name: string = 'replicate'): RembgProvider {
  const providerFactory = providers[name];
  if (!providerFactory) {
    throw new Error(
      `Unknown rembg provider: ${name}. Available providers: ${Object.keys(providers).join(', ')}`
    );
  }
  return providerFactory();
}

export { ReplicateProvider };
