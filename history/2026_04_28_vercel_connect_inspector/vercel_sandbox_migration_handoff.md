# Vercel Persistent Sandbox Migration Handoff

Date: 2026-04-28

## Background

The current cloud `mimo` project uses Next.js, Neon PostgreSQL, Drizzle, Clerk, and Vercel Blob/S3. The existing AI execution path is built around Upstash Box plus Codex:

- Upstash Box provides persistent Linux workspace/file/command/preview capabilities.
- Codex is installed or located inside the Box runtime.
- A long-lived Codex app-server daemon is started in the workspace.
- OpenAI OAuth host tokens are used to log Codex into an OpenAI account.
- Project code lives under the `playmimi` workspace tree.
- Codex runtime state, sessions, skills, and logs live separately under `.codex`.

The new target direction is:

- Replace Upstash Box with Vercel Sandbox beta persistent sandboxes.
- Replace Codex/OpenAI OAuth with opencode + Kimi/Moonshot-style coding agent flow.
- Keep user-facing game code preview largely as-is.
- Keep operations/runtime inspection separate from the user-facing app UI.

## Important Product Boundary

There are two different "file browsing" needs:

1. User-facing project code preview
   - Should stay inside the existing product UI.
   - Should only expose game/source project files.
   - Should not expose agent runtime state, auth files, logs, turn records, or preview internals.

2. Operations/developer sandbox inspection
   - Should be separate from the Next.js app.
   - Used to inspect sandbox structure, agent runtime files, rollout/turn records, preview runtime files, and accidental extra session/workspace creation.
   - Should not be exposed to normal users.
   - First implementation is a local-only standalone inspector on `127.0.0.1`.

## Vercel Sandbox Findings

The persistent sandbox beta is different from the stable sandbox API used by Vercel's coding-agent-template.

Key persistent-beta behavior:

- Install SDK with `@vercel/sandbox@beta`.
- Current tested version: `2.0.0-beta.14`.
- A persistent sandbox is identified by `name`.
- `Sandbox.create({ name, persistent: true, ... })` creates a named persistent sandbox.
- `Sandbox.get({ name })` resumes an existing sandbox.
- The dashboard marks this as `Type: Persistent`.
- Stopping the sandbox creates/saves a snapshot.
- Resuming by name restores the previous filesystem state.
- Processes are not persistent; only filesystem state is. Runtime daemons and preview servers must be health-checked and restarted after resume.

The stable coding-agent-template is still useful as a design reference for agent orchestration, preview, and sandbox patterns, but its sandbox commands are not enough for this beta path because it is based on the older stable sandbox identity/session model.

Actual environment observed inside the current `playmimi-persistent` sandbox on 2026-04-28:

- OS: Amazon Linux 2023.10.
- Kernel: Linux 5.10 on `x86_64`.
- User: `vercel-sandbox`, uid/gid 1000.
- Working directory: `/vercel/sandbox`.
- Node: `v24.14.1`.
- npm: `11.11.0`.
- Available tools: `git`, `curl`, `tar`, `gzip`, `unzip`, `dnf`, `sudo`, `pnpm`.
- Not present by default: `bun`, `yarn`, `opencode`.
- Current resources from the configured probe: 1 vCPU, about 2.3 GB RAM, 32 GB disk mounted at `/`.

The environment is compatible with the npm package path for opencode. A separate musl/Linux binary install is not needed for the first runner.

## Auth Setup

Two auth modes are possible.

Preferred local mode:

```powershell
vercel login
vercel link
vercel env pull
```

This writes `VERCEL_OIDC_TOKEN` into `.env.local`. The local development token expires after about 12 hours and must be refreshed with `vercel env pull`.

Long-lived token mode, currently used for the probe:

```env
VERCEL_TOKEN=...
VERCEL_TEAM_ID=team_...
VERCEL_PROJECT_ID=prj_...
```

Notes:

- `VERCEL_TEAM_ID` is available in Vercel Team Settings -> General.
- `VERCEL_PROJECT_ID` is available in the specific Vercel Project Settings -> General.
- `VERCEL_TOKEN` is created from personal account settings -> Tokens, scoped to the relevant team.
- A token prefix was visible in a screenshot during testing. Rotate/revoke that token before real use.

