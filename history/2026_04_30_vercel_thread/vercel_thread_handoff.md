# Vercel OpenCode Thread / Preview Handoff

Date: 2026-04-30

## Context

This document continues the 2026-04-29 handoff in:

```text
history/2026_04_29_vercel_opencode/vercel_opencode_lifecycle_handoff.md
```

The previous handoff established the Vercel Sandbox + OpenCode path:

- `SANDBOX_PROVIDER=vercel-sandbox`
- `PLAYMIMI_AGENT_RUNNER=opencode-cli`
- OpenCode runs inside persistent per-session Vercel Sandbox instances.
- The user-facing product still uses the existing `engine=codex` UI/API surface.
- Preview runs from the sandbox live workspace.
- Apply promotes sandbox workspace source files to durable project storage.
- Vite preview host allowlisting is handled by generating `.playmimi-preview/vite.preview.config.mjs`.

This round focused on three problems found during real UI testing:

1. Whether OpenCode conversation/thread context is actually preserved across turns.
2. Why live preview intermittently shows a Vercel Sandbox `502 SANDBOX_NOT_LISTENING` page.
3. How to make the local sandbox inspector useful for reading OpenCode sqlite DB contents.

Later in the round, one apply failure was also investigated:

```text
Durable project file missing during workspace materialization:
0f5da0e7-2b74-47b3-87c2-b4caf0a3e21d@1:game/MainScene.ts
```

## Product And Architecture Boundary

The same boundaries from 2026-04-29 still apply:

- Keep the existing Next.js product surface.
- Keep using the current `/api/chat/codex/...` API shape for now.
- Do not add an OpenCode-native web UI into the product.
- Do not expose `.mimo-agent`, OpenCode logs, sqlite DBs, preview internals, keys, or runtime files through normal user-facing project file views.
- Operational inspection belongs in the local inspector or one-off diagnostic scripts.
- This closed cloud product remains PostgreSQL/Neon/Drizzle/Clerk based; do not add SQLite or Better Auth to the product app.

Important naming note:

- `ai_sessions.codex_session_id` is still a legacy field name.
- In the OpenCode runner path, it now stores an OpenCode session id such as `ses_2265a3209ffehpXmbnPsT0v1bS`.
- The application-level session id is still the UUID from `ai_sessions.id`, for example `38bba319-5c29-4985-b367-e051f28fda20`.

## Paths And Runtime Locations

Main repo:

```text
L:\intern_26\playmimi_main\playmimi-main-vercel\playmimi-codex-core
```

Previous handoff:

```text
history/2026_04_29_vercel_opencode/vercel_opencode_lifecycle_handoff.md
```

This handoff:

```text
history/2026_04_30_vercel_thread/vercel_thread_handoff.md
```

Vercel Sandbox workspace shape:

```text
/vercel/sandbox/playmimi/projects/{projectId}/sessions/{sessionId}/live-workspace
```

OpenCode runtime state:

```text
/vercel/sandbox/.mimo-agent/opencode
```

OpenCode sqlite DB:

```text
/vercel/sandbox/.mimo-agent/opencode/data/opencode/opencode.db
```

OpenCode turn records:

```text
{workspaceRoot}/.playmimi-turn-records/{turnId}
```

Preview runtime files:

```text
{workspaceRoot}/.playmimi-preview/config.json
{workspaceRoot}/.playmimi-preview/supervisor.mjs
{workspaceRoot}/.playmimi-preview/supervisor.out
{workspaceRoot}/.playmimi-preview/server.out
{workspaceRoot}/.playmimi-preview/vite.preview.config.mjs
```

Per-session sandbox names use the existing pattern:

```text
playmimi-session-{ownerHash}-{projectHash}-{sessionHash}
```

Example from this round:

```text
playmimi-session-b597fe98-c4da6ee1-1df4301446c0
```

## Thread Context Investigation

### User Concern

The UI was able to:

