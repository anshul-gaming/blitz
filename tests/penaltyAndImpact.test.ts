import { describe, expect, it } from 'vitest';
import { handleBalanceOrClaimCommand } from '../src/discord/economyCommands.js';
import { buildActivePhasePayload, buildTurnOutcomePayload } from '../src/discord/embeds.js';
import {
  buildMatchImpactPayload,
  handleImpactMessageReply,
  parseRawStatsBlock,
} from '../src/discord/matchImpactService.js';
import { buildFulltimeRawStatsPayload } from '../src/discord/matchReport.js';
import { CORRECT_EMOJI, WRONG_EMOJI } from '../src/engine/shopCatalog.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { createFullMatch } from './helpers.js';

describe('Raw Stats Match Impact & /cd + Match UI Cleanup', () => {
  it('outputs clean Image-2 style Raw stats without buttons and resolves Impact reply even when bot is pinged', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const m = createFullMatch('u1');
    m.teams[1].score = 2;
    m.teams[2].score = 0;
    m.stats.u1!.goals = 1;
    m.stats.u1!.assists = 1;
    m.stats.u1!.shotsTaken = 2;
    m.stats.u1!.successfulDribbles = 1;
    m.stats.u1!.passesCompleted = 2;
    m.stats.u1!.possessionWon = 3;
    m.stats.u1!.possessionLost = 1;
    m.stats.u1!.saves = 3;
    m.status = 'FINISHED';
    await store.recordCompletedMatch(m);

    const rawPayload = buildFulltimeRawStatsPayload(m)!;
    expect(rawPayload.content).toContain('Raw statistics for the match :');
    expect(rawPayload.content).toContain('USERID G A ST SD P PW PL F FE S\n-------------------------------');
    expect(rawPayload.content).not.toContain('Match ID:');
    expect('components' in rawPayload).toBe(false);

    const parsed = parseRawStatsBlock(rawPayload.content);
    expect(parsed.statsByUser.get('u1')?.goals).toBe(1);

    const card = await buildMatchImpactPayload({
      stats: m.stats.u1!,
      displayName: 'spillelsker',
      teamName: 'North London',
      matchId: m.id,
    });
    const embedJson = card.embeds[0]!.toJSON();
    expect(embedJson.author?.name).toBe('spillelsker · Match Impact');
    expect(embedJson.description).toContain('Match Rating: **');
    expect(embedJson.description).toContain('Rank Change:');
    expect(embedJson.description).toContain('Impact:');
    expect(embedJson.thumbnail?.url).toBe('attachment://impact_u1.png');
    expect(embedJson.image?.url).toBe('attachment://match_impact.jpg');
    expect(embedJson.fields).toHaveLength(2);
    expect(card.embeds).toHaveLength(1);
    expect(card.files.some((f) => f.name === 'impact_u1.png')).toBe(true);
    expect(card.files.some((f) => f.name === 'match_impact.jpg')).toBe(true);

    // Reply "Impact" with Discord's reply-ping mentioning the bot still resolves author u1!
    let msgReply: unknown = null;
    const botMentionMap = new Map([['bot999', { id: 'bot999', username: 'Blitz Football', bot: true }]]);
    const replied = await handleImpactMessageReply({
      author: { id: 'u1', bot: false, username: 'u1', displayName: 'Spil', displayAvatarURL: () => '' },
      guildId: 'g1',
      content: 'Impact',
      reference: { messageId: 'raw1' },
      mentions: { users: { first: () => botMentionMap.get('bot999'), get: (id: string) => botMentionMap.get(id) } },
      client: { user: { id: 'bot999' }, users: { fetch: async () => ({ username: 'u1', displayName: 'Spil', displayAvatarURL: () => '' }) } },
      channel: { messages: { fetch: async () => ({ content: rawPayload.content, components: [] }) } },
      reply: async (p: unknown) => { msgReply = p; },
    } as never, store);
    expect(replied).toBe(true);
    const replyJson = (msgReply as { embeds: Array<{ toJSON(): { author?: { name?: string }; image?: { url?: string }; thumbnail?: { url?: string } } }> }).embeds[0]!.toJSON();
    expect(replyJson.author?.name).toBe('Spil · Match Impact');
    expect(replyJson.thumbnail?.url).toBe('attachment://impact_u1.png');
    expect(replyJson.image?.url).toBe('attachment://match_impact.jpg');
    await store.close();
  });

  it('formats /cd onto separate clean lines and preserves proper spacing in match prompts', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    let cdReply: unknown = null;
    await handleBalanceOrClaimCommand({
      guildId: 'g1',
      commandName: 'cd',
      user: { id: 'u1', username: 'u1', displayName: 'Tester', displayAvatarURL: () => 'https://cdn.example.com/a.png' },
      options: { getUser: () => null },
      reply: async (p: unknown) => { cdReply = p; },
    } as never, store);
    const cdDesc = (cdReply as { embeds: Array<{ toJSON(): { description?: string } }> }).embeds[0]!.toJSON().description!;
    expect(cdDesc).toContain("☀️ **Daily Reward** (`/daily`)\n✅");
    expect(cdDesc).toContain('\n\n📅 **Weekly Reward**');
    expect(cdDesc).toContain('\n\n🤝 **Give Transfer**');
    expect(cdDesc).toContain('\n\n──────────────────────\n🔥 **Daily Streak:**');

    const m = createFullMatch('u1');
    m.status = 'IN_PROGRESS';
    m.turn = 2;
    m.subPhase = 'DUEL';
    m.duel = { kind: 'MID_VS_MID', possessingTeam: 1, possessionRole: 'MID', facingRole: 'MID', keepUpgrade: null, possessionChoice: null, facingChoice: null };
    const duelPrompt = buildActivePhasePayload(m, Math.floor(Date.now() / 1000) + 60)!;
    expect(duelPrompt.embeds[0]?.toJSON().description).toContain('\n\n⏱️ ');

    const outcome = buildTurnOutcomePayload(m, { ok: true, events: ['⚡ **Player_u2** dribbles! *(🛡️ Player_u5 guessed **Pass**)*'] }, null);
    expect(outcome.embeds[0]?.toJSON().description).toContain('🛡️ Player_u5: **Pass**');
    await store.close();
  });
});

