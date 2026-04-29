# Vercel OpenCode Lifecycle Handoff

Date: 2026-04-29

## Context

This document continues the 2026-04-28 handoff in:

```text
history/2026_04_28_vercel_connect_inspector/vercel_sandbox_migration_handoff.md
```

The 2026-04-28 work proved the low-level migration path:

- `@vercel/sandbox@beta` can create/resume persistent Vercel Sandboxes.
- A `vercel-sandbox` provider can satisfy the existing sandbox provider contract.
- Preview runtime smoke can start a simple app inside Vercel Sandbox.
- `opencode-ai@1.14.28` can run inside Vercel Sandbox.
- The domestic Moonshot/Kimi config must use `moonshotai-cn/kimi-k2.5`.
- The key is passed as env, not written into the sandbox filesystem.

The 2026-04-29 work moved from isolated smoke tests toward the real product UI flow: create a project from the current Next.js UI, select `Vercel OpenCode`, submit a build request, inspect the resulting sandbox, and validate whether plan/build, skill sync, preview, apply, and lifecycle behavior hold together.

## Product Boundary

The UI should remain close to the current boss-approved Next.js product surface.

Important constraints confirmed during this round:

- Do not add a separate OpenCode web UI into the product.
- Keep the existing mimo chat/preview/apply layout.
- Add only a minimal engine entry so the user can select `Vercel OpenCode`.
- Continue to use the existing `engine=codex` backend surface for now.
- Do not expose `.mimo-agent`, OpenCode logs, sqlite DBs, preview internals, keys, or runtime files in the normal user-facing file browser.
- Operations inspection stays separate through Vercel dashboard, local inspector, or one-off SDK scripts.

## Overall Plan

The total migration plan is now:

1. Keep current UI and database concepts stable.
2. Use `SANDBOX_PROVIDER=vercel-sandbox` to route session work to Vercel Sandbox.
3. Use `PLAYMIMI_AGENT_RUNNER=opencode-cli` to route Codex-engine turns through OpenCode CLI.
4. Inject PlayMimi skills into OpenCode's runtime config directory.
5. Run plan/build turns through the same existing session/turn/apply lifecycle.
6. Keep generated game code under `playmimi/projects/{projectId}/sessions/{sessionId}/live-workspace`.
7. Keep OpenCode runtime state under `/vercel/sandbox/.mimo-agent/opencode`.
8. Start preview from the live workspace and return the existing preview panel URL/status.
9. Apply only promotable project files back to durable project storage.
10. After behavior stabilizes, optionally rename internal "codex" concepts later.

The current implementation is intentionally transitional: UI and API still say `codex` in many routes/DB fields, while the actual runner can be OpenCode.

## What Is Implemented Now

### UI entry

The frontend can now show/select a `Vercel OpenCode` option while preserving the existing layout.

Relevant files:

- `app/api/user/model-config/route.ts`
- `components/ModelSelectorButton.tsx`
- `app/project/[id]/page.tsx`
- `app/api/chat/codex/sessions/[sessionId]/turns/[turnId]/events/route.ts`
- `messages/en.json`

Behavior:

- `PLAYMIMI_AGENT_RUNNER=opencode-cli` displays OpenCode-oriented labels.
- If the sandbox provider is `vercel-sandbox`, the label becomes `Vercel OpenCode`.
- The URL and backend route still use `engine=codex` for compatibility.

### OpenCode skill sync

OpenCode skill injection is implemented and was verified in a real sandbox.

Relevant files:

- `lib/agent/skill-sync.ts`
- `lib/sandbox/config.ts`
- `lib/sandbox/providers/upstash-box.ts`
- `lib/sandbox/providers/vercel-persistent-sandbox.ts`
- `app/api/dev/opencode-skill-smoke/route.ts`

Runtime paths observed in sandbox:

```text
/vercel/sandbox/.mimo-agent/opencode/config/opencode/opencode.json
/vercel/sandbox/.mimo-agent/opencode/config/opencode/skills/
```

Verified injected skills:

```text
architect
art-design
character-design
game-design
initialize-project
playkit-sdk
prompt-engineering
react-pixijs-template
```

Verified `opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "permission": {
    "skill": {
      "*": "allow"
    }
  }
}
```

OpenCode logs from the real UI run showed permission evaluation for these skills, so the runtime is seeing them.

### OpenCode runner

Relevant file:

- `lib/ai-sessions/runners/opencode-cli.ts`

Current behavior:

- Uses `npx -y opencode-ai@1.14.28 run --format json`.
- Uses `--model moonshotai-cn/kimi-k2.5`.
- Uses `--agent plan` or `--agent build`.
- Adds `--dangerously-skip-permissions` only for build mode.
- Sets `HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME`, `npm_config_cache`, `OPENCODE_CONFIG`, and `OPENCODE_CONFIG_DIR` into `.mimo-agent/opencode`.
- Passes `MOONSHOT_API_KEY` as env and aliases it to `MOONSHOTAI_API_KEY` and `MOONSHOTAI_CN_API_KEY`.

Known current limitation:

- `runTurn()` still waits synchronously on `provider.execCommand()`.
- If Vercel Sandbox command streaming breaks before the command finishes, the route can throw/500 even though OpenCode produced files and logs in the sandbox.

### Prewarm behavior

Relevant file:

- `app/api/chat/codex/sessions/prewarm/route.ts`

Problem found:

- The old UI prewarm path still tried to prepare Codex runtime.
- In Vercel OpenCode mode, this could fail with old Codex/Upstash assumptions such as `UPSTASH_BOX_API_KEY is not configured` or `CODEX_RUNTIME_RELEASE_TAG is not configured`.

Current mitigation:

- If `getAgentRunnerName() === 'opencode-cli'`, prewarm validates auth/project and returns:

```text
status: skipped
reason: opencode-runtime-warms-on-submit
```

This avoids accidentally starting the old Codex runtime path before an OpenCode turn.

### Preview lifecycle changes

Relevant files:

- `lib/ai-sessions/preview-runtime.ts`
- `lib/ai-sessions/preview-lifecycle.ts`
- `lib/sandbox/types.ts`
- `lib/sandbox/providers/vercel-persistent-sandbox.ts`
- `app/api/projects/[id]/codex/previews/cleanup/route.ts`

Current changes:

- `SandboxExecCommand` supports `detached?: boolean`.
- The Vercel provider passes `detached: true` to Vercel Sandbox `runCommand` when requested.
- Preview startup uses the provider detached command path for Vercel Sandbox instead of only relying on `nohup ... &`.
- Old Upstash-root preview leases are skipped/closed when Vercel cleanup sees them.
- Preview UI text says current sandbox workspace preview rather than Box workspace preview.

Remaining issue:

- The latest real UI run still showed `preview_supervisor_start_failed` or `preview_healthcheck_failed`.
- Sandbox inspection showed Vite had previously reached ready, but the supervisor/vite process was not alive when checked later.

### Lifecycle smoke route

Relevant file:

- `app/api/dev/opencode-lifecycle-smoke/route.ts`

Purpose:

- Create a temporary dev project.
- Submit an OpenCode plan turn.
- Submit an OpenCode build turn.
- Verify live workspace changed.
- Start preview.
- Verify preview lease.
- Apply build turn to durable storage.
- Optionally clean up preview.

This route is the right shape for automated lifecycle validation, but the real product run exposed lower-level stream/preview issues before a clean full lifecycle could be considered proven.

## Real UI Run Findings

Latest inspected project/session from the user-run UI:

```text
projectId: c3763426-0e64-498f-999d-6a92f4f4cdd2
aiSessionId: ccb1b666-dcb7-4d90-ad8a-c321ee9440bb
turnId: d9e80468-7cc1-4135-b902-c69f1af37282
sandbox: playmimi-session-b597fe98-b04d13d5-237c761b9b40
workspace:
/vercel/sandbox/playmimi/projects/c3763426-0e64-498f-999d-6a92f4f4cdd2/sessions/ccb1b666-dcb7-4d90-ad8a-c321ee9440bb/live-workspace
```