## Files Added

### `scripts/probe-vercel-persistent-sandbox.mjs`

Purpose:

- Verifies Vercel Sandbox auth.
- Creates or resumes a named persistent sandbox.
- Writes `persistent-probe.txt`.
- Stops the sandbox.
- Resumes by name.
- Confirms the file still exists after resume.

Default sandbox name:

```text
playmimi-persistent-probe
```

Run:

```powershell
node scripts\probe-vercel-persistent-sandbox.mjs
```

Optional custom sandbox name:

```powershell
node scripts\probe-vercel-persistent-sandbox.mjs my-sandbox-name
```

Verified result:

- Persistent sandbox was created.
- File survived `stop()` and `Sandbox.get({ name })`.
- Vercel dashboard showed `Type: Persistent` and snapshots.

### `scripts/sandbox-inspector-server.mjs`

Purpose:

- Local-only operations inspector.
- Runs independently from the Next.js app.
- Does not use `npm run dev`.
- Does not expose anything to normal users.
- Reads Vercel Sandbox filesystem through the SDK.
- Can list directories, recursively show a tree, and preview text files.
- Read-only: no write/delete operations.

Default:

```text
host: 127.0.0.1
port: 8765
root: /vercel/sandbox
name: playmimi-persistent-probe
```

Start:

```powershell
node scripts\sandbox-inspector-server.mjs --name playmimi-persistent-probe --port 8765
```

To inspect the main sandbox used by the current provider/runner smoke tests:

```powershell
Invoke-RestMethod -Method POST http://127.0.0.1:8765/api/shutdown
node scripts\sandbox-inspector-server.mjs --name playmimi-persistent --port 8765
```

Important: `playmimi-persistent-probe` is the early probe sandbox and usually only shows `persistent-probe.txt`. The opencode runtime and current smoke workspaces live in `playmimi-persistent`.

Open:

```text
http://127.0.0.1:8765
```

Stop local inspector:

```powershell
Invoke-RestMethod -Method POST http://127.0.0.1:8765/api/shutdown
```

Generated local runtime files:

```text
sandbox-inspector.pid
sandbox-inspector.out.log
sandbox-inspector.err.log
```

These are local inspector files, not sandbox files. They can be ignored or cleaned up later. Consider adding them to `.gitignore` if this inspector becomes part of the normal workflow.

Verified:

- Inspector served HTML on `http://127.0.0.1:8765`.
- `/api/meta` returned sandbox metadata, sessions, and snapshots.
- `/api/list?path=/vercel/sandbox` listed `persistent-probe.txt`.
- `/api/read?path=/vercel/sandbox/persistent-probe.txt` returned the persisted file contents.

## Resource Behavior

The inspector process itself runs locally and does not consume Vercel Sandbox CPU.

It consumes Vercel Sandbox resources only when it performs sandbox operations:

- Listing directories runs `find`.
- Tree view runs recursive `find`.
- Reading files uses the sandbox file API and/or `stat`.
- If the sandbox is stopped, the SDK may resume a session from snapshot.

Once resumed, the session can remain alive until timeout. The probe sandbox was created with a 10 minute timeout. Future versions may add:

- `--auto-stop` mode.
- A local "Stop Sandbox" button/API.
- A CLI one-shot inspect mode that stops the sandbox immediately after reading.

## Recommended Sandbox Layout

The old Upstash Box layout had top-level runtime folders and a `playmimi` folder:

```text
~
  .claude/
  .codex/
  .local/
  playmimi/
```

For Vercel persistent sandbox, keep the same separation principle. Agent runtime state and project workspace should be siblings, not mixed.

Recommended future layout:

```text
/vercel/sandbox/
  .mimo-agent/
    opencode/
      config/
      sessions/
      skills/
      logs/
      cache/
      tmp/
    shared-skills/

  playmimi/
    projects/
      {projectId}/
        sessions/
          {aiSessionId}/
            live-workspace/
            history-preview/
              v{version}/
            preview-runtime/
            turn-records/
```

Rationale:

