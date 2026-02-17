ALTER TABLE "users"
ADD COLUMN "custom_model_profiles" json;

ALTER TABLE "projects"
ADD COLUMN "context_summary" text,
ADD COLUMN "context_summary_cutoff_at" timestamp,
ADD COLUMN "context_summary_updated_at" timestamp,
ADD COLUMN "context_compaction_count" integer DEFAULT 0 NOT NULL;
