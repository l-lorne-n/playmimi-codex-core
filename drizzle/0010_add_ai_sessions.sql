CREATE TYPE "public"."ai_session_status" AS ENUM('provisioning', 'ready', 'busy', 'checkpointing', 'failed', 'terminated');
CREATE TYPE "public"."ai_session_box_status" AS ENUM('unassigned', 'provisioning', 'ready', 'failed', 'terminated');
CREATE TYPE "public"."ai_session_turn_status" AS ENUM('accepted', 'streaming', 'completed', 'failed', 'cancelled');
CREATE TYPE "public"."ai_session_checkpoint_status" AS ENUM('pending', 'committed', 'failed');

CREATE TABLE "ai_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL,
  "owner_id" text NOT NULL,
  "chat_engine" text DEFAULT 'codex' NOT NULL,
  "status" "ai_session_status" DEFAULT 'provisioning' NOT NULL,
  "base_version" integer NOT NULL,
  "active_workspace_version" integer DEFAULT 1 NOT NULL,
  "latest_workspace_version" integer DEFAULT 1 NOT NULL,
  "last_checkpoint_project_version" integer,
  "box_workspace_id" text,
  "box_status" "ai_session_box_status" DEFAULT 'unassigned' NOT NULL,
  "box_root_path" text,
  "box_working_directory" text,
  "codex_session_id" text,
  "codex_resume_path" text,
  "last_error_code" text,
  "last_error_message" text,
  "last_active_at" timestamp DEFAULT now() NOT NULL,
  "terminated_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE "ai_session_turns" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "session_id" uuid NOT NULL,
  "project_id" uuid NOT NULL,
  "base_version" integer NOT NULL,
  "workspace_version" integer NOT NULL,
  "request_text" text NOT NULL,
  "requested_model" text,
  "status" "ai_session_turn_status" DEFAULT 'accepted' NOT NULL,
  "codex_run_id" text,
  "error_code" text,
  "error_message" text,
  "result_summary" text,
  "result_payload" json,
  "accepted_at" timestamp DEFAULT now() NOT NULL,
  "completed_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE "ai_session_checkpoints" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "session_id" uuid NOT NULL,
  "project_id" uuid NOT NULL,
  "base_version" integer NOT NULL,
  "workspace_version" integer NOT NULL,
  "target_project_version" integer,
  "status" "ai_session_checkpoint_status" DEFAULT 'pending' NOT NULL,
  "intent" json,
  "manifest" json,
  "error_code" text,
  "error_message" text,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE "ai_session_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "session_id" uuid NOT NULL,
  "project_id" uuid NOT NULL,
  "type" text NOT NULL,
  "payload" json,
  "created_at" timestamp DEFAULT now() NOT NULL
);

ALTER TABLE "ai_sessions"
  ADD CONSTRAINT "ai_sessions_project_id_projects_id_fk"
  FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "ai_session_turns"
  ADD CONSTRAINT "ai_session_turns_session_id_ai_sessions_id_fk"
  FOREIGN KEY ("session_id") REFERENCES "public"."ai_sessions"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "ai_session_turns"
  ADD CONSTRAINT "ai_session_turns_project_id_projects_id_fk"
  FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "ai_session_checkpoints"
  ADD CONSTRAINT "ai_session_checkpoints_session_id_ai_sessions_id_fk"
  FOREIGN KEY ("session_id") REFERENCES "public"."ai_sessions"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "ai_session_checkpoints"
  ADD CONSTRAINT "ai_session_checkpoints_project_id_projects_id_fk"
  FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "ai_session_events"
  ADD CONSTRAINT "ai_session_events_session_id_ai_sessions_id_fk"
  FOREIGN KEY ("session_id") REFERENCES "public"."ai_sessions"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "ai_session_events"
  ADD CONSTRAINT "ai_session_events_project_id_projects_id_fk"
  FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;

CREATE INDEX "ai_sessions_project_id_idx" ON "ai_sessions" USING btree ("project_id");
CREATE INDEX "ai_sessions_project_status_idx" ON "ai_sessions" USING btree ("project_id", "status");
CREATE INDEX "ai_session_turns_session_id_idx" ON "ai_session_turns" USING btree ("session_id", "created_at");
CREATE INDEX "ai_session_turns_session_status_idx" ON "ai_session_turns" USING btree ("session_id", "status");
CREATE INDEX "ai_session_checkpoints_session_id_idx" ON "ai_session_checkpoints" USING btree ("session_id", "created_at");
CREATE INDEX "ai_session_events_session_id_idx" ON "ai_session_events" USING btree ("session_id", "created_at");