- `.mimo-agent` is runtime/agent-owned.
- `playmimi` is product/project-owned.
- Apply/checkpoint should only scan promotable source files under `live-workspace`.
- Agent sessions, memories, skills, logs, caches, sqlite files, preview runtime, and turn records should never be accidentally promoted to durable project storage.
- Migration from Codex to opencode becomes less risky because `playmimi/projects` does not need to move.
- During transition, `.mimo-agent/codex` and `.mimo-agent/opencode` can coexist if needed.

Observed opencode paths after runner smoke:

- Runtime/cache/config root: `/vercel/sandbox/.mimo-agent/opencode`.
- Smoke workspaces: `/vercel/sandbox/playmimi/projects/opencode-runner-smoke/sessions/.../live-workspace`.
- The old inspector shortcut `/vercel/sandbox/.opencode` is not the intended location and may be empty. The runtime was deliberately placed under `.mimo-agent/opencode` to avoid mixing agent state with user project files.

## Current Codebase Coupling

The existing implementation is not just "Box provider + Codex runner"; the two are currently intertwined.

Important current files:

- `lib/sandbox/config.ts`
  - Only accepts `SANDBOX_PROVIDER=upstash-box`.
  - Contains Codex runtime env defaults.

- `lib/sandbox/types.ts`
  - Public provider types currently include Upstash-specific `Box` and `ExecStreamChunk` types.
  - This should be cleaned before adding Vercel provider.

- `lib/sandbox/providers/upstash-box.ts`
  - Handles Box connect, files, commands, preview URL.
  - Also handles Codex runtime install, skills sync, and Codex binary resolution.

- `lib/ai-sessions/service.ts`
  - Ensures Codex runtime.
  - Syncs skills.
  - Hydrates workspaces.
  - Starts Codex app-server daemon.
  - Starts threads/turns with Codex JSON-RPC.
  - Applies workspace diffs back to durable project versions.

- `lib/ai-sessions/app-server-daemon.ts`
  - Long-lived Codex app-server daemon wrapper.
  - Persists `.codex-turns`.
  - Exposes local HTTP endpoints inside the sandbox for turn status/result/messages.

- `lib/host-tokens/*`
  - OpenAI OAuth host-token flow for Codex.
  - Likely removable or bypassable once opencode + Kimi is used.

## Migration Strategy

Do not replace everything at once.

Recommended order:

1. Keep the existing user-facing code preview/apply/checkpoint flow.
2. Introduce a new `VercelPersistentSandboxProvider`.
3. Make the sandbox provider abstraction clean enough to support both Upstash and Vercel.
4. Keep Codex runner temporarily if needed, or build a minimal opencode runner in parallel.
5. Once Vercel provider is stable, replace Codex app-server daemon with opencode + Kimi.
6. Rename UI and DB concepts away from "codex" only after behavior is stable.

## Next Implementation Checklist

### Provider Layer

- [x] Add `vercel-sandbox` to `SandboxProviderName`.
- [x] Update `getSandboxProviderName()` to accept `vercel-sandbox`.
- [x] Add `lib/sandbox/providers/vercel-persistent-sandbox.ts`.
- [x] Keep Vercel beta-specific SDK calls inside this provider.
- [x] Remove Upstash-specific public aliases from `lib/sandbox/types.ts`.
- [x] Provide methods compatible with existing provider contract:
  - `materializeWorkspace`
  - `writeFile`
  - `readFile`
  - `listFiles`
  - `execCommand`
  - `getPreviewUrl`

Implementation note added after this handoff:

