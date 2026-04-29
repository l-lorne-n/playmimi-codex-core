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

## Latest Update From This Conversation

This section is the newest handoff from the later 2026-04-29 conversation. Treat it as more current than the older blocker descriptions below. Older sections are kept for context, but the previous "long OpenCode stream is still the blocker" and "Vite preview root cause is unknown" statements have been superseded.

### Current Progress

This round continued from the real product UI path. The intended flow is:

```text
user prompt -> OpenCode generates code in Vercel Sandbox -> UI recovers the turn result -> preview opens -> apply promotes durable project version
```

Current stage:

- OpenCode CLI execution no longer depends only on one long Vercel command stream.
- OpenCode turns now write durable turn-record files inside the sandbox workspace for recovery and sync.
- Vercel Sandbox detached command handling has been fixed so long-running detached processes do not fail just because the SDK stream ends early.
- `.playmimi-turn-records` is excluded from durable apply / workspace promotion, so runtime records do not leak into user project files.
- `opencode-lifecycle-smoke` passed once end to end: generated code, preview ready, apply promoted to v2, cleanup OK.
- A later real UI run showed OpenCode turn completion and turn-record persistence; the next failure point moved to preview healthcheck.
- The latest preview failure root cause is confirmed: Vite 5.4 blocks the Vercel Sandbox public preview host, so the internal dev server can be ready while external `sb-*.vercel.run` healthcheck returns 403.
- `preview-runtime.ts` now fixes Vite public host allowlisting by generating `.playmimi-preview/vite.preview.config.mjs` per preview and starting Vite with `--config`.

### Key Code Changes In This Round

OpenCode turn-record / detached runner:

- `lib/ai-sessions/runners/opencode-cli.ts`
  - Adds `.playmimi-turn-records/{turnId}`.
  - Writes `request.json`, `command.json`, `stdout.jsonl`, `stderr.log`, `status.json`, `result.json`, and `run.mjs`.
  - Changes `runTurn()` to short launch plus turn-record polling instead of binding the final result to one Vercel command stream.
  - Adds `readTurnRecordResult()` for later sync or recovery after stream failures.
- `lib/ai-sessions/runners/types.ts`
  - Adds optional `turnRecord` to `AgentTurnRunResult`.
- `lib/ai-sessions/service.ts`
  - Persists `turnRecord` in OpenCode runner turn payloads.
  - Adds/connects `syncOpenCodeCliTurn()` to read final results from turn-record files and update DB turns.
- `lib/ai-sessions/workspace.ts`
  - Adds `.playmimi-turn-records` to the runtime artifact denylist for apply/promote.
- `lib/sandbox/types.ts`
  - Adds `detached?: boolean` to `SandboxExecCommand`.
  - Allows command result status `detached`.
- `lib/sandbox/providers/vercel-persistent-sandbox.ts`
  - Uses Vercel Sandbox detached mode when requested.
  - Returns `{ status: 'detached', exitCode: null }` after detached launch instead of waiting for long-running stdout/stderr.

Preview / Vite host allowlist:

- `lib/ai-sessions/preview-runtime.ts`
  - Adds `PREVIEW_VITE_CONFIG = .playmimi-preview/vite.preview.config.mjs`.
  - Detects Vite dev scripts and existing `vite.config.ts/js/mjs/mts/cts`.
  - Parses the current preview hostname from `provider.getPreviewUrl(previewPort)`.
  - Writes a temporary Vite config for Vite previews:

    ```js
    server: { allowedHosts: [currentSandboxHost] }
    preview: { allowedHosts: [currentSandboxHost] }
    ```

  - Merges existing user Vite config with `mergeConfig()` and supports async config functions.
  - Appends `--config .playmimi-preview/vite.preview.config.mjs` to the preview start command.
  - Keeps `__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS` for newer Vite compatibility, but Vite 5.4 does not support it; the temporary config is the real fix for current generated apps.

### Problems Encountered And Resolutions