- Build.
- Preview.
- Apply.
- Preview older applied versions.
- Restore old versions.
- Build again after restore.

But the final build after restore looked as if it did not share earlier OpenCode context. The existing inspector could not read the OpenCode sqlite DB, so it was hard to confirm whether the OpenCode thread stayed consistent.

### Evidence

Investigated project:

```text
projectId: 4129fa9b-6a24-45ff-b9b5-6c224b164d82
aiSessionId: 01bd1661-87b2-400f-8f2b-31b22dd9629a
```

Database showed one PlayMimi `ai_session`:

```text
01bd1661-87b2-400f-8f2b-31b22dd9629a
```

The app-level session stayed consistent across all turns. The turns included:

- Generate snake game, applied v2.
- Change snake head to white, applied v3.
- Change background to yellow, applied v4.
- Restore/rebase to v3.
- Change background to pink, applied v5.

But OpenCode sqlite inspection showed four OpenCode sessions, one per turn:

```text
ses_2272af340ffeQBa3xMPPwpIvD8
ses_2271cb415ffelpCkVTwtjK2yz9
ses_227169f68ffeoKsw1NLVt07SC5
ses_22706df1bffen8TBzNKHfT01xw
```

Conclusion:

- PlayMimi session context was durable.
- OpenCode conversation context was not being resumed.
- `opencode run` was starting a new OpenCode session every turn.
- The restore/build result looked disconnected because the OpenCode thread really was disconnected.

### Resolution

Implemented OpenCode session persistence.

Files changed:

```text
lib/ai-sessions/runners/types.ts
lib/ai-sessions/runners/opencode-cli.ts
lib/ai-sessions/service.ts
```

Key behavior:

- `AgentTurnRunInput` now accepts `resumeSessionId?: string | null`.
- `AgentTurnRunResult` now returns `opencodeSessionId?: string | null`.
- `opencode-cli.ts` extracts `ses_*` ids from OpenCode JSON events and raw output.
- Subsequent turns pass `--session {ses_*}` to `opencode run`.
- `service.ts` persists the extracted OpenCode session id into `ai_sessions.codex_session_id`.
- Accepted/completed/failed turn payloads include:

  ```text
  opencode.sessionId
  opencode.resumedFromSessionId
  ```

- Appended events include:

  ```text
  opencodeSessionId
  resumedFromSessionId
  ```

Also added a conservative old-session adoption path:

- If `ai_sessions.codex_session_id` is empty, query sandbox OpenCode sqlite DB.
- Find the latest OpenCode `session.id` for the current `workspaceRoot`.
- Persist it into `codex_session_id`.
- Emit:

  ```text
  opencode.session.adopted
  ```

### Context Header Added To Prompts

OpenCode turn prompts now prepend:

```text
<playmimi-context>
aiSessionId: ...
durableBaseVersion: ...
workspaceVersion: ...
workspaceRoot: ...
opencodeSessionId: ...
The files in workspaceRoot are the source of truth. If prior conversation context conflicts with the current files, inspect the current files and follow them.
</playmimi-context>
```

This is especially important after restore/rebase. It tells OpenCode that current workspace files are authoritative even if older conversation history describes a different durable version.

### Later Verification

Project:

```text
projectId: 0f5da0e7-2b74-47b3-87c2-b4caf0a3e21d
aiSessionId: 38bba319-5c29-4985-b367-e051f28fda20
```

DB showed both turns using the same OpenCode session:

```text
ses_2265a3209ffehpXmbnPsT0v1bS
```

Second turn payload showed:

```text
opencode.sessionId: ses_2265a3209ffehpXmbnPsT0v1bS
opencode.resumedFromSessionId: ses_2265a3209ffehpXmbnPsT0v1bS
```

This confirms the fix is working for new turns.

## Sandbox Inspector Improvements

### Problem

The local inspector could browse sandbox files, but could not query OpenCode's sqlite DB. That made it hard to verify OpenCode session/thread continuity.