Observed in the sandbox:

- Sandbox status was `running`.
- OpenCode runtime data existed under `.mimo-agent/opencode`.
- OpenCode log file existed and was large, about 888 KB.
- OpenCode DB/WAL existed:
  - `opencode.db`
  - `opencode.db-shm`
  - `opencode.db-wal`
- Generated root project files existed:
  - `App.tsx`
  - `main.tsx`
  - `game/MainScene.ts`
  - `game/entities.ts`
  - `package.json`
  - `package-lock.json`
  - `vite.config.ts`
  - `styles.css`
  - `dist/index.html`
- An extra nested `snake-game/` Vite project also existed.
- Root `npm run build` succeeded inside the sandbox.

Preview files observed:

```text
.playmimi-preview/config.json
.playmimi-preview/server.out
.playmimi-preview/state.json
.playmimi-preview/supervisor.mjs
.playmimi-preview/supervisor.out
```

`server.out` showed Vite did start:

```text
VITE v5.4.21 ready
Local: http://localhost:3000/
Network: http://100.64.13.55:3000/
```

But a later process check showed no `supervisor`, `vite`, or `npm run dev` process. `http://127.0.0.1:6120/health` failed. So the preview app had been started at least once, but the supervisor was not alive by the time the app tried to report preview readiness.

## Problems Encountered And Resolutions

### 1. Moonshot/Kimi endpoint mismatch

Symptom:

- Host-side curl against `https://api.moonshot.cn/v1/models` worked.
- OpenCode initially returned auth/model errors.

Cause:

- `moonshot/kimi-k2.5` was not a valid OpenCode provider/model.
- `moonshotai/kimi-k2.5` used the international `api.moonshot.ai` endpoint and returned 401 for a domestic key.

Resolution:

- Use:

```env
OPENCODE_MODEL=moonshotai-cn/kimi-k2.5
MOONSHOT_API_KEY=<domestic Moonshot key>
```

Status:

- Resolved. Real UI logs showed `providerID=moonshotai-cn modelID=kimi-k2.5`.

### 2. Old Codex/Upstash path fired during OpenCode mode

Symptoms:

- `UPSTASH_BOX_API_KEY is not configured`
- `Codex runtime is not available on PATH and CODEX_RUNTIME_RELEASE_TAG is not configured`

Cause:

- UI prewarm and some cleanup/session paths still assumed Codex app-server and Upstash Box.

Resolution:

- Skip prewarm when `PLAYMIMI_AGENT_RUNNER=opencode-cli`.
- Route session-scoped work through the session's Vercel sandbox provider where applicable.
- Cleanup skips old provider-root leases.

Status:

- The obvious prewarm blocker is mitigated. Some naming and route surfaces are still Codex-compatible transitional code.

### 3. Skill injection uncertainty

Question:

- Does OpenCode actually see the PlayMimi skills, and does it use `opencode.json` differently from Codex?

Resolution:

- Added/verified OpenCode config and skill sync under:

```text
/vercel/sandbox/.mimo-agent/opencode/config/opencode
```

- Verified in the real sandbox that skill files exist and `opencode.json` allows `skill`.
- OpenCode logs showed skill permission evaluation for injected skills.

Status:

- Skill sync is working at the filesystem/config/log level.
- A dev smoke route exists to force a skill-read response, but full lifecycle remains blocked by stream/preview robustness.

### 4. Two very similar sandboxes appeared in Vercel dashboard

Symptom:

- User saw two `playmimi-session-...` sandboxes marked `Just now`.

Likely cause:

- One sandbox may be from a failed/partial prewarm or earlier session allocation.
- Per-session sandbox naming uses owner/project/session-derived segments; repeated quick UI attempts can create multiple similar session sandboxes.
- Dashboard `Last Used` rounds timestamps, making multiple attempts look identical.

Status:

- Not yet a functional blocker.
- Needs better local tooling/logging to print the selected sandbox name clearly in UI/API logs.

Recommended improvement:

- Include sandbox name in dev logs and, optionally, in a dev-only diagnostics panel or response metadata.

### 5. OpenCode returned no visible assistant message this time

Symptom:

- UI showed `opencode CLI turn accepted`.
- Then UI showed:

```text
Error: Vercel Sandbox command failed: Stream ended before command finished
```

- No final assistant message appeared in chat.

Evidence:

- Sandbox contained generated project files.
- OpenCode logs contained many message delta events.
- Root project built successfully.

Cause:

- OpenCode produced work inside the sandbox, but the Next API currently waits for the Vercel Sandbox command stream to complete and return stdout.
- The Vercel command stream ended before the command completed.
- Because the runner does not yet have a detached/result-file recovery path, the API route returned 500 and did not persist/display the assistant response.

Status:

- This is the main current blocker for reliable chat lifecycle.

### 6. Preview did not come back even though Vite had started

Symptoms:

- UI preview panel showed `Preview boot failed` or `Preview unreachable`.
- Server logs included `/api/chat/codex/sessions/{sessionId}/preview 422`.
- Sandbox `.playmimi-preview/server.out` showed Vite ready.
- Later sandbox health check failed and no supervisor/vite process was alive.

Likely cause:

- Preview supervisor process is not reliably surviving the Vercel detached command path.
- The current implementation can have a race between writing runtime files, starting supervisor, Vercel command stream lifecycle, and health polling.
- Another possibility is that the sandbox session/process lifetime changed after the long OpenCode command failed.

Status:

- Preview runtime smoke had passed earlier.
- Real UI preview remains not reliable.

## Current Blockers

### Blocker A: long OpenCode CLI turns are not robust over Vercel command streams

This is the highest priority blocker.

Current fragile path:

```text
Next API -> provider.execCommand -> Vercel Sandbox runCommand stream -> opencode run
```

If the stream breaks, the app loses the final assistant text even though the sandbox may contain generated files and OpenCode logs.

Recommended solution:

1. Change OpenCode turn execution to a supervised/detached model.
2. Write stdout/stderr/events/result JSON to deterministic files in the sandbox.
3. Poll those files from Next instead of relying on one long command stream.
4. Persist partial status and final result even if the initial HTTP request loses the command stream.

Suggested runtime layout:

```text
/vercel/sandbox/playmimi/projects/{projectId}/sessions/{sessionId}/turn-records/{turnId}/
  request.json
  command.json
  stdout.jsonl
  stderr.log
  result.json
  status.json
```

Minimum `status.json` states:

```text
queued
running
completed
failed
stream-lost
```

The existing DB turn row should then be updated from these durable files.

### Blocker B: preview supervisor is not reliably alive in the real UI path

Recommended solution:

1. Add explicit preview diagnostics to startup failure responses:
   - `server.out` tail
   - `supervisor.out` tail
   - process list
   - `config.json`
   - health probe result
2. Start supervisor through the same detached/result-file pattern rather than trusting command stream state.
3. After supervisor start, poll `127.0.0.1:{supervisorPort}/health` from inside sandbox and only record a lease when health is ready.
4. If health fails but `server.out` shows Vite ready, mark the error as supervisor orchestration failure, not user code failure.
5. Consider a single stable internal preview manager per sandbox/session instead of spawning a fresh supervisor per preview request.

### Blocker C: generated root project and nested project can diverge

Observed:

- Root workspace has a generated Pixi game and builds successfully.
- Nested `snake-game/` also exists and appears more complete.
- Preview currently runs the root workspace package, not the nested `snake-game`.

Impact:

- The user may see a simpler root app even if OpenCode created a fuller app in a child directory.
- Apply/checkpoint should only promote the intended project root.

Recommended solution:

- Strengthen prompt/skill instructions: edit the existing root project only; do not scaffold nested apps.
- Add a post-turn workspace check that flags newly created nested `package.json` apps.
- Optionally feed this as a repair turn before preview/apply.