#### 1. Vercel command stream ended early while OpenCode had actually worked

Symptom:

```text
Vercel Sandbox command failed: Stream ended before command finished
```

Evidence showed generated project files, logs, sqlite/WAL files, and OpenCode activity in the sandbox. The agent did work; the app lost the result because the long command stream failed.

Resolution:

- Add sandbox-side turn-record protocol to the OpenCode runner.
- Write stdout/stderr/status/result from sandbox-side `run.mjs`.
- Let Next launch briefly and poll files instead of trusting one long stream.
- Let `syncOpenCodeCliTurn()` recover later from the saved `turnRecord` in DB payloads.

Status:

- Implemented.
- Static checks passed.
- Verified once with dev lifecycle smoke.

#### 2. Vercel Sandbox detached commands were still affected by SDK stream behavior

Symptom:

- Long-running or background commands could still surface `Stream ended before command finished`.
- Preview supervisor and manual verification commands could both hit this.

Resolution:

- `vercel-persistent-sandbox` uses SDK detached mode for `detached: true`.
- After launch, the provider returns `detached` immediately and does not wait for process output.

Status:

- Implemented.
- A full `opencode-lifecycle-smoke` passed after this fix.

#### 3. Latest real UI preview failed with `preview_healthcheck_failed`

User's latest repro:

```text
projectId: 87cb4d7b-6b7e-4fd4-be5c-f72b4e58a8ab
sessionId: e9857e45-43f3-485f-a83f-c337f44a7404
turnId: a0b74e10-3182-4b31-8d06-0723d557b854
sandbox: playmimi-session-b597fe98-d118b6db-f54c15e7352a
preview route: GET /api/chat/codex/sessions/e985.../preview 422 in 107s
error: preview_healthcheck_failed
```

DB and sandbox inspection:

- Session was `ready`.
- Turn was `completed`.
- Turn payload included a completed turn-record.
- `.playmimi-preview/config.json` used:

  ```text
  npm run dev -- --host 0.0.0.0 --port 3000
  ```

- `.playmimi-preview/server.out` showed Vite 5.4.21 ready:

  ```text
  VITE v5.4.21 ready
  Local: http://localhost:3000/
  Network: http://100.64.x.x:3000/
  ```

Reproduction:

- Inside sandbox, `http://127.0.0.1:3000/` returned 200.
- From the host, `https://sb-3usf1nr9sbri.vercel.run` returned 403 with:

  ```text
  Blocked request. This host ("sb-3usf1nr9sbri.vercel.run") is not allowed.
  To allow this host, add "sb-3usf1nr9sbri.vercel.run" to server.allowedHosts in vite.config.js.
  ```

Conclusion:

- This is not a broad Upstash preview vs Vercel preview incompatibility.
- The concrete root cause is Vite 5.4 host allowlisting blocking the Vercel Sandbox public preview domain.
- External preview healthcheck uses the public URL, so internal readiness still failed the product healthcheck.

Resolution:

- Do not use `allowedHosts: true`.
- Parse the exact host from the preview URL, for example `sb-3usf1nr9sbri.vercel.run`.
- Generate a temporary Vite config that allowlists only that exact host.
- Start Vite with `--config .playmimi-preview/vite.preview.config.mjs`.

Verification:

```text
innerStatus: 200
publicStatus: 200
previewUrl: https://sb-3usf1nr9sbri.vercel.run
```

The temporary manual verification process was cleaned up.

#### 4. `__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS` did not work for the current generated template

Symptom:

- Tried to inject the allowed host through `__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS`.
- The generated project uses Vite 5.4.21.
- Vite source in the sandbox did not contain that env name.
- `vite --help` did not expose `--allowed-hosts`.

Resolution:

- Keep the env for newer Vite versions.
- Use the temporary config wrapper for Vite 5.4.

#### 5. Generated root project and nested apps can diverge

Earlier real run observed:

```text
root workspace: App.tsx, main.tsx, game/MainScene.ts, package.json, vite.config.ts
nested workspace: snake-game/package.json ...
```

