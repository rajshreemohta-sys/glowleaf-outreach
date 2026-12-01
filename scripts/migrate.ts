// Applies drizzle/*.sql to DATABASE_URL. Run: npm run db:migrate
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
  const r = await pool.query("select table_name from information_schema.tables where table_schema='public' order by 1");
  console.log("tables:", r.rows.map((x) => x.table_name).join(", "));
  await pool.end();
}
main().catch((e) => { console.error("MIGRATION FAILED:", e.message); process.exit(1); });