- `lib/sandbox/index.ts` now selects `VercelPersistentSandboxProvider` when `SANDBOX_PROVIDER=vercel-sandbox`.
- `lib/chat-engine.ts` now reports the selected provider from `getSandboxProvider().getConfigSnapshot()` instead of hardcoding `upstash-box`.
- The provider still exposes Codex-compatible runtime/skills methods so the old Codex path fails cleanly or can run temporarily if `CODEX_RUNTIME_RELEASE_TAG` is configured.
- Database field names such as `boxStatus` and `boxWorkingDirectory` are intentionally left unchanged for now as compatibility fields.
- `next.config.ts` externalizes `@vercel/sandbox`. Without this, `next dev` with workflow instrumentation attempts to transform the SDK and fails on the SDK's internal `"use step"` instance methods.
- `app/api/dev/sandbox-provider-smoke/route.ts` provides a dev-only POST route that exercises the provider contract against Vercel Sandbox: materialize workspace, write, read, list, execute command, and generate preview URL.
- `app/api/dev/preview-runtime-smoke/route.ts` provides a dev-only POST route that exercises the existing preview runtime against Vercel Sandbox with a minimal HTTP app. By default it shuts down the preview supervisor after verification; pass `?keep=1` to leave it running for manual browser inspection.
- `app/api/dev/opencode-runner-smoke/route.ts` provides a dev-only POST route that verifies the opencode CLI runner runtime in Vercel Sandbox. By default it only checks the pinned CLI version; pass `?run=1` to run a real model call.
- `lib/ai-sessions/preview-lifecycle.ts` now closes and skips active preview leases whose stored `workspaceRoot` belongs to a different sandbox provider root. This prevents Vercel cleanup from repeatedly trying to shut down old Upstash leases.
- `lib/ai-sessions/preview-runtime.ts` now uses declared `VERCEL_SANDBOX_PORTS` when `SANDBOX_PROVIDER=vercel-sandbox`, while preserving the old hash-based preview port behavior for Upstash. Live previews use the first exposed port; historical previews use the remaining exposed ports.
- `PLAYMIMI_AGENT_RUNNER=opencode-cli` routes new Codex-engine turns through `opencode run --format json` while preserving the existing session/turn/apply/preview database surface. The default remains `codex-app-server`.
- `OPENCODE_VERSION=1.14.28` is the pinned version validated inside Vercel Sandbox.
- `OPENCODE_MODEL=moonshotai-cn/kimi-k2.5` is the corrected default runtime model for the current domestic Moonshot key. `moonshot/kimi-k2.5` is rejected by opencode with suggestions `moonshotai` and `moonshotai-cn`; `moonshotai/kimi-k2.5` targets the international `api.moonshot.ai` endpoint and returns 401 with a domestic key.
- `MOONSHOT_API_KEY` is passed as process env to opencode; it is not written into the sandbox filesystem by the runner.
- Codex OAuth execution entitlement is skipped when `PLAYMIMI_AGENT_RUNNER=opencode-cli`, because this path uses server-side provider credentials instead of a user-bound OpenAI OAuth host token. The Codex app-server path still requires the existing entitlement.
- The runner also aliases `MOONSHOT_API_KEY` to `MOONSHOTAI_API_KEY` and `MOONSHOTAI_CN_API_KEY` for provider compatibility.
- New AI sessions now receive a per-session Vercel persistent sandbox name when `SANDBOX_PROVIDER=vercel-sandbox`. The first implementation stores this sandbox identity in the existing compatibility field `ai_sessions.box_workspace_id` to avoid a migration during the provider cutover.
- Existing Vercel sessions without `box_workspace_id`, or sessions that still point at an Upstash `/workspace/home/...` working directory, are assigned a deterministic per-session sandbox name at runtime before workspace hydration or agent execution.
- Session-scoped operations now resolve a sandbox provider from the session's stored sandbox identity, including workspace hydration, opencode/Codex execution, preview startup/shutdown, and apply/checkpoint workspace reads.

### Config

Possible env additions:

```env
SANDBOX_PROVIDER=vercel-sandbox
VERCEL_SANDBOX_NAME_PREFIX=playmimi
VERCEL_SANDBOX_TIMEOUT_MS=600000
VERCEL_SANDBOX_RUNTIME=node24
VERCEL_SANDBOX_VCPUS=1
VERCEL_SANDBOX_PORTS=3000,4096
SANDBOX_WORKSPACE_ROOT=/vercel/sandbox/playmimi
MIMO_AGENT_HOME=/vercel/sandbox/.mimo-agent
```

Implemented defaults:

- `SANDBOX_PROVIDER=vercel-sandbox`
- `VERCEL_SANDBOX_NAME` or `VERCEL_SANDBOX_NAME_PREFIX` (`playmimi-persistent` by default)
- `VERCEL_SANDBOX_TIMEOUT_MS` (`600000` by default)
- `VERCEL_SANDBOX_RUNTIME` (`node24` by default)
- `VERCEL_SANDBOX_VCPUS` (`1` by default)
- `VERCEL_SANDBOX_PORTS` (`3000,3200,4096,4200` by default, maximum four ports)
- `SANDBOX_WORKSPACE_ROOT` or `VERCEL_SANDBOX_WORKSPACE_ROOT` (`/vercel/sandbox/playmimi` by default)
- `MIMO_AGENT_HOME` (`/vercel/sandbox/.mimo-agent` by default)