Impact:

- Preview starts the root workspace by default.
- If OpenCode scaffolds a fuller app in a child directory, the user may preview the wrong surface.

Recommended follow-up:

- Strengthen prompt/skill instructions: edit the existing root project only; do not scaffold nested Vite/Next apps.
- Add a post-turn check for newly created nested `package.json` projects.
- Optionally run a repair turn before preview/apply if nested apps are detected.

Status:

- Not the main blocker in this round.
- Still worth fixing after the lifecycle is stable.

### Verification From This Round

Commands run successfully:

```powershell
.\node_modules\.bin\tsc.cmd --noEmit
.\node_modules\.bin\eslint.cmd lib\ai-sessions\preview-runtime.ts
node --test tests\preview\preview-route.contract.ts
```

Notes:

- `node --test` emitted `MODULE_TYPELESS_PACKAGE_JSON`; tests still passed.

Earlier dev lifecycle smoke that passed:

```text
POST /api/dev/opencode-lifecycle-smoke
project: 458ed3d2-bebd-4800-8075-2993eaf5b675
session: 8d05851c-1c2e-4474-823c-73271890a662
sandbox: playmimi-session-8f0e9283-55501f1d-8088773fd521
result: preview ready, apply promoted v2, cleanup ok
```

Latest Vite host manual verification:

```text
sandbox: playmimi-session-b597fe98-d118b6db-f54c15e7352a
previewUrl: https://sb-3usf1nr9sbri.vercel.run
inner curl 127.0.0.1:3000: 200
public preview URL: 200
```

### Current Read

Current conclusions:

- `Vercel OpenCode` is past the first major issue where agent work completed but the UI lost the result due to stream failure.
- The latest `Preview unreachable` root cause has narrowed from a broad supervisor/Upstash/Vercel concern to a concrete Vite host allowlist issue, and that issue is fixed.
- The user's follow-up feedback was that the result is acceptable, so the direction is likely correct.

Still worth verifying:

- Run a complete real UI lifecycle again:
  - build turn completed
  - preview ready
  - Apply can promote durable version
  - Fork/Publish are not affected by runtime artifacts
- Check whether OpenCode still creates nested apps.
- If preview fails intermittently again, add preview failure diagnostics: `server.out`, `supervisor.out`, health probe, and process list in dev-only logs.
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

Earlier known limitation, now addressed in the latest update above:

- `runTurn()` used to wait synchronously on `provider.execCommand()`.
- If Vercel Sandbox command streaming broke before the command finished, the route could throw/500 even though OpenCode produced files and logs in the sandbox.
- The current implementation uses sandbox-side `.playmimi-turn-records/{turnId}` files plus polling/recovery.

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

Earlier remaining issue, now refined by the latest update above:

- An earlier real UI run showed `preview_supervisor_start_failed` or `preview_healthcheck_failed`.
- A later real UI run showed Vite was internally ready, but public preview healthcheck failed because Vite 5.4 blocked the Vercel Sandbox `sb-*.vercel.run` host.
- `preview-runtime.ts` now writes a temporary Vite config with the exact allowed sandbox host and starts Vite with `--config`.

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

## Current Blockers And Risks

### Resolved: long OpenCode CLI turns over Vercel command streams

Earlier blocker:

```text
Next API -> provider.execCommand -> Vercel Sandbox runCommand stream -> opencode run
```

If the stream broke, the app lost the final assistant text even though the sandbox contained generated files and OpenCode logs.

Current resolution:

- OpenCode now writes deterministic turn-record files under `.playmimi-turn-records/{turnId}`.
- Next starts the sandbox command in a short/detached-safe way and polls `status.json` / `result.json`.
- `syncOpenCodeCliTurn()` can recover the result later from the sandbox record.
- `.playmimi-turn-records` is excluded from durable project promotion.

Current risk:

- The recovery path should still be exercised repeatedly through real UI sessions, not only smoke runs.

