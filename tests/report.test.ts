import { describe, expect, it } from 'vitest';
import { buildFulltimeSummaryPayload } from '../src/discord/lobbyEmbeds.js';
import { buildFulltimeRawStatsText } from '../src/discord/matchReport.js';
import { attachGifToPayload } from '../src/discord/gifHelper.js';
import { buildRichProfileEmbed } from '../src/discord/profileEmbeds.js';
import {
  calculateAverageRating,
  calculateImpactPoints,
  calculateMatchRating,
} from '../src/engine/matchStats.js';
import {
  chooseTossOption,
  performToss,
  startMatch,
  submitDuelChoice,
  submitKickoff,
  submitSaveAttempt,
  submitShotChoice,
} from '../src/engine/stateMachine.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { createFullMatch } from './helpers.js';

describe('LeagueMaster Impact, Ratings & End-Match Report', () => {
  it('calculates exact LeagueMaster Impact Points and Rating with 100 cap', () => {
    const fp = calculateImpactPoints({
      goals: 1,
      assists: 1,
      shotsTaken: 2,
      successfulDribbles: 1,
      passesCompleted: 3,
      possessionWon: 4,
      possessionLost: 2,
      foulsCommitted: 1,
      foulsEarned: 1,
      saves: 1,
    });
    // 20 + 5.2 + 0.8 + 5 + 15 + 20.8 - 9.6 - 5 + 5 + 5.4 = 62.6
    expect(fp).toBe(62.6);
    expect(calculateMatchRating(fp)).toBe(8.5);
    expect(calculateAverageRating(0, 0)).toBe('7.0');
    expect(calculateAverageRating(125.2, 2)).toBe('8.5');

    const capped = calculateImpactPoints({
      goals: 5,
      assists: 4,
      shotsTaken: 10,
      successfulDribbles: 5,
      passesCompleted: 10,
      possessionWon: 5,
      possessionLost: 0,
      foulsCommitted: 0,
      foulsEarned: 2,
      saves: 5,
    });
    expect(capped).toBe(100);
    expect(calculateMatchRating(capped)).toBe(10.0);
    expect(calculateMatchRating(-150)).toBe(1.0);
  });

  it('builds LeagueMaster-compatible Full Time Report and raw stats block', async () => {
    const match = createFullMatch('u1');
    performToss(match, 'u1', () => 0.1);
    chooseTossOption(match, 'u1', 'CENTRE');
    startMatch(match, 'u1');

    submitKickoff(match, 'u1', 'PASS_TO_MID');
    submitDuelChoice(match, 'u2', 'POSSESSION', 'PASS_TO_ATK');
    submitDuelChoice(match, 'u5', 'FACING', 'DRIBBLE');
    submitDuelChoice(match, 'u1', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(match, 'u6', 'FACING', 'LONG_SHOT');
    submitShotChoice(match, 'u1', 'Top Right');
    submitSaveAttempt(match, 'u6', 'Centre');
    submitSaveAttempt(match, 'u6', 'Bottom Left');
    submitSaveAttempt(match, 'u6', 'Chip');
    match.status = 'FINISHED';
    match.finishedAt = Date.UTC(2026, 11, 26, 16, 15, 30);

    const payload = attachGifToPayload(await buildFulltimeSummaryPayload(match), 'https://media.tenor.com/U4np9ntz4-MAAAAC/final-whistle.gif');
    expect(payload.files.length).toBeGreaterThan(0);
    // Attaches fulltime GIF cleanly inside reportEmbed instead of spawning a 3rd embed
    expect(payload.embeds).toHaveLength(2);

    const report = payload.embeds[1]!.toJSON();
    expect(report.title).toContain('Full Time Report');
    expect(report.description).toContain('MOTM');
    expect(report.image?.url).toBe('https://media.tenor.com/U4np9ntz4-MAAAAC/final-whistle.gif');
    expect(report.footer?.text).toContain('ID: MATCH_20261226_161530');
    expect(report.fields?.some((f) => f.name.includes('Raw Match Statistics'))).toBe(false);

    const rawText = buildFulltimeRawStatsText(match);
    expect(rawText).toContain('Raw statistics for the match :');
    expect(rawText).toContain('USERID G A ST SD P PW PL F FE S');
    expect(rawText).toContain('u1 1 0 1 1 0 0 0 0 0 0');
    expect(rawText).toContain('u2 0 1 0 0 1 0 0 0 0 0');

    const store = new SqliteMatchStore(':memory:');
    await store.init();
    await store.recordCompletedMatch(match);

    const u1Career = await store.getPlayerStats('g1', 'u1');
    expect(u1Career?.impactPoints).toBe(25.4);

    const topImpact = await store.getLeaderboard('g1', 'impact', 5);
    expect(topImpact[0]?.userId).toBe('u1');

    const profile = await store.getProfile('g1', 'u1');
    const profileEmbed = buildRichProfileEmbed({
      guildId: 'g1',
      userId: 'u1',
      username: 'u1',
      discordAvatarUrl: 'https://cdn.discordapp.com/default.png',
      stats: u1Career,
      profile,
    }).toJSON();
    const classicField = profileEmbed.fields?.find((f) => f.name === '**Classic Stats**');
    expect(classicField?.value).toContain('Avg Rating : 7.0');
    expect(classicField?.value).toContain('MVPs : 1');
    expect(classicField?.value).not.toContain('Total Impact');
    await store.close();
  });
});