After DB viewing was added, the user found that the inspector content area could not scroll down with the mouse wheel.

### Resolution

File changed:

```text
scripts/sandbox-inspector-server.mjs
```

Added:

- `OpenCode DB` button.
- `/api/opencode-db` endpoint.
- Read-only sqlite query inside sandbox using `python3`.
- Default DB path:

  ```text
  /vercel/sandbox/.mimo-agent/opencode/data/opencode/opencode.db
  ```

Returned information:

- Tables with counts and columns.
- OpenCode sessions.
- Messages.
- Parts grouped by message.
- Optional `sessionId` filter.

The inspector UI can now click a session id to filter that thread.

Scroll fix:

- `main` now has `min-height: 0`.
- File list has `flex: 1`, `min-height: 0`, `overflow: auto`.
- Viewer has `min-height: 0`.
- Viewer body has `overflow: auto` and `overscroll-behavior: contain`.

This should allow mouse wheel scrolling through long OpenCode DB message lists.

## Preview White Screen / `SANDBOX_NOT_LISTENING`

### Symptom

The preview iframe sometimes showed:

```text
502: This sandbox is not listening on the requested port.
Code: SANDBOX_NOT_LISTENING
```

The issue happened less after earlier changes, but still appeared intermittently. Refreshing the page often recovered.

### Initial Hypotheses

Considered:

- Preview lifecycle cleanup accidentally shutting down live preview.
- Local `localhost:3000` being stopped when asking Codex for help.
- Vercel Sandbox resource size too small.
- Sandbox process timeout/stop behavior.

### Evidence

In multiple screenshots, the app's `/api/chat/codex/sessions/{sessionId}/preview` route returned `200`, but it took a long time:

```text
GET /api/chat/codex/sessions/.../preview 200 in 18s-101s
```

That means:

- Local Next server was running.
- The preview API route executed.
- The iframe then failed at the Vercel Sandbox public port layer.

Direct sandbox inspection for:

```text
sandbox: playmimi-session-b597fe98-c4da6ee1-1df4301446c0
projectId: 92d210ad-18c2-4d2d-8606-2c49f600760c
sessionId: 1400b6b7-b16d-47e8-bbc4-51d5cdec8a57
workspaceRoot: /vercel/sandbox/playmimi/projects/92d210ad-18c2-4d2d-8606-2c49f600760c/sessions/1400b6b7-b16d-47e8-bbc4-51d5cdec8a57/live-workspace
```

Showed:

```text
sandbox.status: stopped
supervisorPort: 5419
no listening ports
no node/vite/preview processes
```

The previous Vite logs were healthy:

```text
VITE v5.4.21 ready in ~270ms
Local: http://localhost:3000/
Network: http://100.64.x.x:3000/
```

No obvious OOM or app crash appeared in `server.out`.

### Conclusion

The observed white screen is not caused by local `localhost:3000` being stopped. The local 3000 is the PlayMimi UI/API. The iframe 502 comes from Vercel Sandbox public port routing.

The strongest current explanation is:

- The persistent sandbox session auto-stopped due to timeout/lifecycle behavior.
- When stopped, detached preview processes are gone.
- The public sandbox port then returns `SANDBOX_NOT_LISTENING`.
- A later `/preview` call can resume the sandbox and restart preview.

Resource size may still contribute under heavy activity, but the inspected failure state was `stopped`, not a running VM with a crashed Vite process.

### Temporary Keepalive Attempt And Revert

An attempted mitigation added live preview revalidation every 45 seconds in:

```text
components/GamePreview.tsx
```

It reduced occurrences, but was bad UX because it caused visible iframe reloads.

This was removed.

Current preview client behavior:

- Live preview no longer reuses stale cached preview URLs.
- History preview can still use cache.
- No periodic 45-second `/preview` re-request remains.

### Recommended Next Steps

Do not add another visible iframe keepalive.

Better options:

1. Increase sandbox timeout for local/product testing:

   ```text
   VERCEL_SANDBOX_TIMEOUT_MS=3600000
   ```

2. A/B test resource size:

   ```text
   VERCEL_SANDBOX_VCPUS=2
   ```

   Vercel Sandbox allocates memory proportional to vCPU. One vCPU is probably enough for Vite alone, but OpenCode + npm + Vite in one sandbox can benefit from testing 2 vCPU.

3. Add server-side resume/rewarm behavior that does not reload the iframe unless the current iframe is already failing.

4. Add explicit preview diagnostics:

   - Sandbox status.
   - Supervisor health.
   - Target public port.
   - Last preview start timestamp.
   - Last supervisor/server log tail.

5. Consider using Vercel Sandbox `onResume` or an equivalent app-level resume hook to rewarm preview state after a stopped persistent session is resumed.

## Apply Failure Investigation

### Symptom

Apply failed with:

```text
POST /api/chat/codex/sessions/38bba319-5c29-4985-b367-e051f28fda20/turns/205abc83-89e3-4548-8a10-7c2b6c547bd2/apply 500

Error: Durable project file missing during workspace materialization:
0f5da0e7-2b74-47b3-87c2-b4caf0a3e21d@1:game/MainScene.ts
```

User asked whether this came from sending two build requests and then apply.

### Evidence

DB showed:

```text
projectId: 0f5da0e7-2b74-47b3-87c2-b4caf0a3e21d
aiSessionId: 38bba319-5c29-4985-b367-e051f28fda20
turnId attempted for apply: 205abc83-89e3-4548-8a10-7c2b6c547bd2
```

Session state:

```text
status: ready
baseVersion: 1
activeWorkspaceVersion: 1
latestWorkspaceVersion: 1
codexSessionId: ses_2265a3209ffehpXmbnPsT0v1bS
```

Turns:

- `0ce61294-a444-4f66-b4f3-ad3daab0210a`: initial snake game, completed.
- `205abc83-89e3-4548-8a10-7c2b6c547bd2`: speed change, completed, latest completed turn.

There were no non-terminal turns and no checkpoint records.

Therefore:

- It was not a stale-turn apply.
- It was not blocked by an in-progress turn.
- It was not a duplicate apply conflict.

The failure occurred after apply freshness checks, inside:

```text
summarizeWorkspaceApplyBoundary()
readDurableSourceFiles()
storage.readFile(projectId, durableProjectVersion, path)
```

Direct Vercel Blob check later showed the supposedly missing object exists:

```text
projects/0f5da0e7-2b74-47b3-87c2-b4caf0a3e21d/v1/game/MainScene.ts
head: 200
fetch: 200
size: 2308
content-type: text/typescript; charset=utf-8
```

### Conclusion

This apply failure is most likely a transient Vercel Blob `head` or public `fetch` failure being silently converted into `null`.

Current `VercelBlobProvider.get()` does this:

```ts
try {
  const blobInfo = await blobHead(path);
  if (!blobInfo) return null;
  const response = await fetch(blobInfo.url);
  if (!response.ok) return null;
  return await response.text();
} catch {
  return null;
}
```

That means a temporary network/storage failure and a genuinely missing durable file both look like `null` to apply code.

### Recommended Fix

Add retry and error distinction around durable file reads.

Good target areas:

```text
lib/storage/providers/vercel-blob.ts
lib/ai-sessions/workspace.ts
```

Suggested behavior:

- `blobHead` 404/not found => return `null`.
- Network error, timeout, 5xx, failed fetch => retry 2-3 times.
- If still failing, throw a storage read error instead of returning `null`.
- `readDurableSourceFiles()` should only throw "file missing" when the provider confirms a real miss.

This will prevent transient Blob/network failures from being reported as corrupted durable project versions.

## Code Changes Completed In This Conversation

### Thread Persistence

```text
lib/ai-sessions/runners/types.ts
lib/ai-sessions/runners/opencode-cli.ts
lib/ai-sessions/service.ts
```

