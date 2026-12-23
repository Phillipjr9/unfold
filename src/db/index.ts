import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

const globalForDb = globalThis as typeof globalThis & {
  __arenaNextJsPostgresqlPool?: Pool;
};

type Database = ReturnType<typeof drizzle>;

let database: Database | undefined;

/** DATABASE_URL, or the POSTGRES_URL that Vercel's Supabase connection provides. */
const address = () => process.env.DATABASE_URL || process.env.POSTGRES_URL;

export const hasDatabase = () => Boolean(address());

/**
 * pg reads sslmode=require as "verify the certificate", which Supabase's pooler
 * fails; the flag restores the usual Postgres meaning, "encrypt".
 */
function connectionString(): string {
  const url = address();
  if (!url) {
    throw new Error("DATABASE_URL or POSTGRES_URL is required");
  }
  return url.includes("sslmode=require") && !url.includes("uselibpqcompat")
    ? `${url}&uselibpqcompat=true`
    : url;
}

export function getDb(): Database {
  if (!globalForDb.__arenaNextJsPostgresqlPool) {
    globalForDb.__arenaNextJsPostgresqlPool = new Pool({
      connectionString: connectionString(),
    });
  }

  database ??= drizzle(globalForDb.__arenaNextJsPostgresqlPool);
  return database;
}

export const db = new Proxy({} as Database, {
  get(_target, property) {
    const target = getDb();
    const value = Reflect.get(target, property, target);
    return typeof value === "function" ? value.bind(target) : value;
  },
});
