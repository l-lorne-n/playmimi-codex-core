import { neon } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-http';
import * as schema from './schema-pg';

const sqlClient = neon(process.env.DATABASE_URL!);
export const db = drizzle(sqlClient, { schema });

// Export table objects
export const users = schema.users;
export const projects = schema.projects;
export const messages = schema.messages;
export const feedback = schema.feedback;
export const userRateLimits = schema.userRateLimits;

// Re-export types
export type {
  User, NewUser, Project, NewProject, Message, NewMessage,
  Feedback, NewFeedback, UserRateLimit, NewUserRateLimit,
  ToolCall, StoredModelMessage,
} from './schema-pg';
