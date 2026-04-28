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

- Add `vercel-sandbox` to `SandboxProviderName`.
- Update `getSandboxProviderName()` to accept `vercel-sandbox`.
- Add `lib/sandbox/providers/vercel-persistent-sandbox.ts`.
- Keep Vercel beta-specific SDK calls inside this provider.
- Remove Upstash-specific public aliases from `lib/sandbox/types.ts`.
- Provide methods compatible with existing provider contract:
  - `materializeWorkspace`
  - `writeFile`
  - `readFile`
  - `listFiles`
  - `execCommand`
  - `getPreviewUrl`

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

## Open Questions

- Should the future Vercel provider use one persistent sandbox per user, per project, or per AI session?
  - Initial intuition: one persistent sandbox per active project/user is simpler for reuse, but session isolation may be better for correctness.
  - Existing database model already has `ai_sessions`, so mapping one sandbox per AI session may be easier to reason about.

- Should preview runtime live inside `playmimi/projects/.../preview-runtime` or `.mimo-agent/opencode/preview`?
  - Initial intuition: preview runtime is project/session-specific, so keep it under `playmimi/projects/{projectId}/sessions/{sessionId}/preview-runtime`.

- Should `turn-records` live under project session or agent runtime?
  - If records are tied to project/apply/checkpoint, keep under project session.
  - If records are raw opencode internal state, keep under `.mimo-agent/opencode/sessions`.

- Should the local inspector gain write/delete controls?
  - Current answer: no. Keep it read-only until provider migration is stable.

