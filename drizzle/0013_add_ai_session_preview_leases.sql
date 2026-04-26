CREATE TABLE "ai_session_preview_leases" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL,
  "session_id" uuid NOT NULL,
  "owner_id" text NOT NULL,
  "target" text NOT NULL,
  "requested_version" integer,
  "workspace_root" text NOT NULL,
  "preview_port" integer NOT NULL,
  "supervisor_port" integer NOT NULL,
  "preview_url" text,
  "status" text DEFAULT 'active' NOT NULL,
  "close_reason" text,
  "started_at" timestamp,
  "last_accessed_at" timestamp DEFAULT now() NOT NULL,
  "closed_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "ai_session_preview_leases_target_check" CHECK ("target" IN ('live', 'history')),
  CONSTRAINT "ai_session_preview_leases_status_check" CHECK ("status" IN ('active', 'closed', 'failed'))
);

ALTER TABLE "ai_session_preview_leases"
  ADD CONSTRAINT "ai_session_preview_leases_project_id_projects_id_fk"
  FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade;

ALTER TABLE "ai_session_preview_leases"
  ADD CONSTRAINT "ai_session_preview_leases_session_id_ai_sessions_id_fk"
  FOREIGN KEY ("session_id") REFERENCES "ai_sessions"("id") ON DELETE cascade;

CREATE INDEX "ai_session_preview_leases_project_idx"
  ON "ai_session_preview_leases" ("project_id", "status", "last_accessed_at");

CREATE INDEX "ai_session_preview_leases_session_idx"
  ON "ai_session_preview_leases" ("session_id", "status");

CREATE INDEX "ai_session_preview_leases_owner_idx"
  ON "ai_session_preview_leases" ("owner_id", "status", "last_accessed_at");
