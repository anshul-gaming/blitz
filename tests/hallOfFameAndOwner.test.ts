import { PermissionsBitField } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { handleHallOfFameCommand } from '../src/discord/hallOfFameCommands.js';
import {
  buildPlayerHallOfFameEvents,
  capturePreMatchSnapshots,
  resolveHallOfFameChannel,
} from '../src/discord/hallOfFameService.js';
import { GLOBAL_ASSET_GUILD_ID } from '../src/discord/gifHelper.js';
import { buildForfeitNoticePayload, getOptionalImage } from '../src/discord/imageHelper.js';
import { handleButtonInteraction, type ControllerContext } from '../src/discord/interactionHandlers.js';
import { executeMatchCommand } from '../src/discord/matchCommands.js';
import { applyPostMatchEconomyAndRewards, hasMatchAdminPower } from '../src/discord/matchPostEffects.js';
import { DEFAULT_GIF_URLS } from '../src/engine/defaultGifs.js';
import { selectTournamentSetup } from '../src/engine/matchVisibility.js';
import {
  changeCaptain,
  changeHost,
  changeTeamName,
  chooseTossOption,
  createMatch,
  joinMatch,
  performToss,
  requestSubstitution,
  setFormation5v5,
  startMatch,
  swapPlayers,
} from '../src/engine/stateMachine.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import type { CareerStatsRow } from '../src/storage/types.js';
import { createFullMatch, makeUser } from './helpers.js';

function emptyRow(userId: string): CareerStatsRow {
  return {
    userId, guildId: 'g1', username: userId, matchesPlayed: 0, wins: 0, draws: 0, losses: 0,
    goals: 0, assists: 0, shotsTaken: 0, successfulDribbles: 0, passesCompleted: 0,
    possessionWon: 0, possessionLost: 0, saves: 0, interceptions: 0, tacklesWon: 0,
    foulsCommitted: 0, foulsEarned: 0, impactPoints: 0, rankPoints: 0, tournamentRankPoints: 0,
    mvps: 0, penaltiesWon: 0, penaltiesLost: 0, penaltyGoals: 0, penaltySaves: 0,
    tournamentMatches: 0, tournamentGoals: 0, tournamentAssists: 0, tournamentSaves: 0,
  };
}

