/**
 * F1 data access. One tiny interface over two drivers:
 *   - node-postgres against Neon when DATABASE_URL is set (Vercel production and preview)
 *   - PGlite (real Postgres compiled to WASM, in-process) for tests and local dev without a database
 * Both enforce the same schema, check constraints and row locks.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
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

/**
 * While a transaction is open, every query made by the same call chain (including helpers that call getDb() themselves,
 * such as the Gmail account lookup during a send) runs on that transaction's connection. Asking the pool for a second
 * connection from inside a transaction exhausts the pool under parallel sends and stalls the whole app.
 */
function joinOpenTx(base: Db): Db {
  const open = new AsyncLocalStorage<Queryable>();
  return {
    query: <T>(sql: string, params?: unknown[]) => (open.getStore() ?? base).query<T>(sql, params),
    exec: (sql) => (open.getStore() ?? base).exec(sql),
    tx: <T>(fn: (q: Queryable) => Promise<T>) => {
      const current = open.getStore();
      return current ? fn(current) : base.tx((q) => open.run(q, () => fn(q)));
    },
    close: () => base.close(),
  };
}

/**
 * node-postgres treats sslmode=require/prefer/verify-ca as verify-full and prints a deprecation warning on every cold
 * start. Ask for verify-full explicitly: the same behaviour (certificate and host checked), without the warning.
 */
export function explicitSsl(url: string): string {
  return url.replace(/([?&])sslmode=(require|prefer|verify-ca)(?=&|$)/, "$1sslmode=verify-full");
}

async function pgDb(url: string): Promise<Db> {
  const { Pool, types } = await import("pg");
  // Return bigint (count, bigserial) as JS numbers; our values are small.
  types.setTypeParser(20, (v: string) => Number(v));
  const pool = new Pool({
    connectionString: explicitSsl(url),
    max: 10,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000, // Neon may need a few seconds to wake from scale-to-zero
  });
  return joinOpenTx({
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
  });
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
  return joinOpenTx({
    ...q(pg),
    tx: (fn) => pg.transaction((t) => fn(q(t))),
    close: () => pg.close(),
  });
}

let dbPromise: Promise<Db> | null = null;
let schemaReady: Promise<void> | null = null;

const SCHEMA_HASH = createHash("sha256").update(SCHEMA_SQL).digest("hex");

/**
 * Runs the schema only when it changed. The ALTER TABLE statements take exclusive locks, so running them on every
 * cold start deadlocked against runs that were already in progress.
 */
async function ensureSchema(db: Db): Promise<void> {
  const current = async (q: Queryable) => {
    const exists = await q.query<{ t: string | null }>("SELECT to_regclass('schema_meta')::text AS t");
    if (!exists.rows[0]?.t) return false;
    return (await q.query<{ hash: string }>("SELECT hash FROM schema_meta WHERE id = 1")).rows[0]?.hash === SCHEMA_HASH;
  };
  if (await current(db)) return;
  await db.tx(async (q) => {
    // Serialise concurrent cold starts so CREATE ... IF NOT EXISTS never races.
    await q.query("SELECT pg_advisory_xact_lock(727274)");
    if (await current(q)) return;
    await q.exec(SCHEMA_SQL);
    await q.exec("CREATE TABLE IF NOT EXISTS schema_meta (id integer PRIMARY KEY, hash text NOT NULL)");
    await q.query("INSERT INTO schema_meta (id, hash) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET hash = EXCLUDED.hash", [SCHEMA_HASH]);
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
