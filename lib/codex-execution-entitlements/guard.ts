import { getAgentRunnerName } from '@/lib/sandbox';

export function isCodexExecutionEntitlementRequired(): boolean {
  return getAgentRunnerName() !== 'opencode-cli';
}