describe('Bot Owner Override, /toss & /yeet Media, and #hall-of-fame', () => {
  it('grants Bot Owner full override power across substitutions, captain/host changes, toss, start, and tournament setup', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const owners = new Set(['owner99']);
    expect(await hasMatchAdminPower('g1', 'owner99', new PermissionsBitField(), store, owners)).toBe(true);
    expect(await hasMatchAdminPower('g1', 'random', new PermissionsBitField(), store, owners)).toBe(false);

    const m = createFullMatch('u1');
    m.matchType = 'Tournament';
    m.tournamentKind = 'pending';

    // Non-owner cannot override host/captain actions, Bot Owner can
    expect(selectTournamentSetup(m, 'random', { kind: 'official', tournamentName: 'Cup' }).ok).toBe(false);
    expect(selectTournamentSetup(m, 'owner99', { kind: 'official', tournamentName: 'Cup' }, true).ok).toBe(true);

    expect(performToss(m, 'random', () => 0.1).ok).toBe(false);
    expect(performToss(m, 'owner99', () => 0.1, true).ok).toBe(true);
    expect(chooseTossOption(m, 'u4', 'CENTRE').ok).toBe(false); // Team 1 won
    expect(chooseTossOption(m, 'owner99', 'CENTRE', true).ok).toBe(true);

    expect(changeCaptain(m, 'random', 2, 'MID').ok).toBe(false);
    expect(changeCaptain(m, 'owner99', 2, 'MID', true).ok).toBe(true);
    expect(m.teams[2].captainPosition).toBe('MID');

    expect(changeTeamName(m, 'random', 2, 'Legends FC').ok).toBe(false);
    expect(changeTeamName(m, 'owner99', 2, 'Legends FC', true).ok).toBe(true);
    expect(m.teams[2].name).toBe('Legends FC');

    expect(swapPlayers(m, 'random', 1, 6).ok).toBe(false);
    expect(swapPlayers(m, 'owner99', 2, 5, true).ok).toBe(true);
    expect(m.slots[2]?.userId).toBe('u5');

    // Bot Owner sub requires team/slot if Owner isn't captain, and works on either team once provided
    expect(requestSubstitution(m, 'owner99', 'MID', makeUser('u8'), undefined, Date.now(), true).ok).toBe(false);
    const subTeam2 = requestSubstitution(m, 'owner99', 'ATK', makeUser('u8'), undefined, Date.now(), true, 2);
    expect(subTeam2.ok).toBe(true);
    expect(m.pendingSubs?.[2]?.team).toBe(2);

    expect(startMatch(m, 'random').ok).toBe(false);
    expect(startMatch(m, 'owner99', Date.now(), true).ok).toBe(true);
    expect(changeHost(m, 'owner99', makeUser('u2'), true).ok).toBe(true);
    expect(m.hostId).toBe('u2');

    const m5 = createMatch({ id: 'm5', guildId: 'g1', channelId: 'c5', hostId: 'u1', teamSize: '5v5' });
    for (let i = 1; i <= 10; i++) joinMatch(m5, makeUser(`p${i}`));
    expect(setFormation5v5(m5, 'random', '2-1-2').ok).toBe(false);
    expect(setFormation5v5(m5, 'owner99', '2-1-2', true).ok).toBe(true);
    await store.close();
  });

  it('resolves __global__ /toss GIFs, falls back for /yeet, and posts yeet_yes last in the channel', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const globalToss = 'https://cdn.example.com/global-toss.gif';
    await store.setGif(GLOBAL_ASSET_GUILD_ID, 'toss', globalToss, 'owner99');
    await store.setImage(GLOBAL_ASSET_GUILD_ID, 'vs_cover', 'https://cdn.example.com/global-vs.png', 'owner99');

    expect(await getOptionalImage(store, 'g_blitz', 'vs_cover')).toBe('https://cdn.example.com/global-vs.png');
    expect((await buildForfeitNoticePayload(store, 'g_blitz', 'Yeeted')).embeds[0]?.toJSON().image?.url).toBe(DEFAULT_GIF_URLS.yeet);

    const m = createFullMatch('u1');
    const matches = new Map([[m.channelId, m]]);
    const channelSent: unknown[] = [];
    const ctx: ControllerContext = {
      matches,
      store,
      config: { HALFTIME_SECONDS: 120 } as never,
      ownerIds: new Set(['owner99']),
      enqueue: async (_c, w) => { await w(); },
      saveMatchState: async (match) => {
        if (match.status === 'YEETED') matches.delete(match.channelId);
      },
      scheduleTimersForMatch: () => {},
      persistAndReschedule: async (match) => {
        if (match.status === 'YEETED') matches.delete(match.channelId);
      },
      getSendableChannel: async () => ({ send: async (p: unknown) => { channelSent.push(p); return { id: 'last1' }; } }) as never,
    };

    let tossReply: { embeds?: Array<{ toJSON(): { image?: { url?: string } } }> } | null = null;
    await executeMatchCommand(ctx, {
      guildId: 'g_blitz',
      channelId: m.channelId,
      commandName: 'toss',
      deferred: false,
      replied: false,
      user: { id: 'owner99', username: 'owner', displayName: 'Owner', displayAvatarURL: () => null },
      options: { getUser: () => null },
      reply: async (p: unknown) => { tossReply = p as never; },
      deferReply: async () => {},
      editReply: async (p: unknown) => { tossReply = p as never; },
    } as never);
    expect(tossReply!.embeds?.[0]?.toJSON().image?.url).toBe(globalToss);

    let confirmEdit: { content?: string; embeds?: unknown[]; components?: unknown[] } | null = null;
    await handleButtonInteraction(ctx, {
      guildId: 'g_blitz',
      channelId: m.channelId,
      customId: `blitz:${m.id}:yeet_yes`,
      user: { id: 'owner99' },
      memberPermissions: new PermissionsBitField(),
      deferUpdate: async () => {},
      editReply: async (p: unknown) => { confirmEdit = p as never; },
      followUp: async () => {},
      reply: async () => {},
    } as never);
    expect(confirmEdit?.components).toEqual([]);
    expect(confirmEdit?.embeds).toEqual([]);
    expect(channelSent).toHaveLength(1);
    const finalMsg = channelSent[0] as { content: string; embeds: Array<{ toJSON(): { title?: string; image?: { url?: string } } }> };
    expect(finalMsg.content).toBe('');
    expect(finalMsg.embeds[0]?.toJSON().title).toContain('Match cancelled');
    expect(finalMsg.embeds[0]?.toJSON().image?.url).toBe(DEFAULT_GIF_URLS.yeet);
    await store.close();
  });

  it('publishes milestone/secret achievement unlocks & rank promotions to #hall-of-fame', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const beforeStats = { ...emptyRow('u1'), goals: 98, rankPoints: 196, tournamentRankPoints: 15 };
    const afterStats = { ...emptyRow('u1'), goals: 101, rankPoints: 204, tournamentRankPoints: 23, matchesPlayed: 1, wins: 1 };
    const evs = buildPlayerHallOfFameEvents({
      userId: 'u1',
      beforeStats,
      afterStats,
      beforeBadgeIds: ['owner'],
      newSecretBadgeIds: ['hattrick_hero'],
    });
    expect(evs.map((e) => e.line)).toEqual([
      '🎉 <@u1> just completed <:bf_goals_100:1586412191928811583> **100 Goals** achievement!',
      '🎉 <@u1> just completed <:bf_hattrick_hero:1587201997243814039> **Hat-Trick Hero** achievement!',
      expect.stringContaining('promoted to a new rank: '),
      expect.stringContaining('promoted to a new Champions rank: '),
    ]);
    expect(evs[2]?.line).toContain('**Silver!**');
    expect(evs[3]?.line).toContain('**Silver!**');

    // Auto-detects #hall-of-fame channel when unset, and respects /halloffame overrides
    const hofSent: Array<{ content: string; allowedMentions?: { users: string[] } }> = [];
    const fakeGuild = {
      channels: {
        cache: new Map([
          ['ch_gen', { id: 'ch_gen', name: 'general', isTextBased: () => true, isThread: () => false, send: vi.fn() }],
          ['1586754374187614419', {
            id: '1586754374187614419',
            name: '「🏅」hall-of-fame',
            isTextBased: () => true,
            isThread: () => false,
            send: vi.fn(async (p: { content: string; allowedMentions?: { users: string[] } }) => { hofSent.push(p); }),
          }],
        ]),
      },
    };
    const autoCh = await resolveHallOfFameChannel(fakeGuild as never, store, 'g1');
    expect(autoCh?.id).toBe('1586754374187614419');

    const m = createFullMatch('u1');
    m.teams[1].score = 3;
    m.teams[2].score = 0;
    m.stats.u1!.goals = 3;
    const snapshots = await capturePreMatchSnapshots(store, m);
    await store.recordCompletedMatch(m);
    const matchChannel = { guild: fakeGuild, send: vi.fn(async () => {}) };
    await applyPostMatchEconomyAndRewards(store, matchChannel as never, m, snapshots);
    expect(hofSent.some((msg) => msg.content.includes('<:bf_hattrick_hero:1587201997243814039> **Hat-Trick Hero** achievement!'))).toBe(true);
    expect(hofSent[0]?.allowedMentions?.users).toContain('u1');

    // /halloffame set_channel + status + clear_channel
    let lastHofReply = '';
    await handleHallOfFameCommand({
      guildId: 'g1',
      guild: fakeGuild,
      user: { id: 'owner1' },
      memberPermissions: new PermissionsBitField(),
      options: { getSubcommand: () => 'set_channel', getChannel: () => ({ id: 'ch_gen' }) },
      deferReply: async () => {},
      editReply: async (s: string) => { lastHofReply = s; },
    } as never, store, new Set(['owner1']));
    expect(lastHofReply).toContain('<#ch_gen>');
    expect((await resolveHallOfFameChannel(fakeGuild as never, store, 'g1'))?.id).toBe('ch_gen');

    await handleHallOfFameCommand({
      guildId: 'g1',
      guild: fakeGuild,
      user: { id: 'owner1' },
      memberPermissions: new PermissionsBitField(),
      options: { getSubcommand: () => 'clear_channel' },
      deferReply: async () => {},
      editReply: async (s: string) => { lastHofReply = s; },
    } as never, store, new Set(['owner1']));
    expect(lastHofReply).toContain('<#1586754374187614419>');
    await store.close();
  });
});
