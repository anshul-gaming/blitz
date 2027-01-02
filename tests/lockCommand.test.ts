import { describe, expect, it } from 'vitest';
import { ArcadeDuelController } from '../src/discord/arcadeDuelController.js';
import { getSlashCommandJson } from '../src/discord/commands.js';
import { handleBalanceOrClaimCommand } from '../src/discord/economyCommands.js';
import { handleFantasyCommand } from '../src/discord/fantasyCommands.js';
import { checkLockAccess, getLockState, handleLockCommand, setLockState } from '../src/discord/lockCommands.js';
import { MinigameCoordinator } from '../src/discord/minigameCommands.js';
import { PenaltyDuelController } from '../src/discord/penaltyDuelController.js';
import { handleVoteCommand } from '../src/discord/topggCommands.js';
import { OFFICIAL_TEST_GUILD_ID } from '../src/engine/constants.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';

function mockInteraction(params: {
  cmd: string;
  sub?: string;
  userId: string;
  guildId?: string;
  channelId?: string;
  strings?: Record<string, string>;
  integers?: Record<string, number>;
  users?: Record<string, { id: string; username: string; displayName?: string; bot: boolean; displayAvatarURL?: () => string }>;
}) {
  let lastReply: unknown = null;
  const assign = (p: unknown) => { lastReply = p; };
  return {
    commandName: params.cmd,
    guildId: params.guildId ?? 'g_ext',
    channelId: params.channelId ?? 'ch1',
    client: { user: { id: '1586304512287707168' } },
    user: { id: params.userId, username: params.userId, displayName: params.userId, globalName: null, displayAvatarURL: () => '' },
    options: {
      getSubcommand: () => params.sub ?? '',
      getString: (k: string) => params.strings?.[k] ?? null,
      getInteger: (k: string) => params.integers?.[k] ?? null,
      getUser: (k: string) => params.users?.[k] ?? null,
    },
    deferred: false,
    replied: false,
    deferReply: async () => {},
    reply: async (p: unknown) => assign(p),
    editReply: async (p: unknown) => assign(p),
    fetchReply: async () => ({ id: 'msg1' }),
    getLastReply: () => lastReply,
  };
}

