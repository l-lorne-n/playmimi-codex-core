import type { NeonHttpDatabase } from 'drizzle-orm/neon-http';
import type * as PgSchema from './schema-pg';

const dialect = process.env.DB_DIALECT || 'postgresql';

function createDatabase() {
  if (dialect === 'sqlite') {
    const Database = require('better-sqlite3');
    const { drizzle } = require('drizzle-orm/better-sqlite3');
    const schema = require('./schema-sqlite');
    const sqlite = new Database(process.env.SQLITE_PATH || 'playmimi.db');
    sqlite.pragma('journal_mode = WAL');
    sqlite.pragma('foreign_keys = ON');
    return { db: drizzle(sqlite, { schema }), schema };
  } else {
    const { neon } = require('@neondatabase/serverless');
    const { drizzle } = require('drizzle-orm/neon-http');
    const schema = require('./schema-pg');
    const sqlClient = neon(process.env.DATABASE_URL!);
    return { db: drizzle(sqlClient, { schema }), schema };
  }
}

const { db: _db, schema: _schema } = createDatabase();

// Type as PG database for compile-time safety.
// SQLite driver has the same query API, so this "type lie" is safe.
export const db: NeonHttpDatabase<typeof PgSchema> = _db;

// Export table objects from the active dialect's schema
export const users = _schema.users as typeof PgSchema.users;
export const projects = _schema.projects as typeof PgSchema.projects;
export const messages = _schema.messages as typeof PgSchema.messages;
export const feedback = _schema.feedback as typeof PgSchema.feedback;
export const userRateLimits = _schema.userRateLimits as typeof PgSchema.userRateLimits;

// Re-export types (PG-inferred types, identical to SQLite-inferred types)
export type {
  User, NewUser, Project, NewProject, Message, NewMessage,
  Feedback, NewFeedback, UserRateLimit, NewUserRateLimit,
  ToolCall, StoredModelMessage,
} from './schema-pg';
