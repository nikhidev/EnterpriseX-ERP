import { readdir, readFile } from "node:fs/promises";
import { pool, transaction } from "../api/db.mjs";
try {
  const directory = new URL("./", import.meta.url);
  const files = (await readdir(directory)).filter(file=>/^\d{3}\.sql$/.test(file)).sort();
  await transaction(async db => {
    await db.query("SELECT pg_advisory_xact_lock(27117001)");
    await db.query("CREATE TABLE IF NOT EXISTS schema_migrations(version integer PRIMARY KEY, installed_at timestamptz DEFAULT now())");
    for (const file of files) {
      const version=Number(file.slice(0,3));
      if ((await db.query("SELECT version FROM schema_migrations WHERE version=$1",[version])).rowCount) continue;
      await db.query(await readFile(new URL(file,directory),"utf8"));
      await db.query("INSERT INTO schema_migrations(version) VALUES ($1)",[version]);
    }
  });
} finally { await pool.end(); }