describe('Unified /lock Command (lock / unlock / test on Official Server 1586305180650053645)', () => {
  it('consolidates lock subcommands and removes legacy duplicate lock options', () => {
    const cmds = getSlashCommandJson();
    const lockCmd = cmds.find((c) => c.name === 'lock');
    expect(lockCmd?.options?.map((o) => o.name)).toEqual(['mode', 'feature', 'status']);

    const econAdmin = cmds.find((c) => c.name === 'econadmin');
    expect(econAdmin?.options?.map((o) => o.name)).not.toContain('fivevfive');
    expect(econAdmin?.options?.map((o) => o.name)).not.toContain('limit');

    const voteAdmin = cmds.find((c) => c.name === 'voteadmin');
    expect(voteAdmin?.options?.map((o) => o.name)).toEqual(['status', 'config', 'test_claim']);

    const fantasy = cmds.find((c) => c.name === 'fantasy');
    expect(fantasy?.options?.map((o) => o.name)).toEqual(['create', 'myteam', 'leaderboard']);
  });

  it('enforces lock, unlock, and test states (strictly allowing test only in 1586305180650053645)', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const owners = new Set(['owner1']);
    const opp = { id: 'u2', username: 'u2', displayName: 'U2', bot: false, displayAvatarURL: () => '' };

    // Initial defaults: pen=unlock, arcade=test, 1v1=test, 5v5/vote/fantasy/give_limit=lock
    expect(await getLockState(store, 'g_ext', 'pen')).toBe('unlock');
    expect(await getLockState(store, 'g_ext', 'arcade')).toBe('test');
    expect(await getLockState(store, 'g_ext', '1v1')).toBe('test');
    expect(await getLockState(store, 'g_ext', '5v5')).toBe('lock');

    const hostBase = {
      matches: new Map(), store, ownerIds: owners,
      enqueue: async (_c: string, w: () => Promise<void>) => w(),
      getSendableChannel: async () => null,
      scheduleTimersForMatch: () => {},
    };
    const penaltyDuels = new PenaltyDuelController(hostBase as never);
    const arcadeDuels = new ArcadeDuelController(hostBase as never);
    const minigames = new MinigameCoordinator({ ...hostBase, penaltyDuels, arcadeDuels } as never);

    // 1. Arcade defaults to TEST: blocked in external guild, allowed in 1586305180650053645
    const extArc = mockInteraction({ cmd: 'minigame', sub: 'arcade', userId: 'u1', guildId: 'g_ext', users: { opponent: opp } });
    await minigames.handleSlashCommand(extArc as never);
    expect(String((extArc.getLastReply() as { content: string }).content)).toContain('Testing Mode');

    const testArc = mockInteraction({ cmd: 'minigame', sub: 'arcade', userId: 'u1', guildId: OFFICIAL_TEST_GUILD_ID, channelId: 'ch_test', users: { opponent: opp } });
    await minigames.handleSlashCommand(testArc as never);
    expect(arcadeDuels.activeDuels.has('ch_test')).toBe(true);
    arcadeDuels.clearAllTimers();

    // 2. Owner locks pen -> blocks /penalty AND unlocking restores it; test mode allows only test server
    const lockPen = mockInteraction({ cmd: 'lock', sub: 'mode', userId: 'owner1', strings: { mode: 'pen', state: 'lock' } });
    await handleLockCommand(lockPen as never, store, owners);
    expect(String(lockPen.getLastReply())).toContain('Locked');

    const penDenied = mockInteraction({ cmd: 'penalty', userId: 'u1', guildId: OFFICIAL_TEST_GUILD_ID, users: { opponent: opp } });
    await penaltyDuels.handleSlashCommand(penDenied as never);
    expect(String((penDenied.getLastReply() as { content: string }).content)).toContain('currently locked');

    // 3. Test mode for 5v5, vote, fantasy & give_limit
    await setLockState(store, OFFICIAL_TEST_GUILD_ID, '5v5', 'test', 'owner1');
    expect((await checkLockAccess(store, OFFICIAL_TEST_GUILD_ID, '5v5')).allowed).toBe(true);
    expect((await checkLockAccess(store, 'g_ext', '5v5')).allowed).toBe(false);

    await handleLockCommand(mockInteraction({ cmd: 'lock', sub: 'feature', userId: 'owner1', strings: { feature: 'vote', state: 'test' } }) as never, store, owners);
    const voteExt = mockInteraction({ cmd: 'vote', userId: 'u1', guildId: 'g_ext' });
    await handleVoteCommand(voteExt as never, store);
    expect((voteExt.getLastReply() as { embeds: Array<{ toJSON(): { title?: string } }> }).embeds[0]?.toJSON().title).toContain('Testing Mode');
    const voteTest = mockInteraction({ cmd: 'vote', userId: 'u1', guildId: OFFICIAL_TEST_GUILD_ID, strings: { action: 'status' } });
    await handleVoteCommand(voteTest as never, store);
    expect((voteTest.getLastReply() as { embeds: Array<{ toJSON(): { title?: string } }> }).embeds[0]?.toJSON().title).toContain('Vote for Blitz Football');

    await handleLockCommand(mockInteraction({ cmd: 'lock', sub: 'feature', userId: 'owner1', strings: { feature: 'fantasy', state: 'test' } }) as never, store, owners);
    const fanExt = mockInteraction({
      cmd: 'fantasy', sub: 'create', userId: 'u1', guildId: 'g_ext', strings: { name: 'FC' },
      users: { player1: opp, player2: { id: 'u3', username: 'u3', bot: false }, player3: { id: 'u4', username: 'u4', bot: false } },
    });
    await handleFantasyCommand(fanExt as never, store, owners);
    expect(String((fanExt.getLastReply() as { content: string }).content)).toContain('Testing Mode');

    // give_limit in TEST allows > 30k inside 1586305180650053645 while capping external guilds
    await store.economy.setEconomyBalance('g_ext', 'u1', { cash: 100_000 });
    await handleLockCommand(mockInteraction({ cmd: 'lock', sub: 'feature', userId: 'owner1', strings: { feature: 'give_limit', state: 'test' } }) as never, store, owners);
    const giveExt = mockInteraction({ cmd: 'give', userId: 'u1', guildId: 'g_ext', integers: { amount: 40_000 }, users: { player: opp } });
    await handleBalanceOrClaimCommand(giveExt as never, store);
    expect(String((giveExt.getLastReply() as { content: string }).content)).toContain('30,000');

    const giveTest = mockInteraction({ cmd: 'give', userId: 'u1', guildId: OFFICIAL_TEST_GUILD_ID, integers: { amount: 40_000 }, users: { player: opp } });
    await handleBalanceOrClaimCommand(giveTest as never, store);
    expect((await store.economy.getEconomy(OFFICIAL_TEST_GUILD_ID, 'u1')).cash).toBe(60_000);

    // 4. /lock status reports all 7 modes/features
    const statusReq = mockInteraction({ cmd: 'lock', sub: 'status', userId: 'owner1' });
    await handleLockCommand(statusReq as never, store, owners);
    const statusJson = (statusReq.getLastReply() as { embeds: Array<{ toJSON(): { fields?: Array<{ value: string }> } }> }).embeds[0]!.toJSON();
    const body = statusJson.fields?.map((f) => f.value).join('\n') ?? '';
    expect(body).toContain('Penalty 1v1');
    expect(body).toContain('Arcade 1v1');
    expect(body).toContain('1v1 Full Match');
    expect(body).toContain('5v5 Match Mode');
    expect(body).toContain('Top.gg Voting');
    expect(body).toContain('Fantasy League');
    expect(body).toContain('/give Transfer Cap');

    await store.close();
  });
});
