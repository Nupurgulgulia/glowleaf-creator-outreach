/**
 * F1 data access. One tiny interface over two drivers:
 *   - node-postgres against Neon when DATABASE_URL is set (Vercel production and preview)
 *   - PGlite (real Postgres compiled to WASM, in-process) for tests and local dev without a database
 * Both enforce the same schema, check constraints and row locks.
 */
import { SCHEMA_SQL } from "./schema";

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  /** Runs one or more statements without parameters (schema, truncation). */
  exec(sql: string): Promise<void>;
}

export interface Db extends Queryable {
  /** Runs fn inside BEGIN/COMMIT. Rolls back and rethrows on any error. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

async function pgDb(url: string): Promise<Db> {
  const { Pool, types } = await import("pg");
  // Return bigint (count, bigserial) as JS numbers; our values are small.
  types.setTypeParser(20, (v: string) => Number(v));
  const pool = new Pool({
    connectionString: url,
    max: 3,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000, // Neon may need a few seconds to wake from scale-to-zero
  });
  return {
    query: (sql, params) => pool.query(sql, params as unknown[]) as never,
    exec: async (sql) => {
      await pool.query(sql);
    },
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const out = await fn({
          query: (s, p) => client.query(s, p as unknown[]) as never,
          exec: async (s) => {
            await client.query(s);
          },
        });
        await client.query("COMMIT");
        return out;
      } catch (e) {
        await client.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

export async function createPgliteDb(): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const pg = new PGlite();
  type Runner = { query: (s: string, p?: unknown[]) => Promise<{ rows: unknown[] }>; exec: (s: string) => Promise<unknown> };
  const q = (runner: Runner): Queryable => ({
    query: (sql, params) => runner.query(sql, params ?? []) as never,
    exec: async (sql) => {
      await runner.exec(sql);
    },
  });
  return {
    ...q(pg),
    tx: (fn) => pg.transaction((t) => fn(q(t))),
    close: () => pg.close(),
  };
}

let dbPromise: Promise<Db> | null = null;
let schemaReady: Promise<void> | null = null;

async function ensureSchema(db: Db): Promise<void> {
  await db.tx(async (q) => {
    // Serialise concurrent cold starts so CREATE ... IF NOT EXISTS never races.
    await q.query("SELECT pg_advisory_xact_lock(727274)");
    await q.exec(SCHEMA_SQL);
  });
}

/** Returns the shared database, creating tables on first use. */
export async function getDb(): Promise<Db> {
  if (!dbPromise) {
    const url = process.env.DATABASE_URL;
    dbPromise = url ? pgDb(url) : createPgliteDb();
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  const db = await dbPromise;
  if (!schemaReady) {
    schemaReady = ensureSchema(db);
    schemaReady.catch(() => {
      schemaReady = null;
    });
  }
  await schemaReady;
  return db;
}

let testDb: Db | null = null;

/** Tests: one in-memory database per test file (PGlite takes seconds to boot), emptied before each test. */
export async function useFreshTestDb(): Promise<Db> {
  if (!testDb) {
    testDb = await createPgliteDb();
    dbPromise = Promise.resolve(testDb);
    schemaReady = null;
  }
  const db = await getDb();
  await db.exec("TRUNCATE runs, creators, invitations, messages, timers, events, mail_accounts RESTART IDENTITY CASCADE");
  return db;
}
