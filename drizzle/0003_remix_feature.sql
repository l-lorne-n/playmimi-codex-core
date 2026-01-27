-- Add remix feature columns to projects table
ALTER TABLE "projects" ADD COLUMN "allow_remix" boolean NOT NULL DEFAULT true;
ALTER TABLE "projects" ADD COLUMN "source_project_id" uuid;
