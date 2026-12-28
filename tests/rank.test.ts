import type { ButtonInteraction, ChatInputCommandInteraction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { buildRankDisplayPayload, handleRankButton, handleRankCommand } from '../src/discord/rankCommands.js';
import { computeMatchRankDelta, resolveRankTier } from '../src/engine/rankSystem.js';
import { renderRankLadderCard } from '../src/renderers/rankLadderCanvas.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { createFullMatch, makeUser } from './helpers.js';

describe('Season Rank System (/rank, Impact / 10, Global 0-1500 vs Champions 0-550)', () => {
  it('rounds match Impact / 10 cleanly with exact edge cases', () => {
    expect(computeMatchRankDelta(68)).toBe(7); // 6.8 -> +7
    expect(computeMatchRankDelta(65)).toBe(7); // 6.5 -> +7
    expect(computeMatchRankDelta(64)).toBe(6); // 6.4 (<6.5) -> +6
    expect(computeMatchRankDelta(-9.8)).toBe(-1); // -0.98 -> -1
    expect(Object.is(computeMatchRankDelta(-4.9), 0)).toBe(true); // -0.49 -> 0 (not -0)
    expect(computeMatchRankDelta(100)).toBe(10); // capped impact 100 -> +10
  });

  it('uses separate thresholds for All Matches (0-1500) vs Official Tournaments (0-550) and swaps ladders', async () => {
    expect(resolveRankTier(200, 'global').id).toBe('silver');
    expect(resolveRankTier(199, 'global').id).toBe('bronze');
    expect(resolveRankTier(300, 'global').id).toBe('pro');
    expect(resolveRankTier(500, 'global').id).toBe('platinum');
    expect(resolveRankTier(700, 'global').id).toBe('diamond');
    expect(resolveRankTier(1000, 'global').id).toBe('elite');
    expect(resolveRankTier(1250, 'global').id).toBe('champion');
    expect(resolveRankTier(1500, 'global').id).toBe('legend');

    expect(resolveRankTier(20, 'champions').id).toBe('silver');
    expect(resolveRankTier(550, 'champions').id).toBe('legend');

    const store = new SqliteMatchStore(':memory:');
    await store.init();

    // 1. Casual / Classic match gives Global Rank Points ONLY, 0 Champions RP
    const mCasual = createFullMatch('u1');
    mCasual.stats.u1!.goals = 3; // ~70 impact -> +7 RP
    mCasual.stats.u1!.assists = 2;
    mCasual.stats.u4!.possessionLost = 2; // -9.6 impact -> -1 RP (floored at 0)
    await store.recordCompletedMatch(mCasual);

    // 2. Casual Tournament (Hidden Friendly) stays out of Champions Division
    const mFriendlyTourn = createFullMatch('u1');
    mFriendlyTourn.id = 'm-casual-tourn';
    mFriendlyTourn.matchType = 'Tournament';
    mFriendlyTourn.tournamentKind = 'casual';
    mFriendlyTourn.stats.u1!.goals = 5; // +10 Global RP, 0 Champions RP
    await store.recordCompletedMatch(mFriendlyTourn);

    // 3. Two Official Tournaments give +20 Champions RP -> Silver in Champions, Bronze (<200) in Global
    for (let idx = 1; idx <= 2; idx++) {
      const mOfficial = createFullMatch('u1');
      mOfficial.id = `m-official-tourn-${idx}`;
      mOfficial.matchType = 'Tournament';
      mOfficial.tournamentKind = 'official';
      mOfficial.tournamentName = 'Blitz Champions League';
      mOfficial.stats.u1!.goals = 5; // +10 RP each
      await store.recordCompletedMatch(mOfficial);
    }

    const u1 = await store.getPlayerStats('g1', 'u1');
    const u4 = await store.getPlayerStats('g1', 'u4');
    expect(u1?.rankPoints).toBe(37); // 7 + 10 + 20 -> Bronze on All Matches (<200)
    expect(u1?.tournamentRankPoints).toBe(20); // Official only -> Silver on Champions (>=20)
    expect(u4?.rankPoints).toBe(0);
    expect(resolveRankTier(u1!.rankPoints!, 'global').id).toBe('bronze');
    expect(resolveRankTier(u1!.tournamentRankPoints!, 'champions').id).toBe('silver');

    // Leaderboard tracks both divisions
    expect((await store.getLeaderboard('g1', 'rank_points', 5))[0]?.userId).toBe('u1');
    expect((await store.getLeaderboard('g1', 'tournament_rank_points', 5))[0]?.userId).toBe('u1');

    // Fallback canvas render works for both ladders
    expect((await renderRankLadderCard({ globalTierId: 'bronze', championsTierId: 'silver', track: 'global' })).byteLength).toBeGreaterThan(5000);
    expect((await renderRankLadderCard({ globalTierId: 'bronze', championsTierId: 'silver', track: 'champions' })).byteLength).toBeGreaterThan(5000);

    // /rank defaults to All Matches banner and toggles cleanly to Tournament banner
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
    expect(json.thumbnail?.url).toContain('crest_silver.png');
    expect(json.image?.url).toContain('rank_ladder_banner.png');
    expect(payload.files.some((f) => f.name === 'rank_ladder_banner.png')).toBe(true);
    expect(payload.components).toHaveLength(1);

    // Swap tab to Champions Tournament Ladder
    const tabEdits: unknown[] = [];
    const swapBtn = {
      guildId: 'g1',
      user: makeUser('u1'),
      customId: 'blitz_rank:tab:champions:u1',
      client: { users: { fetch: vi.fn(async () => makeUser('u1')) }, user: { displayAvatarURL: () => 'https://cdn.discordapp.com/bot.png' } },
      deferUpdate: vi.fn(async () => {}),
      editReply: vi.fn(async (p: unknown) => { tabEdits.push(p); return { id: 'r2' }; }),
    } as unknown as ButtonInteraction;
    await handleRankButton(swapBtn, store);
    const swapped = tabEdits[0] as Awaited<ReturnType<typeof buildRankDisplayPayload>>;
    expect(swapped.embeds[0]!.toJSON().image?.url).toContain('rank_ladder_tournament.png');

    // Click Rank Rewards then Claim Rewards (claims Champions Silver 2,000 BSC once)
    const btnEdits: unknown[] = [];
    const mkBtn = (id: string) => ({
      guildId: 'g1',
      user: makeUser('u1'),
      customId: id,
      deferReply: vi.fn(async () => {}),
      editReply: vi.fn(async (p: unknown) => { btnEdits.push(p); return { id: 'b1' }; }),
    }) as unknown as ButtonInteraction;

    await handleRankButton(mkBtn('blitz_rank:rewards:u1'), store);
    expect((btnEdits[0] as { embeds: { toJSON(): { description?: string } }[] }).embeds[0]!.toJSON().description).toContain('All (200)');
    expect((btnEdits[0] as { embeds: { toJSON(): { description?: string } }[] }).embeds[0]!.toJSON().description).toContain('Tourn (20)');

    await handleRankButton(mkBtn('blitz_rank:claim:u1'), store);
    expect((btnEdits[1] as { embeds: { toJSON(): { description?: string } }[] }).embeds[0]!.toJSON().description).toContain('Champions Division');
    expect((await store.economy.getEconomy('g1', 'u1')).cash).toBe(5000 + 2000);

    await handleRankButton(mkBtn('blitz_rank:claim:u1'), store);
    expect(String(btnEdits[2])).toContain('No new rank milestone rewards');
    await store.close();
  });
});
