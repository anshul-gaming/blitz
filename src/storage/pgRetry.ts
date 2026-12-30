import type { Pool, PoolClient, QueryConfig, QueryResult, QueryResultRow } from 'pg';

const RETRY_INSTALLED = Symbol('blitzPgRetryInstalled');
const TRANSIENT_CODES = new Set([
  'ETIMEDOUT', 'ECONNRESET', 'EPIPE', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH',
  '57P01', '57P02', '57P03', '08000', '08001', '08003', '08004', '08006',
]);
const TRANSIENT_RE =
  /Connection terminated|Query read timeout|timeout exceeded when trying to connect|ETIMEDOUT|ECONNRESET|EPIPE|Client has encountered a connection error|socket hang up/i;
const PRE_EXEC_RE =
  /Connection terminated due to connection timeout|timeout exceeded when trying to connect|ECONNREFUSED|ENOTFOUND|EAI_AGAIN/i;
const IDEMPOTENT_SQL_RE =
  /^\s*(SELECT\b|WITH\b|DELETE\b|INSERT\s+INTO\s+active_matches\b)|ON\s+CONFLICT(?:\s*\([^)]*\))?\s+DO\s+NOTHING\b/is;

function extractSqlText(queryOrText: string | QueryConfig<unknown[]>): string {
  return typeof queryOrText === 'string' ? queryOrText : (queryOrText.text ?? '');
}

/** True when a PostgreSQL error represents a transient network, idle socket, or handshake drop. */
export function isTransientPgError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown; cause?: { code?: unknown; message?: unknown } };
  const code = typeof e.code === 'string' ? e.code : typeof e.cause?.code === 'string' ? e.cause.code : '';
  if (TRANSIENT_CODES.has(code)) return true;
  const msg = `${typeof e.message === 'string' ? e.message : ''} ${typeof e.cause?.message === 'string' ? e.cause.message : ''}`;
  return TRANSIENT_RE.test(msg);
}

/** True when retrying a transient query failure cannot duplicate side effects. */
export function canRetryPgQuery(sql: string, err: unknown): boolean {
  if (!isTransientPgError(err)) return false;
  const e = err as { code?: unknown; message?: unknown; cause?: { code?: unknown; message?: unknown } };
  const code = typeof e.code === 'string' ? e.code : typeof e.cause?.code === 'string' ? e.cause.code : '';
  const msg = `${typeof e.message === 'string' ? e.message : ''} ${typeof e.cause?.message === 'string' ? e.cause.message : ''}`;
  if (PRE_EXEC_RE.test(msg) || code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === '08001' || code === '08004' || code.startsWith('57P0')) {
    return true;
  }
  return IDEMPOTENT_SQL_RE.test(sql);
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Retry transient connect/query failures on a pg.Pool without changing pool contracts or mocks. */
export function installPgPoolRetry(pool: Pool): Pool {
  const flagged = pool as Pool & { [RETRY_INSTALLED]?: boolean };
  if (flagged[RETRY_INSTALLED]) return pool;
  flagged[RETRY_INSTALLED] = true;

  const origQuery = pool.query.bind(pool) as (...args: unknown[]) => unknown;
  const origConnect = typeof pool.connect === 'function' ? pool.connect.bind(pool) : null;

  (pool as unknown as { query: (...args: unknown[]) => unknown }).query = (...args: unknown[]) => {
    const hasCallback = args.some((a) => typeof a === 'function');
    if (hasCallback) return origQuery(...args);
    const sql = extractSqlText(args[0] as string | QueryConfig<unknown[]>);
    return (async (): Promise<QueryResult<QueryResultRow>> => {
      for (let attempt = 0; ; attempt++) {
        try {
          return (await origQuery(...args)) as QueryResult<QueryResultRow>;
        } catch (err) {
          if (attempt >= 2 || !canRetryPgQuery(sql, err)) throw err;
          await wait(150 * (attempt + 1));
        }
      }
    })();
  };

  if (origConnect) {
    (pool as unknown as { connect: (...args: unknown[]) => unknown }).connect = (...args: unknown[]) => {
      if (typeof args[0] === 'function') return (origConnect as (...a: unknown[]) => unknown)(...args);
      return (async (): Promise<PoolClient> => {
        for (let attempt = 0; ; attempt++) {
          try {
            return (await (origConnect as () => Promise<PoolClient>)()) as PoolClient;
          } catch (err) {
            if (attempt >= 2 || !isTransientPgError(err)) throw err;
            await wait(150 * (attempt + 1));
          }
        }
      })();
    };
  }

  return pool;
}
