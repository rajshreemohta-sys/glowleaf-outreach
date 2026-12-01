// Postgres via node-postgres (pg) Pool, not Neon's HTTP driver: we need interactive
// transactions with SELECT ... FOR UPDATE row locks (R15), which the HTTP driver can't do.
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type DB = NodePgDatabase<typeof schema>;
/** A database handle or an open transaction. */
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0] | DB;

const g = globalThis as unknown as { __pool?: Pool; __db?: DB };

export function db(): DB {
  if (!g.__db) {
    if (!process.env.DATABASE_URL) throw new Error("Missing env var DATABASE_URL");
    g.__pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
    g.__db = drizzle(g.__pool, { schema });
  }
  return g.__db;
}

export { schema };
