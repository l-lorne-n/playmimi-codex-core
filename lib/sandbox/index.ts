import { getSandboxConfigSnapshot, getSandboxProviderName } from './config';
import { UpstashBoxProvider } from './providers/upstash-box';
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
  UpstashBoxHandle,
} from './types';

let cachedProvider: SandboxProvider | null = null;

export function getSandboxProvider(): SandboxProvider {
  if (!cachedProvider) {
    const providerName = getSandboxProviderName();

    if (providerName !== 'upstash-box') {
      throw new Error(`Unknown sandbox provider: ${providerName}`);
    }

    cachedProvider = new UpstashBoxProvider();
  }

  return cachedProvider;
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