## Recommended Next Implementation Order

1. Implement detached/result-file execution for OpenCode turns.
2. Make `submitCodexTurn` recover from Vercel `Stream ended before command finished` by reading turn files from the sandbox before failing.
3. Add a small dev-only route to inspect a turn record by `{sessionId, turnId}` from the sandbox.
4. Add preview failure diagnostics to the existing preview route.
5. Harden preview supervisor startup using the same detached/status-file approach.
6. Rerun `opencode-lifecycle-smoke` end to end:
   - plan turn completes
   - build turn completes
   - live workspace changed
   - preview ready
   - lease recorded
   - apply promotes to version 2
   - cleanup closes lease
7. Rerun a real UI prompt after the smoke passes.
8. Only after that, consider improving UI wording or exposing a minimal dev diagnostics link.

## Verification Commands

Current local dev command:

```powershell
npm run dev
```

Important env for this mode:

```env
SANDBOX_PROVIDER=vercel-sandbox
PLAYMIMI_AGENT_RUNNER=opencode-cli
OPENCODE_MODEL=moonshotai-cn/kimi-k2.5
MOONSHOT_API_KEY=<domestic Moonshot key>
```

Useful checks:

```powershell
.\node_modules\.bin\tsc.cmd --noEmit
node --test tests\preview\preview-route.contract.ts
```

Dev smoke routes:

```text
POST /api/dev/opencode-skill-smoke
POST /api/dev/opencode-lifecycle-smoke
POST /api/dev/opencode-lifecycle-smoke?keep=1
```

Sandbox inspection targets from the latest real run:

```text
playmimi-session-b597fe98-b04d13d5-237c761b9b40
/vercel/sandbox/.mimo-agent/opencode
/vercel/sandbox/playmimi/projects/c3763426-0e64-498f-999d-6a92f4f4cdd2/sessions/ccb1b666-dcb7-4d90-ad8a-c321ee9440bb/live-workspace
```

## Notes For Inspector Use

OpenCode stores session data mostly in sqlite/WAL under:

```text
/vercel/sandbox/.mimo-agent/opencode/data/opencode
```

The web inspector cannot preview the WAL cleanly. Better options:

- Inspect OpenCode text logs under `data/opencode/log`.
- Add a sandbox-side sqlite/query helper if sqlite is available or can be installed.
- Prefer the proposed `turn-records/{turnId}` result files for future debugging instead of scraping OpenCode's internal DB.

Do not expose this path in normal product UI.

## Current Status Summary

Working:

- Vercel Sandbox provider basics.
- Per-session Vercel sandbox selection.
- OpenCode CLI installation/runtime.
- Domestic Kimi/Moonshot model selection.
- OpenCode skill injection.
- Minimal frontend entry for `Vercel OpenCode`.
- Real UI run can create a Vercel sandbox and generate code in live workspace.
- Generated root project from the latest run can build.

Partially working:

- Chat turn lifecycle: request starts and OpenCode works, but final response persistence is not robust when Vercel command stream breaks.
- Preview lifecycle: Vite can start, but supervisor/process survival and health reporting are not reliable in the real UI path.
- Apply flow: code exists and the UI shows Apply, but end-to-end apply after a robust build/preview has not been fully validated in this latest real path.

Not done:

- Detached/result-file OpenCode execution.
- Robust recovery from `Stream ended before command finished`.
- Preview diagnostics in UI/API response.
- Full successful plan + build + preview + apply lifecycle through real UI.
- Cleanup of transitional Codex naming/routes.

## Recommended Immediate Fix

The next coding task should not be more UI work. It should be runtime reliability:

```text
Implement durable turn-record execution for OpenCode CLI inside Vercel Sandbox.
```

That will turn the current failure mode from:

```text
stream ended -> API 500 -> assistant output lost
```

into:

```text
stream ended -> API checks turn-record files -> recover completed/failed result -> persist useful turn status
```

Once that is stable, preview can be hardened with the same pattern.
