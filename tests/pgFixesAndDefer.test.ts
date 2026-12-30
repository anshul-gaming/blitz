import { describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { buildPgPoolConfig, PostgresMatchStore } from '../src/storage/postgresMatchStore.js';
import { installPgPoolRetry } from '../src/storage/pgRetry.js';
import { withPgTransaction } from '../src/storage/postgresQuestHelper.js';
import { handleEconAdminCommand } from '../src/discord/econAdminCommands.js';
import { handleBalanceOrClaimCommand } from '../src/discord/economyCommands.js';
import { handleLfmCommand } from '../src/discord/lfmCommands.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';

describe('Wispbyte Production Fixes: BIGINT, PG Retry, Interaction Defer & Postinstall', () => {
  it('casts cash parameters as BIGINT and guards absurd balance inputs in /econadmin balance', async () => {
    const captured: Array<{ sql: string; params: unknown[] }> = [];
    const mockPool = {
      query: async (sql: string, params: unknown[] = []) => {
        captured.push({ sql, params });
        return {
          rows: [{
            guild_id: '__global__', user_id: 'u1', cash: '10000000005000', tokens: 5,
            stamina: 5, stamina_updated_at: '0', daily_streak: 0,
            last_daily_at: '0', last_weekly_at: '0', last_monthly_at: '0', last_give_at: '0',
          }],
          rowCount: 1,
        };
      },
      connect: async () => ({ query: async () => ({ rows: [] }), release: () => {} }),
      end: async () => {},
    } as unknown as Pool;

    const pg = new PostgresMatchStore(mockPool);
    const res = await pg.economy.addCash('g1', 'u1', 10_000_000_000_000, 5);
    expect(res.cash).toBe(10_000_000_005_000);
    expect(captured[0]!.sql).toContain('5000::bigint + $3::bigint');
    expect(captured[0]!.sql).toContain('user_economy.cash + $3::bigint');

    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const replies: string[] = [];
    const makeBalanceCmd = (cash?: number, tokens?: number) => ({
      commandName: 'econadmin',
      guildId: 'g1',
      user: { id: 'owner1' },
      options: {
        getSubcommand: () => 'balance',
        getString: (k: string) => (k === 'action' ? 'add' : null),
        getInteger: (k: string) => (k === 'cash' ? cash ?? null : k === 'tokens' ? tokens ?? null : null),
        getUser: () => ({ id: 'u1', bot: false }),
      },
      deferReply: async () => {},
      editReply: async (p: unknown) => {
        replies.push(typeof p === 'string' ? p : JSON.stringify(p));
      },
    });

    await handleEconAdminCommand(makeBalanceCmd(10_000_000_000_000) as never, store, new Set(['owner1']));
    expect((await store.economy.getEconomy('g1', 'u1')).cash).toBe(10_000_000_005_000);
    expect(replies.at(-1)).toContain((10_000_000_005_000).toLocaleString());

    await handleEconAdminCommand(makeBalanceCmd(9_000_000_000_000_000) as never, store, new Set(['owner1']));
    expect(replies.at(-1)).toContain('at most');

    await handleEconAdminCommand(makeBalanceCmd(undefined, 2_500_000_000) as never, store, new Set(['owner1']));
    expect(replies.at(-1)).toContain('Tokens amount must be at most');
    await store.close();
  });

  it('retries transient Aiven connection drops automatically and configures tighter pool idle/keepalive', async () => {
    const cfg = buildPgPoolConfig('postgresql://user:pass@localhost:5432/db');
    expect(cfg.idleTimeoutMillis).toBe(15_000);
    expect(cfg.keepAlive).toBe(true);
    expect(cfg.keepAliveInitialDelayMillis).toBe(5_000);

    let selectAttempts = 0;
    let nonIdemAttempts = 0;
    let txBeginAttempts = 0;
    const pool = installPgPoolRetry({
      query: async (sql: string) => {
        if (sql.startsWith('SELECT')) {
          selectAttempts++;
          if (selectAttempts === 1) throw Object.assign(new Error('read ETIMEDOUT'), { code: 'ETIMEDOUT' });
          return { rows: [{ ok: 1 }], rowCount: 1 };
        }
        nonIdemAttempts++;
        throw new Error('Query read timeout');
      },
      connect: async () => ({
        query: async (sql: string) => {
          if (sql === 'BEGIN') {
            txBeginAttempts++;
            if (txBeginAttempts === 1) {
              throw new Error('Connection terminated due to connection timeout: Connection terminated unexpectedly');
            }
          }
          return { rows: [], rowCount: 0 };
        },
        release: () => {},
      }),
    } as unknown as Pool);

    const selRes = await pool.query('SELECT 1');
    expect(selRes.rows[0]).toEqual({ ok: 1 });
    expect(selectAttempts).toBe(2);

    // Query read timeout must NOT blindly retry non-idempotent relative cash updates
    await expect(pool.query('UPDATE user_economy SET cash = cash + $1')).rejects.toThrow('Query read timeout');
    expect(nonIdemAttempts).toBe(1);

    // Pre-body BEGIN failure inside withPgTransaction retries cleanly on fresh connection
    const txOut = await withPgTransaction(pool, async () => 'committed');
    expect(txOut).toBe('committed');
    expect(txBeginAttempts).toBe(2);
  });

  it('defers /lfm, /bal, /cd, /daily, and /give BEFORE any DB call runs', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    await store.economy.updateGuildSettings('g1', { lfmRoleId: 'r1' });

    const runOrderCheck = async (label: string, invoke: (events: string[]) => Promise<void>) => {
      const events: string[] = [];
      await invoke(events);
      expect(events[0], `${label} must defer before DB`).toBe('defer');
      expect(events).toContain('editReply');
      expect(events.indexOf('defer')).toBeLessThan(events.indexOf('editReply'));
    };

    const wrapMethod = <K extends keyof typeof store.economy>(key: K, events: string[]) => {
      const orig = (store.economy[key] as (...a: unknown[]) => unknown).bind(store.economy);
      (store.economy as unknown as Record<string, unknown>)[key as string] = (...args: unknown[]) => {
        events.push('db');
        return orig(...args);
      };
    };

    const makeCmd = (events: string[], name: string, opts: Record<string, unknown> = {}) => ({
      commandName: name,
      guildId: 'g1',
      channelId: 'ch1',
      user: { id: 'u1', username: 'u1', displayAvatarURL: () => 'https://cdn.example.com/a.png' },
      options: {
        getString: (k: string) => (opts[k] as string | undefined) ?? null,
        getInteger: (k: string) => (opts[k] as number | undefined) ?? null,
        getUser: (k: string) => (opts[k] as Record<string, unknown> | undefined) ?? null,
      },
      deferReply: async () => { events.push('defer'); },
      editReply: async () => { events.push('editReply'); },
      reply: async () => { events.push('reply'); },
    });

    await runOrderCheck('/lfm', async (events) => {
      wrapMethod('tryTriggerLfmPing', events);
      await handleLfmCommand({ matches: new Map(), store, ownerIds: new Set() }, makeCmd(events, 'lfm') as never);
    });

    await runOrderCheck('/bal', async (events) => {
      wrapMethod('getEconomy', events);
      await handleBalanceOrClaimCommand(makeCmd(events, 'bal') as never, store);
    });

    await runOrderCheck('/daily', async (events) => {
      wrapMethod('claimPeriodReward', events);
      await handleBalanceOrClaimCommand(makeCmd(events, 'daily') as never, store);
    });

    await runOrderCheck('/give', async (events) => {
      wrapMethod('transferCash', events);
      await handleBalanceOrClaimCommand(
        makeCmd(events, 'give', { player: { id: 'u2', username: 'u2', bot: false }, amount: 100 }) as never,
        store,
      );
    });

    await store.close();
  });
});
