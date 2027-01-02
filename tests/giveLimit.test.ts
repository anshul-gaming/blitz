import { describe, expect, it } from 'vitest';
import { getSlashCommandJson } from '../src/discord/commands.js';
import { handleBalanceOrClaimCommand } from '../src/discord/economyCommands.js';
import { handleLockCommand } from '../src/discord/lockCommands.js';
import { grantBotAccess, hasBotPermission } from '../src/discord/permissionHelper.js';
import { GIVE_COOLDOWN_MS } from '../src/storage/economyLogic.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';

function fakeEconCmd(params: {
  cmd: string;
  sub?: string;
  userId: string;
  guildId?: string;
  strings?: Record<string, string>;
  integers?: Record<string, number>;
  booleans?: Record<string, boolean>;
  users?: Record<string, { id: string; username?: string; bot?: boolean }>;
}) {
  let replyPayload: unknown = null;
  const assign = (p: unknown) => { replyPayload = p; };
  return {
    commandName: params.cmd,
    guildId: params.guildId ?? 'g_new',
    user: { id: params.userId, username: params.userId, displayName: params.userId, globalName: null, displayAvatarURL: () => '' },
    options: {
      getSubcommand: () => params.sub ?? '',
      getString: (k: string) => params.strings?.[k] ?? null,
      getInteger: (k: string) => params.integers?.[k] ?? null,
      getBoolean: (k: string) => params.booleans?.[k] ?? null,
      getUser: (k: string) => params.users?.[k] ?? null,
    },
    deferReply: async () => {},
    editReply: async (p: unknown) => assign(p),
    reply: async (p: unknown) => assign(p),
    getLastReply: () => replyPayload,
  };
}

describe('/give Transfer Limit (Default 30k ON), 10m Cooldown & /econadmin limit Authority', () => {
  it('defaults limit ON (30k) on every server, enforces 10m cooldown even when OFF, and restricts /econadmin limit toggle', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const owners = new Set(['owner1']);

    // /give is registered cleanly
    expect(getSlashCommandJson().some((c) => c.name === 'give')).toBe(true);

    // Every fresh server has Give Limit ON (30,000 max) by default
    const fresh = await store.economy.getGuildSettings('brand_new_server');
    expect(fresh.giveLimitEnabled).toBe(true);
    expect(fresh.giveLimitAmount).toBe(30_000);

    // Fund sender u1 with 100,000 BFC
    await store.economy.setEconomyBalance('g_new', 'u1', { cash: 100_000 });

    // > 30,000 blocked while default limit is ON
    const overLimit = await store.economy.transferCash('g_new', 'u1', 'u2', 30_001, 1_000_000);
    expect(overLimit.ok).toBe(false);
    expect(overLimit.error).toContain('30,000');

    // <= 30,000 succeeds
    const ok1 = await store.economy.transferCash('g_new', 'u1', 'u2', 25_000, 1_000_000);
    expect(ok1.ok).toBe(true);
    expect(ok1.senderCash).toBe(75_000);
    expect(ok1.recipientCash).toBe(30_000);

    // Second transfer within 10 minutes blocked by cooldown
    const tooSoon = await store.economy.transferCash('g_new', 'u1', 'u2', 500, 1_000_000 + GIVE_COOLDOWN_MS - 1000);
    expect(tooSoon.ok).toBe(false);
    expect(tooSoon.error).toContain('10m');

    // Non-authorized user cannot toggle /lock feature give_limit
    const denied = fakeEconCmd({ cmd: 'lock', sub: 'feature', userId: 'u99', strings: { feature: 'give_limit', state: 'unlock' } });
    await handleLockCommand(denied as never, store, owners);
    expect(String(denied.getLastReply())).toContain('Limit Managers');

    // Granted user (e.g. Duos / Adib / Lawless) gets limit authority without getting coins or full moderation
    await grantBotAccess('g_new', 'duos', 'limit', 'owner1', store);
    expect(await hasBotPermission('g_new', 'duos', 'limit', store, owners)).toBe(true);
    expect(await hasBotPermission('g_new', 'duos', 'coins', store, owners)).toBe(false);

    const toggleOff = fakeEconCmd({ cmd: 'lock', sub: 'feature', userId: 'duos', strings: { feature: 'give_limit', state: 'unlock' } });
    await handleLockCommand(toggleOff as never, store, owners);
    expect(String(toggleOff.getLastReply())).toContain('Unlocked');
    expect((await store.economy.getGuildSettings('g_new')).giveLimitEnabled).toBe(false);

    // When limit is OFF, any amount (45,000 > 30k) works after 10m cooldown — and cooldown STILL applies after!
    const tAfterCd = 1_000_000 + GIVE_COOLDOWN_MS + 1000;
    const okUnlim = await store.economy.transferCash('g_new', 'u1', 'u2', 45_000, tAfterCd);
    expect(okUnlim.ok).toBe(true);
    expect(okUnlim.senderCash).toBe(30_000);
    expect(okUnlim.recipientCash).toBe(75_000);

    const cdStillOn = await store.economy.transferCash('g_new', 'u1', 'u2', 100, tAfterCd + 5000);
    expect(cdStillOn.ok).toBe(false);
    expect(cdStillOn.error).toContain('10m');

    // /give slash command handler enforces bot/self checks and relays transfer nicely
    const giveCmd = fakeEconCmd({
      cmd: 'give', userId: 'u2', integers: { amount: 1000 }, users: { player: { id: 'u3', username: 'u3', bot: false } },
    });
    await handleBalanceOrClaimCommand(giveCmd as never, store);
    expect((await store.economy.getEconomy('g_new', 'u3')).cash).toBe(6000);

    await store.close();
  });
});
