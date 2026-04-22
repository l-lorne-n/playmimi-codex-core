import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { getPreviewSmokeEnv, getPreviewSmokeMissingEnv, hasPreviewSmokeEnv } from './env';

type ProjectResponse = {
  project: {
    id: string;
    currentVersion: number;
    title: string;
  };
  messages: Array<{
    id: string;
    versionCreated?: number;
  }>;
};

type FilesResponse = {
  version: number;
  files: Record<string, string>;
};

type PreviewResponse = {
  ok: true;
  preview: {
    target: 'live' | 'history';
    readonly: boolean;
    requestedVersion: number | null;
    durableProjectVersion: number;
    url: string;
  };
};

type PreviewRuntimeFailureResponse = {
  ok: true;
  preview: {
    target: 'live' | 'history';
    readonly: boolean;
    requestedVersion: number | null;
    durableProjectVersion: number;
    url: string;
    healthUrl: string;
    runtime: {
      status: 'failed';
      error: string | null;
      strategy: 'package-dev' | 'next-dev' | 'vite-dev' | 'static-http-server';
      installStatus: 'skipped' | 'ran';
      installReason: string;
      command: string[];
      logPath: string;
    };
  };
};

type ApplyResponse = {
  ok: true;
  apply: {
    outcome: string;
    targetProjectVersion: number | null;
    durableProjectVersionBefore: number;
    durableProjectVersionAfter: number;
  };
};

type ChatEngineAcceptedResponse = {
  ok: true;
  type: 'chat_engine_accepted';
  engine: 'codex';
  session: {
    id: string;
  };
};

type RestoreResponse = {
  success: true;
  newVersion: number;
  restoredFrom: number;
};

const env = getPreviewSmokeEnv();
const missingEnv = getPreviewSmokeMissingEnv(env);

async function fetchJson<T>(request: APIRequestContext, path: string, init?: Parameters<APIRequestContext['fetch']>[1]): Promise<T> {
  const response = await request.fetch(path, init);
  expect(response.ok(), `${init?.method ?? 'GET'} ${path} failed with ${response.status()}`).toBeTruthy();
  return await response.json() as T;
}

async function fetchProject(request: APIRequestContext, projectId: string) {
  return fetchJson<ProjectResponse>(request, `/api/projects/${projectId}`);
}

async function fetchFiles(request: APIRequestContext, projectId: string, version: number) {
  return fetchJson<FilesResponse>(request, `/api/projects/${projectId}/files?version=${version}`);
}

async function materializeSnapshot(request: APIRequestContext, files: Record<string, string>) {
  const snapshotEntries = await Promise.all(
    Object.entries(files)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(async ([filePath, url]) => {
        const response = await request.get(url);
        expect(response.ok(), `GET ${url} failed for ${filePath}`).toBeTruthy();
        const buffer = Buffer.from(await response.body());
        return [filePath, buffer.toString('base64')] as const;
      }),
  );

  return Object.fromEntries(snapshotEntries);
}

async function waitForProjectVersion(request: APIRequestContext, projectId: string, expectedVersion: number) {
  await expect.poll(async () => {
    const project = await fetchProject(request, projectId);
    return project.project.currentVersion;
  }, {
    timeout: 20_000,
    message: `expected project ${projectId} to reach durable version ${expectedVersion}`,
  }).toBe(expectedVersion);
}

