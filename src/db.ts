import pg from "pg";

export const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    // Brindlepay gives up after 5 seconds, so fail before that and let it retry.
    connectionTimeoutMillis: 2000,
    statement_timeout: 3000,
});
pool.on("error", (e) => console.error("database connection error:", e.message));

export async function transaction<T>(work: (db: pg.PoolClient) => Promise<T>): Promise<T> {
    const db = await pool.connect();
    try {
        await db.query("BEGIN");
        const result = await work(db);
        await db.query("COMMIT");
        return result;
    } catch (e) {
        await db.query("ROLLBACK").catch(() => {});
        throw e;
    } finally {
        db.release();
    }
}
