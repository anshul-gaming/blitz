import type { ButtonInteraction, ChatInputCommandInteraction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { buildRankDisplayPayload, handleRankButton, handleRankCommand } from '../src/discord/rankCommands.js';
import { computeMatchRankDelta, resolveRankTier } from '../src/engine/rankSystem.js';
import { renderRankLadderCard } from '../src/renderers/rankLadderCanvas.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { createFullMatch, makeUser } from './helpers.js';

describe('Season Rank System (/rank, Impact / 10, Global vs Champions Divisions)', () => {
  it('rounds match Impact / 10 cleanly with exact edge cases', () => {
    expect(computeMatchRankDelta(68)).toBe(7); // 6.8 -> +7
    expect(computeMatchRankDelta(65)).toBe(7); // 6.5 -> +7
    expect(computeMatchRankDelta(64)).toBe(6); // 6.4 (<6.5) -> +6
    expect(computeMatchRankDelta(-9.8)).toBe(-1); // -0.98 -> -1
    expect(Object.is(computeMatchRankDelta(-4.9), 0)).toBe(true); // -0.49 -> 0 (not -0)
    expect(computeMatchRankDelta(100)).toBe(10); // capped impact 100 -> +10
  });

  it('tracks Global Division on all matches and Champions Division only on Official Tournaments', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();

    // 1. Casual / Classic match gives +7 Global Rank Points, 0 Champions Rank Points
    const mCasual = createFullMatch('u1');
    mCasual.stats.u1!.goals = 3; // 60 + 2*5.2 = ~70 impact -> +7 RP
    mCasual.stats.u1!.assists = 2;
    mCasual.stats.u4!.possessionLost = 2; // -9.6 impact -> -1 RP (floored at 0)
    await store.recordCompletedMatch(mCasual);

    // 2. Casual Tournament (Hidden Friendly) must ALSO stay out of Champions Division
    const mFriendlyTourn = createFullMatch('u1');
    mFriendlyTourn.id = 'm-casual-tourn';
    mFriendlyTourn.matchType = 'Tournament';
    mFriendlyTourn.tournamentKind = 'casual';
    mFriendlyTourn.stats.u1!.goals = 5; // 100 impact -> +10 Global RP, 0 Champions RP
    await store.recordCompletedMatch(mFriendlyTourn);

    // 3. Official Tournament adds to BOTH Global Division AND Champions Division
    const mOfficial = createFullMatch('u1');
    mOfficial.id = 'm-official-tourn';
    mOfficial.matchType = 'Tournament';
    mOfficial.tournamentKind = 'official';
    mOfficial.tournamentName = 'Blitz Champions League';
    mOfficial.stats.u1!.goals = 5; // 100 impact -> +10 Global & +10 Champions RP
    await store.recordCompletedMatch(mOfficial);

    const u1 = await store.getPlayerStats('g1', 'u1');
    const u4 = await store.getPlayerStats('g1', 'u4');
    expect(u1?.rankPoints).toBe(27); // 7 + 10 + 10 -> Silver (>=20)
    expect(u1?.tournamentRankPoints).toBe(10); // Official only -> Bronze (<20)
    expect(u4?.rankPoints).toBe(0); // negative delta floors cleanly at 0
    expect(resolveRankTier(u1!.rankPoints!).id).toBe('silver');
    expect(resolveRankTier(u1!.tournamentRankPoints!).id).toBe('bronze');

    // Top leaderboard sorting supports both rank tracks
    const lbGlobal = await store.getLeaderboard('g1', 'rank_points', 5);
    expect(lbGlobal[0]?.userId).toBe('u1');
    const lbChamp = await store.getLeaderboard('g1', 'tournament_rank_points', 5);
    expect(lbChamp[0]?.userId).toBe('u1');

    // Render fallback canvas banner cleanly
    const ladderBuf = await renderRankLadderCard({ globalTierId: 'silver', championsTierId: 'bronze' });
    expect(ladderBuf.byteLength).toBeGreaterThan(5000);

    // Build /rank payload + claim rewards idempotently
    const replies: unknown[] = [];
    const cmd = {
      guildId: 'g1',
      user: makeUser('u1'),
      client: { user: { displayAvatarURL: () => 'https://cdn.discordapp.com/bot.png' } },
      options: { getUser: () => null },
      deferReply: vi.fn(async () => {}),
      editReply: vi.fn(async (p: unknown) => { replies.push(p); return { id: 'r1' }; }),
    } as unknown as ChatInputCommandInteraction;
    await handleRankCommand(cmd, store);
    const payload = replies[0] as Awaited<ReturnType<typeof buildRankDisplayPayload>>;
    const json = payload.embeds[0]!.toJSON();
    expect(json.description).toContain('Global Division');
    expect(json.description).toContain('Champions Division');
    expect(json.description).toContain('(27)');
    expect(json.description).toContain('(10)');
    expect(json.thumbnail?.url).toContain('crest_silver.png');
    expect(json.image?.url).toContain('rank_ladder_banner.png');
    expect(payload.files.some((f) => f.name === 'rank_ladder_banner.png')).toBe(true);
    expect(payload.components).toHaveLength(1);

    // Click Rank Rewards then Claim Rewards twice (second click yields nothing new)
    const btnEdits: unknown[] = [];
    const mkBtn = (id: string) => ({
      guildId: 'g1',
      user: makeUser('u1'),
      customId: id,
      deferReply: vi.fn(async () => {}),
      editReply: vi.fn(async (p: unknown) => { btnEdits.push(p); return { id: 'b1' }; }),
    }) as unknown as ButtonInteraction;

    await handleRankButton(mkBtn('blitz_rank:rewards:u1'), store);
    expect((btnEdits[0] as { embeds: { toJSON(): { title?: string } }[] }).embeds[0]!.toJSON().title).toContain('Rewards');

    await handleRankButton(mkBtn('blitz_rank:claim:u1'), store);
    expect((btnEdits[1] as { embeds: { toJSON(): { description?: string } }[] }).embeds[0]!.toJSON().description).toContain('Silver');
    expect((await store.economy.getEconomy('g1', 'u1')).cash).toBe(5000 + 2000);

    await handleRankButton(mkBtn('blitz_rank:claim:u1'), store);
    expect(String(btnEdits[2])).toContain('No new rank milestone rewards');
    expect((await store.economy.getEconomy('g1', 'u1')).cash).toBe(7000);

    await store.close();
  });
});