async function openCodexProject(page: Page, projectId: string) {
  await page.goto(`/project/${projectId}?engine=codex`);
  await expect(page).toHaveURL(new RegExp(`/project/${projectId}`));
  await expect(page.getByTestId('game-preview')).toBeVisible();
  await expect(page.locator('iframe[title="Preview"]')).toHaveAttribute('src', /^https?:\/\//);
}

test.describe.serial('Box preview/version smoke', () => {
  test.skip(!hasPreviewSmokeEnv(env), `Missing preview smoke env: ${missingEnv.join(', ')}`);

  test('startup failure shows stable preview error UI with retry', async ({ page, request }) => {
    const projectBefore = await fetchProject(request, env.projectId!);
    const previewPath = `/api/chat/codex/sessions/${env.codexSessionId!}/preview`;

    await page.route(`**${previewPath}`, async (route) => {
      const payload: PreviewRuntimeFailureResponse = {
        ok: true,
        preview: {
          target: 'live',
          readonly: false,
          requestedVersion: null,
          durableProjectVersion: projectBefore.project.currentVersion,
          url: 'http://127.0.0.1:4010',
          healthUrl: 'http://127.0.0.1:4010/health',
          runtime: {
            status: 'failed',
            error: "Error: ENOENT: no such file or directory, open '.playmimi-preview/index.html'\n    at startPreview (preview-runtime.ts:123:45)",
            strategy: 'next-dev',
            installStatus: 'skipped',
            installReason: 'dependencies already installed',
            command: ['npm', 'run', 'dev'],
            logPath: '/tmp/playmimi-preview.log',
          },
        },
      };

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(payload),
      });
    });

    await page.goto(`/project/${env.projectId!}?engine=codex`);
    await expect(page.getByTestId('game-preview')).toBeVisible();
    await expect(page.getByTestId('preview-mode-badge')).toContainText(/live/i);
    await expect(page.getByTestId('preview-error-card')).toBeVisible();
    await expect(page.getByTestId('preview-error-title')).toHaveText(/\S+/);
    await expect(page.getByTestId('preview-error-code')).toContainText('preview_supervisor_start_failed');
    await expect(page.getByTestId('preview-error-retry-button')).toBeVisible();
    await expect(page.getByTestId('preview-error-description')).toHaveText(/\S+/);
    await expect(page.getByTestId('preview-error-description')).not.toContainText('ENOENT');
    await expect(page.getByTestId('preview-error-description')).not.toContainText('preview-runtime.ts');
  });

  test('live preview resolves and apply creates a durable version', async ({ page, request }, testInfo) => {
    const projectBefore = await fetchProject(request, env.projectId!);

    const livePreview = await fetchJson<PreviewResponse>(
      request,
      `/api/chat/codex/sessions/${env.codexSessionId!}/preview`,
    );

    expect(livePreview.preview.target).toBe('live');
    expect(livePreview.preview.readonly).toBe(false);
    expect(livePreview.preview.requestedVersion).toBeNull();
    expect(livePreview.preview.durableProjectVersion).toBe(projectBefore.project.currentVersion);

    await openCodexProject(page, env.projectId!);
    await expect(page.getByTestId('preview-mode-badge')).toContainText(/live/i);
    await page.screenshot({ path: testInfo.outputPath('live-preview.png'), fullPage: true });

    const apply = await fetchJson<ApplyResponse>(
      request,
      `/api/chat/codex/sessions/${env.codexSessionId!}/turns/${env.codexTurnId!}/apply`,
      { method: 'POST' },
    );

    expect(apply.apply.outcome).toBe('applied');
    expect(apply.apply.durableProjectVersionBefore).toBe(projectBefore.project.currentVersion);
    expect(apply.apply.targetProjectVersion).toBe(projectBefore.project.currentVersion + 1);
    expect(apply.apply.durableProjectVersionAfter).toBe(projectBefore.project.currentVersion + 1);

    await waitForProjectVersion(request, env.projectId!, projectBefore.project.currentVersion + 1);

    // Regression: after Apply, subsequent Codex turns must reuse the same session/rollout.
    // We pin `codexSessionId` explicitly to avoid any server-side guessing when multiple sessions exist.
    const chatAfterApply = await fetchJson<ChatEngineAcceptedResponse>(
      request,
      `/api/chat?projectId=${encodeURIComponent(env.projectId!)}&engine=codex`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          engine: 'codex',
          codexSessionId: env.codexSessionId!,
          messages: [
            {
              id: 'e2e-msg-1',
              role: 'user',
              parts: [{ type: 'text', text: 'Ping. Keep using the current Codex session context; do not reset rollout.' }],
            },
          ],
        },
      },
    );

    expect(chatAfterApply.session.id).toBe(env.codexSessionId);

    const projectAfterApply = await fetchProject(request, env.projectId!);
    const sessionAfterApply = await fetchJson<{ session: { baseVersion: number } }>(
      request,
      `/api/chat/codex/sessions/${env.codexSessionId!}`,
    );

    expect(sessionAfterApply.session.baseVersion).toBe(projectAfterApply.project.currentVersion);

    const appliedFiles = await fetchFiles(request, env.projectId!, projectBefore.project.currentVersion + 1);
    expect(Object.keys(appliedFiles.files).length).toBeGreaterThan(0);
  });

  test('historical preview is readonly and restore copies that snapshot forward', async ({ page, request }, testInfo) => {
    const projectBeforeRestore = await fetchProject(request, env.projectId!);
    expect(env.historyVersion!).toBeLessThan(projectBeforeRestore.project.currentVersion);

    const historicalFiles = await fetchFiles(request, env.projectId!, env.historyVersion!);
    const historicalSnapshot = await materializeSnapshot(request, historicalFiles.files);

    const historicalPreview = await fetchJson<PreviewResponse>(
      request,
      `/api/chat/codex/sessions/${env.codexSessionId!}/preview?version=${env.historyVersion!}`,
    );

    expect(historicalPreview.preview.target).toBe('history');
    expect(historicalPreview.preview.readonly).toBe(true);
    expect(historicalPreview.preview.requestedVersion).toBe(env.historyVersion!);

    await openCodexProject(page, env.projectId!);
    await page.getByTestId('project-tab-versions').click();
    await expect(page.getByTestId('versions-panel')).toBeVisible();
    await page.getByTestId(`version-entry-${env.historyVersion!}`).click();
    await expect(page.getByTestId('preview-mode-badge')).toContainText(/read/i);
    await expect(page.getByTestId('return-to-live-button')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('historical-preview.png'), fullPage: true });

    const restoreResponsePromise = page.waitForResponse((response) => {
      return response.url().includes(`/api/projects/${env.projectId!}/restore`) && response.request().method() === 'POST';
    });

    await page.getByTestId(`restore-version-${env.historyVersion!}`).click();
    const restoreResponse = await restoreResponsePromise;
    expect(restoreResponse.ok()).toBeTruthy();
    const restore = await restoreResponse.json() as RestoreResponse;

    expect(restore.success).toBe(true);
    expect(restore.restoredFrom).toBe(env.historyVersion!);
    expect(restore.newVersion).toBe(projectBeforeRestore.project.currentVersion + 1);

    await waitForProjectVersion(request, env.projectId!, restore.newVersion);

    const restoredFiles = await fetchFiles(request, env.projectId!, restore.newVersion);
    const restoredSnapshot = await materializeSnapshot(request, restoredFiles.files);
    expect(restoredSnapshot).toEqual(historicalSnapshot);

    await page.getByTestId('return-to-live-button').click();
    await expect(page.getByTestId('preview-mode-badge')).toContainText(/live/i);
  });
});
