import pg from "pg";

if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL before starting EnterpriseX.");
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000 });

export async function transaction(work) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
export async function one(db, sql, args = []) {
  return (await db.query(sql, args)).rows[0];
}
export async function rows(db, sql, args = []) {
  return (await db.query(sql, args)).rows;
}
