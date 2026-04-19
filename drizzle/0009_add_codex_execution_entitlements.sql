CREATE TYPE "public"."codex_execution_entitlement_status" AS ENUM('active', 'revoked');

CREATE TABLE "codex_execution_entitlements" (
  "user_id" text PRIMARY KEY NOT NULL,
  "status" "codex_execution_entitlement_status" DEFAULT 'active' NOT NULL,
  "connection_source" text DEFAULT 'manual' NOT NULL,
  "external_account_id" text,
  "account_label" text,
  "entitled_at" timestamp DEFAULT now() NOT NULL,
  "last_checked_at" timestamp DEFAULT now() NOT NULL,
  "revoked_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

ALTER TABLE "codex_execution_entitlements"
  ADD CONSTRAINT "codex_execution_entitlements_user_id_users_clerk_id_fk"
  FOREIGN KEY ("user_id") REFERENCES "public"."users"("clerk_id") ON DELETE cascade ON UPDATE no action;

CREATE INDEX "codex_execution_entitlements_status_idx"
  ON "codex_execution_entitlements" USING btree ("status", "updated_at");
