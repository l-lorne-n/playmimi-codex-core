import * as Sentry from '@sentry/nextjs';
import { NextResponse } from 'next/server';

import { OpenCodeCliRunner } from '@/lib/ai-sessions/runners/opencode-cli';
import {
  getOpenCodeRuntimeConfigFile,
  getOpenCodeRuntimeSkillsDir,
  getSandboxProviderForSandboxName,
  getSandboxProviderName,
  getSandboxWorkspaceRoot,
  getVercelSandboxNameForAiSession,
  type SandboxWorkspace,
} from '@/lib/sandbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const EXPECTED_SKILL_PHRASE = 'player experience, game loop clarity, and implementation-ready structure';

function isDevSmokeAllowed(): boolean {
  return process.env.NODE_ENV !== 'production' || process.env.PLAYMIMI_ENABLE_DEV_OPENCODE_SMOKE === '1';
}

function buildSmokeWorkspace(): SandboxWorkspace {
  const timestamp = new Date().toISOString().replace(/[^0-9A-Za-z]+/g, '-').replace(/^-+|-+$/g, '');

  return {
    projectId: 'opencode-skill-smoke',
    sessionId: `opencode-skill-smoke-${timestamp}`,
    workspaceVersion: 1,
  };
}

export async function POST() {
  if (!isDevSmokeAllowed()) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  if (getSandboxProviderName() !== 'vercel-sandbox') {
    return NextResponse.json({
      ok: false,
      error: 'SANDBOX_PROVIDER must be vercel-sandbox for the fresh Vercel Sandbox skill smoke.',
      sandboxProvider: getSandboxProviderName(),
    }, { status: 400 });
  }

  const workspace = buildSmokeWorkspace();
  const sandboxName = getVercelSandboxNameForAiSession({
    ownerId: 'dev-opencode-skill-smoke',
    projectId: workspace.projectId,
    sessionId: workspace.sessionId,
  });
  const provider = getSandboxProviderForSandboxName(sandboxName);
  const workspaceRoot = getSandboxWorkspaceRoot(workspace);
  const runner = new OpenCodeCliRunner();
  const skillsDir = getOpenCodeRuntimeSkillsDir();
  const configFile = getOpenCodeRuntimeConfigFile();

  try {
    await provider.materializeWorkspace({
      durableProject: {
        projectId: workspace.projectId,
        projectVersion: 'opencode-skill-smoke',
      },
      workspace,
    }, [
      {
        path: 'README.md',
        content: '# opencode skill smoke\n',
      },
    ]);

    const runtimeState = await runner.ensureRuntime(provider, workspace);
    if (!runtimeState.ready) {
      return NextResponse.json({
        ok: false,
        sandboxName,
        workspace,
        workspaceRoot,
        runtime: runtimeState,
      }, { status: 500 });
    }

    const skillSync = await provider.ensurePlaymimiSkills();
    const skillFiles = await provider.execCommand(workspace, {
      command: 'sh',
      args: ['-lc', `find '${skillsDir}' -maxdepth 2 -type f | sort && printf '\\n---config---\\n' && cat '${configFile}'`],
    });
    const run = await runner.runTurn({
      provider,
      workspace,
      workspaceRoot,
      turnId: `opencode-skill-smoke-turn-${Date.now()}`,
      requestText: [
        'Use the game-design skill.',
        `After loading that skill, reply with exactly this phrase and no extra text: ${EXPECTED_SKILL_PHRASE}`,
      ].join(' '),
      requestedModel: null,
      executionMode: 'plan',
      sandbox: 'read-only',
    });
    const agentText = run.agentText.trim();
    const phraseMatched = agentText.includes(EXPECTED_SKILL_PHRASE);
    const skillToolObserved = JSON.stringify(run.events).includes('"skill"')
      || run.output.includes('game-design');

    return NextResponse.json({
      ok: run.ok && phraseMatched,
      sandboxName,
      provider: provider.name,
      workspace,
      workspaceRoot,
      runtime: runtimeState,
      skillSync,
      skillsDir,
      configFile,
      skillFiles: skillFiles.output,
      run: {
        ok: run.ok,
        model: run.model,
        command: run.command,
        errorCode: run.errorCode,
        errorMessage: run.errorMessage,
        agentText,
        phraseMatched,
        skillToolObserved,
      },
    }, { status: run.ok && phraseMatched ? 200 : 500 });
  } catch (error) {
    Sentry.captureException(error);

    return NextResponse.json({
      ok: false,
      sandboxName,
      provider: provider.name,
      workspace,
      workspaceRoot,
      error: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}
