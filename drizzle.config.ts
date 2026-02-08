import { defineConfig } from 'drizzle-kit';

const dialect = process.env.DB_DIALECT || 'postgresql';

export default defineConfig(
  dialect === 'sqlite'
    ? {
        schema: './lib/db/schema-sqlite.ts',
        out: './drizzle-sqlite',
        dialect: 'sqlite',
        dbCredentials: { url: process.env.SQLITE_PATH || 'playmimi.db' },
      }
    : {
        schema: './lib/db/schema-pg.ts',
        out: './drizzle',
        dialect: 'postgresql',
        dbCredentials: { url: process.env.DATABASE_URL! },
      }
);
