import { getSandboxConfigSnapshot, getSandboxProviderName } from './config';
import { UpstashBoxProvider } from './providers/upstash-box';
import { VercelPersistentSandboxProvider } from './providers/vercel-persistent-sandbox';
import type { SandboxProvider } from './types';

export * from './config';
export * from './paths';
export type {
  SandboxCodexAppServerConfig,
  SandboxCodexRuntimeState,
  SandboxCommandResult,
  SandboxConfigSnapshot,
  SandboxDurableProjectVersion,
  SandboxExecCommand,
  SandboxHistoricalPreviewWorkspace,
  SandboxPreviewUrl,
  SandboxProvider,
  SandboxProviderFileEntry,
  SandboxProviderName,
  SandboxReadiness,
  SandboxRuntimeWorkspace,
  SandboxWorkingCopyBinding,
  SandboxWorkspace,
  SandboxWorkspaceFile,
} from './types';

let cachedProvider: SandboxProvider | null = null;

export function getSandboxProvider(): SandboxProvider {
  if (!cachedProvider) {
    const providerName = getSandboxProviderName();

    if (providerName === 'upstash-box') {
      cachedProvider = new UpstashBoxProvider();
    } else if (providerName === 'vercel-sandbox') {
      cachedProvider = new VercelPersistentSandboxProvider();
    } else {
      throw new Error(`Unknown sandbox provider: ${providerName satisfies never}`);
    }
  }

  return cachedProvider;
}

export function getSandboxProviderForSandboxName(sandboxName: string | null | undefined): SandboxProvider {
  if (getSandboxProviderName() !== 'vercel-sandbox' || !sandboxName) {
    return getSandboxProvider();
  }

  return new VercelPersistentSandboxProvider(sandboxName);
}

export function resetSandboxProviderForTests(): void {
  cachedProvider = null;
}

export function getSandboxConfig() {
  return getSandboxConfigSnapshot();
}

export function getSandboxReadiness() {
  return getSandboxProvider().getReadiness();
}