Keep auth env:

```env
VERCEL_TOKEN=
VERCEL_TEAM_ID=
VERCEL_PROJECT_ID=
```

or use:

```env
VERCEL_OIDC_TOKEN=
```

### Preview Ports

Vercel Sandbox exposes a limited number of ports. Current Upstash-era preview code hashes many potential live/history ports. That may not map well to Vercel.

Current mitigation:

- `SANDBOX_PROVIDER=vercel-sandbox` uses `VERCEL_SANDBOX_PORTS`.
- Default exposed ports are `3000,3200,4096,4200`.
- Live preview uses the first exposed port.
- Historical previews use the remaining exposed ports.

Recommended future direction:

- Use a small fixed port set.
- Possibly run a local reverse proxy inside the sandbox for live/history previews.
- Avoid exposing unbounded dynamic ports.

### Agent Runner

For opencode + Kimi:

- Do not persist API keys inside the sandbox filesystem.
- Inject credentials through env or Vercel Sandbox network-policy credential brokering.
- Keep cwd pointed at `playmimi/projects/{projectId}/sessions/{sessionId}/live-workspace`.
- Keep opencode runtime/config/session/cache under `.mimo-agent/opencode`.
- Plan/build mode should be enforced by application-level policy and/or read-only workspace strategy, because Codex's `sandboxPolicy` JSON-RPC field will not directly exist.

Initial opencode runner implementation:

- `lib/ai-sessions/runners/types.ts` defines the runner boundary.
- `lib/ai-sessions/runners/opencode-cli.ts` implements the first runner using `npx -y opencode-ai@1.14.28 run --format json`.
- Runtime directories are placed under `/vercel/sandbox/.mimo-agent/opencode`.
- The runner sets `HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME`, and `npm_config_cache` to opencode-owned runtime directories.
- The runner currently executes synchronously. A future `opencode serve` path can replace this behind the same service-level branch if long-lived session performance is needed.

Path decision:

- Do not embed or expose `opencode web` in the product frontend for now.
- The product should keep using mimo's existing chat/preview/apply UI.
- `opencode run` is the first implementation because it has the smallest blast radius and preserves host-controlled apply/checkpoint behavior.
- `opencode serve` remains a later optimization if cold start/session continuity becomes a real problem. If used, it should run inside the sandbox on a private/internal port and be called by the Next backend, not exposed as the normal user UI.

## Current Verified Commands

Probe:

```powershell
node scripts\probe-vercel-persistent-sandbox.mjs
```

Inspector:

```powershell
node scripts\sandbox-inspector-server.mjs --name playmimi-persistent-probe --port 8765
```

Stop inspector:

```powershell
Invoke-RestMethod -Method POST http://127.0.0.1:8765/api/shutdown
```

Provider migration compile checks:

```powershell
.\node_modules\.bin\tsc.cmd --noEmit
.\node_modules\.bin\eslint.cmd lib\ai-sessions\preview-lifecycle.ts app\api\dev\sandbox-provider-smoke\route.ts lib\sandbox\providers\vercel-persistent-sandbox.ts lib\sandbox\config.ts lib\sandbox\index.ts lib\sandbox\types.ts lib\chat-engine.ts next.config.ts
node --test tests\preview\preview-route.contract.ts
```

Verified result:

- TypeScript passed.
- ESLint passed for the touched files.
- Preview contract test passed when rerun outside the filesystem sandbox after the first in-sandbox run failed with `spawn EPERM`.
- Live dev smoke with `SANDBOX_PROVIDER=vercel-sandbox` passed on 2026-04-28:
  - config/readiness returned provider `vercel-sandbox`, workspace root `/vercel/sandbox/playmimi`, sandbox name `playmimi-persistent`.
  - workspace materialized under `/vercel/sandbox/playmimi/projects/provider-smoke/sessions/.../live-workspace`.
  - read/write/list operations passed.
  - `node smoke.mjs` returned `provider-smoke-ok`.
  - `getPreviewUrl(3000)` returned `https://sb-4ufo4cof8fk8.vercel.run`.
  - The PowerShell wrapper exited nonzero once because Next's middleware deprecation warning surfaced through the background job as a NativeCommandError, but the smoke response itself returned `"ok": true`.
