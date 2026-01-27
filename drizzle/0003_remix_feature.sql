-- Add remix feature columns to projects table
ALTER TABLE "projects" ADD COLUMN "allow_remix" boolean NOT NULL DEFAULT true;
ALTER TABLE "projects" ADD COLUMN "source_project_id" uuid;
-- Add published version for version locking
ALTER TABLE "projects" ADD COLUMN "published_version" integer;