### Resolved for latest repro: Vite preview public URL blocked by host allowlist

Earlier blocker:

- Preview appeared to start inside the sandbox, but `/preview` returned 422 with `preview_healthcheck_failed`.

Latest root cause:

- Vite 5.4 served `127.0.0.1:3000` successfully inside the sandbox.
- The public Vercel Sandbox URL returned 403 because `sb-*.vercel.run` was not in Vite `server.allowedHosts`.

Current resolution:

- For Vite apps, preview runtime writes `.playmimi-preview/vite.preview.config.mjs`.
- The generated config merges any user Vite config and adds only the exact current sandbox host to:

  ```js
  server.allowedHosts
  preview.allowedHosts
  ```

- Preview starts with `--config .playmimi-preview/vite.preview.config.mjs`.

Current risk:

- If a generated app uses a non-Vite dev server with its own host allowlist, it may need a similar adapter.
- Preview diagnostics are still worth adding so future failures show server log tail, supervisor log tail, process list, and public/internal probe status.

### Still open: generated root project and nested project can diverge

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

1. Rerun a complete real UI prompt after the Vite host allowlist fix:
   - OpenCode build turn completes
   - chat response appears
   - preview panel becomes ready
   - Apply is available
   - durable project version increments
2. Rerun `opencode-lifecycle-smoke` end to end after any preview-runtime changes:
   - plan turn completes
   - build turn completes
   - live workspace changed
   - preview ready
   - lease recorded
   - apply promotes to version 2
   - cleanup closes lease
3. Add preview failure diagnostics to the existing preview route:
   - `server.out` tail
   - `supervisor.out` tail
   - process list
   - public/internal probe status
   - `.playmimi-preview/config.json`
4. Add a small dev-only route to inspect a turn record by `{sessionId, turnId}` from the sandbox.
5. Add post-turn nested-app detection for newly created child `package.json` projects.
6. Only after lifecycle behavior is consistently stable, consider improving UI wording or exposing a minimal dev diagnostics link.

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
.\node_modules\.bin\eslint.cmd lib\ai-sessions\preview-runtime.ts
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
latest preview host repro:
playmimi-session-b597fe98-d118b6db-f54c15e7352a
/vercel/sandbox/playmimi/projects/87cb4d7b-6b7e-4fd4-be5c-f72b4e58a8ab/sessions/e9857e45-43f3-485f-a83f-c337f44a7404/live-workspace

earlier OpenCode generation run:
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
- Prefer the implemented `.playmimi-turn-records/{turnId}` result files for future debugging instead of scraping OpenCode's internal DB.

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
- OpenCode turn-record execution and result recovery files.
- Vercel detached command handling for long-running sandbox processes.
- Vite preview public host allowlist for Vercel Sandbox `sb-*.vercel.run` URLs.

Partially working:

- Chat turn lifecycle: turn-record recovery is implemented and smoke-tested, but should be exercised through more real UI runs.
- Preview lifecycle: latest Vite host failure is fixed and manually verified against the failing sandbox; broader framework coverage still needs diagnostics.
- Apply flow: one dev lifecycle smoke promoted to version 2 successfully; latest real UI path should be rerun after the preview fix.

Not done:

- Preview diagnostics in UI/API response.
- Full repeated plan + build + preview + apply lifecycle through real UI after latest preview fix.
- Nested generated app detection/repair.
- Cleanup of transitional Codex naming/routes.

## Recommended Immediate Fix

The next coding task should be verification-first, not more UI surface:

```text
Rerun the full real UI lifecycle now that OpenCode turn-record execution and Vite public host allowlisting are in place.
```

If that real UI lifecycle still fails, add preview diagnostics before changing more runtime behavior:

```text
server.out tail
supervisor.out tail
process list
internal 127.0.0.1 probe status
public sb-*.vercel.run probe status
.playmimi-preview/config.json
```

Current expected happy path:

```text
OpenCode turn completed -> preview public URL 200 -> Apply promotes durable version -> cleanup closes lease
```