Completed:

- Persist OpenCode `ses_*`.
- Resume OpenCode with `--session`.
- Extract session ids from events and output.
- Add prompt context block.
- Recover/adopt existing OpenCode session from sqlite DB when possible.
- Store session/resume ids in turn payloads and events.

### Preview UX

```text
components/GamePreview.tsx
```

Completed:

- Live preview no longer uses stale cached preview URL.
- Removed the 45-second live preview revalidation loop because it visibly reloads the iframe.

### Inspector

```text
scripts/sandbox-inspector-server.mjs
```

Completed:

- Added OpenCode DB read-only inspection endpoint.
- Added UI button and session filtering.
- Added scroll layout fix for long DB content.

## Verification Run

Static checks used during this round:

```text
.\node_modules\.bin\tsc.cmd --noEmit
.\node_modules\.bin\eslint.cmd lib\ai-sessions\runners\types.ts lib\ai-sessions\runners\opencode-cli.ts lib\ai-sessions\service.ts components\GamePreview.tsx
.\node_modules\.bin\eslint.cmd components\GamePreview.tsx scripts\sandbox-inspector-server.mjs
node --check scripts\sandbox-inspector-server.mjs
node --test tests\preview\preview-route.contract.ts
git diff --check
```

Manual investigations:

- Queried Neon DB for project/session/turn/checkpoint/event state.
- Queried Vercel Blob for durable project v1 files.
- Connected to Vercel Sandbox to inspect:
  - `sandbox.status`
  - listening ports
  - running node/vite processes
  - supervisor health
  - `.playmimi-preview/server.out`
  - `.playmimi-preview/supervisor.out`
- Used the inspector to read OpenCode sqlite DB sessions/messages/parts.

Local dev server caveat:

- Starting Next dev in this Codex PowerShell environment hit local shell/runtime issues:

  ```text
  Start-Process: PATH/Path duplicate environment key conflict
  Start-Job + Next fork: spawn EPERM
  ```

- This was treated as a local tool environment limitation, not a product code failure.

## Current State

What works now:

- Build through Vercel OpenCode can complete.
- Preview can start and render generated Vite/Pixi games.
- Apply can work in normal cases.
- Historical preview and restore paths had already been validated before this round.
- OpenCode thread persistence now works for new turns.
- Inspector can inspect OpenCode sqlite DB.

Known current risks:

- Preview can still show `SANDBOX_NOT_LISTENING` if the persistent sandbox session stops and iframe points at an exposed port with no running preview process.
- Apply can still falsely report durable file missing if Vercel Blob read has a transient failure.
- The UI still has many "Codex" route/field names while the runtime is OpenCode. This is accepted transitional debt.
- The restore + OpenCode thread behavior now has a stronger source-of-truth prompt, but should still be tested across more restore/build/apply sequences.

## Recommended Next Task List

1. Add durable storage read retry/error distinction.

   Primary reason: prevent transient Blob/network failures from becoming fake "durable file missing" apply 500s.

2. Increase local/product Vercel Sandbox timeout and test preview again.

   Suggested:

   ```text
   VERCEL_SANDBOX_TIMEOUT_MS=3600000
   ```

3. A/B test `VERCEL_SANDBOX_VCPUS=2`.

   Use the same project flow and compare:

   - Preview startup latency.
   - Frequency of `SANDBOX_NOT_LISTENING`.
   - OpenCode turn runtime stability.

4. Add preview failure diagnostics to `/preview` response or event log.

   Include:

   - sandbox name/status
   - preview port
   - supervisor port
   - supervisor health result
   - log tail

5. Add explicit UI retry for failed apply/preview.

   The backend should still be fixed, but a user-visible retry button would reduce confusion during transient infra failures.

6. Continue validating restore + same OpenCode `ses_*`.

   Use inspector DB to verify all subsequent turns append to the same OpenCode session unless a deliberate reset occurs.

