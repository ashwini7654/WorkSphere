import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { PGlite } from "@electric-sql/pglite";
export interface Query {
  query(sql: string, args?: unknown[]): Promise<{ rows: any[] }>;
}
export interface Database extends Query {
  transaction<T>(run: (tx: Query) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
export async function connect(url?: string, dir?: string): Promise<Database> {
  if (!url) {
    const db = new PGlite(dir);
    await db.waitReady;
    return {
      query: (q, a) => db.query(q, a),
      transaction: (fn) => db.transaction(fn),
      close: () => db.close(),
    };
  }
  const pool = new Pool({ connectionString: url });
  return {
    query: (q, a) => pool.query(q, a),
    close: () => pool.end(),
    async transaction(fn) {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        const r = await fn(c);
        await c.query("COMMIT");
        return r;
      } catch (e) {
        await c.query("ROLLBACK");
        throw e;
      } finally {
        c.release();
      }
    },
  };
}
export async function migrate(db: Database) {
  for (const version of [1, 2, 3, 4, 5, 6]) {
    const sql = await readFile(
      new URL(`../migrations/00${version}.sql`, import.meta.url),
      "utf8",
    );
    await db.transaction(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(40103)");
      await tx.query(
        "CREATE TABLE IF NOT EXISTS migrations(version integer PRIMARY KEY)",
      );
      if (
        (await tx.query("SELECT 1 FROM migrations WHERE version=$1", [version]))
          .rows.length
      )
        return;
      for (const statement of sql.split(";"))
        if (statement.trim()) await tx.query(statement);
      await tx.query("INSERT INTO migrations VALUES($1)", [version]);
    });
  }
}