- Preview runtime smoke with `SANDBOX_PROVIDER=vercel-sandbox` passed on 2026-04-28:
  - workspace materialized under `/vercel/sandbox/playmimi/projects/preview-runtime-smoke/sessions/.../live-workspace`.
  - preview runtime selected exposed port `3000`.
  - dependency install ran because `node_modules` was missing.
  - supervisor reached `ready`.
  - preview URL was `https://sb-4ufo4cof8fk8.vercel.run`.
  - smoke route returned `"ok": true` and then shut down the preview supervisor because `keepAlive=false`.
- opencode runner smoke with `SANDBOX_PROVIDER=vercel-sandbox` and `PLAYMIMI_AGENT_RUNNER=opencode-cli` passed on 2026-04-28:
  - workspace materialized under `/vercel/sandbox/playmimi/projects/opencode-runner-smoke/sessions/.../live-workspace`.
  - `opencode-ai@1.14.28 --version` returned `1.14.28`.
  - no model call was made in the default smoke path.
- opencode real model smoke initially reached the wrong Moonshot endpoint:
  - First `?run=1` with `OPENCODE_MODEL=moonshot/kimi-k2.5` failed with `ProviderModelNotFoundError`.
  - For the domestic key, the correct provider/model is `moonshotai-cn/kimi-k2.5`.
  - With `moonshotai/kimi-k2.5`, opencode called `https://api.moonshot.ai/v1/chat/completions`.
  - Moonshot returned `401 Invalid Authentication`.
  - A direct host-side call using the same `.env.local` `MOONSHOT_API_KEY` returned 200 against `https://api.moonshot.cn/v1/models` and 401 against `https://api.moonshot.ai/v1/models`.
  - Therefore the blocker was provider/base URL mismatch, not the key itself.
  - A key was visible in a screenshot during the session. Rotate it before continuing.

## Current Blocker

The previous Moonshot blocker was resolved by switching to the domestic opencode provider/model `moonshotai-cn/kimi-k2.5`.

Current status:

- Vercel Sandbox provider: working.
- Preview runtime on Vercel Sandbox: working.
- opencode CLI runtime in Vercel Sandbox: working.
- opencode provider/model spelling: fixed to `moonshotai-cn/kimi-k2.5`.
- Error parsing: fixed so JSON error events are marked as failed turns.
- Moonshot authentication: verified against the domestic endpoint with a real opencode run.

Current validation env:

```env
PLAYMIMI_AGENT_RUNNER=opencode-cli
OPENCODE_MODEL=moonshotai-cn/kimi-k2.5
MOONSHOT_API_KEY=<domestic Moonshot key>
```

Rerun:

```text
POST /api/dev/opencode-runner-smoke?run=1
```

Expected success signal:

- route response `ok: true`
- `runtime.version: 1.14.28`
- `run.ok: true`
- assistant text should contain the fixed smoke response requested by the route

## Open Questions

- Should the future Vercel provider use one persistent sandbox per user, per project, or per AI session?
  - Current implementation uses one persistent sandbox per AI session.
  - This maps cleanly to the existing `ai_sessions` model and avoids cross-session process, port, and runtime-state collisions.
  - Future optimization can consolidate by user/project if cost or cold-start pressure requires it.

- Should preview runtime live inside `playmimi/projects/.../preview-runtime` or `.mimo-agent/opencode/preview`?
  - Initial intuition: preview runtime is project/session-specific, so keep it under `playmimi/projects/{projectId}/sessions/{sessionId}/preview-runtime`.

- Should `turn-records` live under project session or agent runtime?
  - If records are tied to project/apply/checkpoint, keep under project session.
  - If records are raw opencode internal state, keep under `.mimo-agent/opencode/sessions`.

- Should the local inspector gain write/delete controls?
  - Current answer: no. Keep it read-only until provider migration is stable.
