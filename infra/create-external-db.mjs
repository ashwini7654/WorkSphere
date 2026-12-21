import { createRequire } from "node:module";

// Load pg from workspace dependencies without modifying any existing DB.
const require = createRequire(import.meta.url);
const { Client } = require("pg");

const host = process.env.EXTERNAL_DB_HOST;
const port = Number(process.env.EXTERNAL_DB_PORT ?? "5432");
const user = process.env.EXTERNAL_DB_USER;
const password = process.env.EXTERNAL_DB_PASSWORD;
const targetDb = process.env.EXTERNAL_DB_NAME ?? "worksphere";

if (!host || !user || !password || password === "REPLACE_WITH_YOUR_DB_PASSWORD") {
  console.error(
    "Set EXTERNAL_DB_HOST, EXTERNAL_DB_USER, and a real EXTERNAL_DB_PASSWORD in .env.local first.",
  );
  process.exit(1);
}

if (!/^[a-z][a-z0-9_]{0,62}$/.test(targetDb)) {
  console.error(`Unsafe database name: ${targetDb}`);
  process.exit(1);
}

const client = new Client({
  host,
  port,
  user,
  password,
  database: "postgres",
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 10000,
});

try {
  await client.connect();
  const existing = await client.query(
    "SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname",
  );
  const names = existing.rows.map((r) => r.datname);
  console.log("Existing databases (untouched):", names.join(", "));

  if (names.includes(targetDb)) {
    console.log(`Database "${targetDb}" already exists. No changes made.`);
  } else {
    await client.query(`CREATE DATABASE ${targetDb}`);
    console.log(`Created separate database "${targetDb}" successfully.`);
  }
} finally {
  await client.end().catch(() => {});
}
