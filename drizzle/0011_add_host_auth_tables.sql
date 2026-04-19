CREATE TYPE "public"."host_browser_auth_attempt_status" AS ENUM('pending', 'completed', 'failed', 'expired');

CREATE TABLE "host_auth_pending_states" (
  "state" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL,
  "auth_request_id" text NOT NULL,
  "verifier" text NOT NULL,
  "redirect_uri" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "expires_at" timestamp NOT NULL
);

CREATE TABLE "host_browser_auth_attempts" (
  "auth_request_id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL,
  "state" text NOT NULL,
  "authorize_url" text NOT NULL,
  "redirect_uri" text NOT NULL,
  "status" "host_browser_auth_attempt_status" DEFAULT 'pending' NOT NULL,
  "auth_session_id" text,
  "account_id" text,
  "plan_type" text,
  "error" text,
  "error_description" text,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "expires_at" timestamp NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE "host_auth_sessions" (
  "auth_session_id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL,
  "access_token" text NOT NULL,
  "refresh_token" text NOT NULL,
  "id_token" text,
  "bind_token" text,
  "bind_token_expires_at" timestamp,
  "expires_at" timestamp NOT NULL,
  "account_id" text,
  "plan_type" text,
  "connection_source" text DEFAULT 'oauth-browser' NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  "revoked_at" timestamp
);

CREATE TABLE "host_auth_bindings" (
  "ai_session_id" uuid PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL,
  "auth_session_id" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  "revoked_at" timestamp
);

ALTER TABLE "host_auth_pending_states"
  ADD CONSTRAINT "host_auth_pending_states_user_id_users_clerk_id_fk"
  FOREIGN KEY ("user_id") REFERENCES "public"."users"("clerk_id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "host_browser_auth_attempts"
  ADD CONSTRAINT "host_browser_auth_attempts_user_id_users_clerk_id_fk"
  FOREIGN KEY ("user_id") REFERENCES "public"."users"("clerk_id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "host_auth_sessions"
  ADD CONSTRAINT "host_auth_sessions_user_id_users_clerk_id_fk"
  FOREIGN KEY ("user_id") REFERENCES "public"."users"("clerk_id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "host_auth_bindings"
  ADD CONSTRAINT "host_auth_bindings_ai_session_id_ai_sessions_id_fk"
  FOREIGN KEY ("ai_session_id") REFERENCES "public"."ai_sessions"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "host_auth_bindings"
  ADD CONSTRAINT "host_auth_bindings_user_id_users_clerk_id_fk"
  FOREIGN KEY ("user_id") REFERENCES "public"."users"("clerk_id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "host_auth_bindings"
  ADD CONSTRAINT "host_auth_bindings_auth_session_id_host_auth_sessions_auth_session_id_fk"
  FOREIGN KEY ("auth_session_id") REFERENCES "public"."host_auth_sessions"("auth_session_id") ON DELETE cascade ON UPDATE no action;

CREATE INDEX "host_auth_pending_states_user_idx"
  ON "host_auth_pending_states" USING btree ("user_id", "created_at");
CREATE INDEX "host_browser_auth_attempts_user_idx"
  ON "host_browser_auth_attempts" USING btree ("user_id", "updated_at");
CREATE INDEX "host_browser_auth_attempts_state_idx"
  ON "host_browser_auth_attempts" USING btree ("state");
CREATE INDEX "host_auth_sessions_user_idx"
  ON "host_auth_sessions" USING btree ("user_id", "updated_at");
CREATE INDEX "host_auth_sessions_bind_token_idx"
  ON "host_auth_sessions" USING btree ("bind_token");
CREATE INDEX "host_auth_bindings_user_idx"
  ON "host_auth_bindings" USING btree ("user_id", "updated_at");
CREATE INDEX "host_auth_bindings_auth_session_idx"
  ON "host_auth_bindings" USING btree ("auth_session_id");
