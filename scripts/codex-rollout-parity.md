# Codex chat rollout parity checks

Phase-1 task 8 hardens the shared Codex chat contract without changing publish workflow behavior.

Regression checks:

1. `POST /api/chat?engine=legacy` still streams SSE and keeps legacy billing/cooldown rules.
2. `POST /api/chat?engine=codex` returns `chat_engine_accepted` with stable `references`, `capabilities`, and `lifecycle` metadata.
3. `GET /api/chat/codex/sessions/[sessionId]/turns/[turnId]/events` preserves the accepted -> streaming -> completed/failed/cancelled lifecycle.
4. `GET /api/chat/codex/sessions/[sessionId]/turns/[turnId]` remains the stable result endpoint for accepted Codex turns.
5. `POST /api/chat/codex/sessions/[sessionId]/turns/[turnId]/apply` remains the only durable promotion boundary; preview keeps reading durable project versions only.
6. `/api/projects/[id]/publish` remains separate and intentionally untouched by this rollout hardening.
