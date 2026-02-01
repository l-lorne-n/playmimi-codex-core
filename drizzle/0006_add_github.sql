ALTER TABLE "users" ADD COLUMN "github_token_encrypted" text;
ALTER TABLE "users" ADD COLUMN "github_token_iv" text;
ALTER TABLE "users" ADD COLUMN "github_username" text;
ALTER TABLE "projects" ADD COLUMN "github_repo" text;
ALTER TABLE "projects" ADD COLUMN "github_last_pushed_version" integer;
ALTER TABLE "projects" ADD COLUMN "github_last_pushed_at" timestamp;
