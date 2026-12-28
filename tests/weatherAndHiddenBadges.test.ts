import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildActivePhasePayload } from '../src/discord/turnEmbeds.js';
import { computeBadges } from '../src/discord/profileRanks.js';
import { SHOT_CATALOG } from '../src/engine/constants.js';
import {
  ALL_STADIUMS,
  HIDDEN_BADGE_DEFS,
  chooseTossOption,
  evaluateHiddenBadgeUnlocks,
  finalizeTurnProgress,
  getWeatherAdjustedShotOptions,
  performToss,
  pickSetPiecePlayer,
  selectFreeKickMode,
  startMatch,
  submitDuelChoice,
  submitKickoff,
  submitSaveAttempt,
  submitShotChoice,
} from '../src/engine/stateMachine.js';
import { BADGE_DEFS } from '../src/engine/shopCatalog.js';
import { renderBadgesVaultCard } from '../src/renderers/badgesCardCanvas.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { createFullMatch } from './helpers.js';

describe('Dynamic Weather & Hidden Secret Badges', () => {
  it('transitions Sunny -> Rain -> Sunny without reducing shot options, and spills Try #2 saves (normal & Direct FK) to Corners during Rain', () => {
    // Shot counts remain normal even during Rain
    expect(getWeatherAdjustedShotOptions('ATK_DRIBBLE', SHOT_CATALOG.ATK_DRIBBLE, true).length).toBe(10);
    expect(getWeatherAdjustedShotOptions('MID_DRIBBLE', SHOT_CATALOG.MID_DRIBBLE, true).length).toBe(6);
    expect(getWeatherAdjustedShotOptions('DEF_DRIBBLE', SHOT_CATALOG.DEF_DRIBBLE, true).length).toBe(6);
    expect(SHOT_CATALOG.DEF_LONG_SHOT.length).toBe(4);
    expect(getWeatherAdjustedShotOptions('DEF_LONG_SHOT', SHOT_CATALOG.DEF_LONG_SHOT, true).length).toBe(4);
    expect(getWeatherAdjustedShotOptions('ATK_LONG_SHOT', SHOT_CATALOG.ATK_LONG_SHOT, true).length).toBe(7);
    expect(getWeatherAdjustedShotOptions('ATK_TIMED_SHOT', SHOT_CATALOG.ATK_TIMED_SHOT, true).length).toBe(5);

    const m = createFullMatch('u1');
    m.matchVenue = { stadium: 'Wembley Stadium, England', pitch: 'Lush', weather: 'Sunny', tempC: 27, referee: 'Taylor' };
    m.weatherCycle = { initialWeather: 'Sunny', initialTempC: 27, rainStartTurn: 3, rainEndTurn: 6, rainOccurred: false };
    performToss(m, 'u1', () => 0.1);
    chooseTossOption(m, 'u1', 'CENTRE');
    startMatch(m, 'u1');
    submitKickoff(m, 'u1', 'PASS_TO_MID');

    // Advance into turn 3 -> Sunny shifts to Rain
    m.turn = 2;
    const rainEvents: string[] = [];
    finalizeTurnProgress(m, rainEvents, Date.now());
    expect(m.turn).toBe(3);
    expect(m.matchVenue.weather).toBe('Rain');
    expect(m.weatherCycle.rainOccurred).toBe(true);
    expect(rainEvents.join('\n')).toContain('Slippery Gloves');

    // Trigger ATK_DRIBBLE: keeps all 10 shots; Try #1 save still catches cleanly, Try #2 spills to Corner in Rain
    m.subPhase = 'DUEL';
    m.duel = { kind: 'ATK_VS_DEF', possessingTeam: 1, possessionRole: 'ATK', facingRole: 'DEF', keepUpgrade: null, possessionChoice: null, facingChoice: null };
    submitDuelChoice(m, 'u1', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m, 'u6', 'FACING', 'PASS_BACK');
    expect(m.shooting?.options.length).toBe(10);
    submitShotChoice(m, 'u1', 'Chip');

    const savePrompt = buildActivePhasePayload(m, Math.floor(Date.now() / 1000) + 60);
    expect(savePrompt?.embeds[0]!.toJSON().description).toContain('🌧️ Rain (Try #2+→Corner)');

    // Miss Try #1, Save on Try #2 during Rain -> Corner Kick!
    expect(submitSaveAttempt(m, 'u6', 'Centre').phaseChanged).toBe(false);
    const rainCornerRes = submitSaveAttempt(m, 'u6', 'Chip');
    expect(rainCornerRes.phaseChanged).toBe(true);
    expect(rainCornerRes.gifEvent).toBe('dribble_shot_corner');
    expect(rainCornerRes.events.join('\n')).toContain('Slippery Gloves (#2)');
    expect(m.subPhase).toBe('SET_PIECE_CAPTAIN_PICK');
    expect(m.captainPick?.kind).toBe('CORNER_KICK');

    // Direct Free Kick during Rain follows exact same rule: Try #2 save -> Corner Kick, Try #1 -> holds cleanly
    m.captainPick = { kind: 'FREE_KICK', team: 1, reason: 'Foul' };
    selectFreeKickMode(m, 'u1', 'DIRECT');
    pickSetPiecePlayer(m, 'u1', 'ATK');
    submitShotChoice(m, 'u1', 'Curve');
    expect(submitSaveAttempt(m, 'u6', 'Power').phaseChanged).toBe(false);
    const fkRainCorner = submitSaveAttempt(m, 'u6', 'Curve');
    expect(fkRainCorner.phaseChanged).toBe(true);
    expect(fkRainCorner.gifEvent).toBe('corner_save');
    expect(m.captainPick?.kind).toBe('CORNER_KICK');

    // Try #1 save during Rain still catches cleanly!
    m.captainPick = { kind: 'FREE_KICK', team: 1, reason: 'Foul' };
    selectFreeKickMode(m, 'u1', 'DIRECT');
    pickSetPiecePlayer(m, 'u1', 'ATK');
    submitShotChoice(m, 'u1', 'Knuckle');
    const fkTry1Hold = submitSaveAttempt(m, 'u6', 'Knuckle');
    expect(fkTry1Hold.gifEvent).toBe('free_kick_save');
    expect(m.subPhase).toBe('DUEL');

    // Advance past turn 6 -> Rain clears back to Sunny -> Try #2 catches cleanly again
    m.turn = 5;
    const sunnyEvents: string[] = [];
    finalizeTurnProgress(m, sunnyEvents, Date.now());
    expect(m.turn).toBe(6);
    expect(m.matchVenue.weather).toBe('Sunny');
    expect(sunnyEvents.join('\n')).toContain('Rain → Sunny');

    m.subPhase = 'DUEL';
    m.duel = { kind: 'ATK_VS_DEF', possessingTeam: 1, possessionRole: 'ATK', facingRole: 'DEF', keepUpgrade: null, possessionChoice: null, facingChoice: null };
    submitDuelChoice(m, 'u1', 'POSSESSION', 'LONG_SHOT');
    submitDuelChoice(m, 'u6', 'FACING', 'DRIBBLE');
    expect(m.shooting?.options.length).toBe(7);
    submitShotChoice(m, 'u1', 'Top Right');
    expect(submitSaveAttempt(m, 'u6', 'Centre').phaseChanged).toBe(false);
    const drySave2 = submitSaveAttempt(m, 'u6', 'Top Right');
    expect(drySave2.gifEvent).toBe('longshot_save');
    expect(m.subPhase).toBe('DUEL');
  });

  it('tracks visited stadiums, evaluates all 6 Nano Banana hidden badges, and hides them from /badges vault', async () => {
    // All 6 hidden badge PNG files exist on disk and are non-empty
    expect(HIDDEN_BADGE_DEFS.length).toBe(6);
    for (const hb of HIDDEN_BADGE_DEFS) {
      expect(BADGE_DEFS.some((b) => b.id === hb.id)).toBe(false);
      const pngPath = path.resolve(process.cwd(), 'assets', 'badges', `${hb.id}.png`);
      expect(fs.existsSync(pngPath)).toBe(true);
      expect(fs.statSync(pngPath).size).toBeGreaterThan(500);
    }

    // Track stadiums in SQLite and verify World Tour unlocks only on all 18 stadiums
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    for (let i = 0; i < ALL_STADIUMS.length - 1; i++) {
      await store.economy.recordVisitedStadium('g1', 'u1', ALL_STADIUMS[i]!);
    }
    const partialVisited = await store.economy.getVisitedStadiums('g1', 'u1');
    expect(partialVisited.length).toBe(17);

    const m = createFullMatch('u1');
    m.matchVenue = { stadium: ALL_STADIUMS[17]!, pitch: 'Lush', weather: 'Rain', tempC: 20, referee: 'Taylor' };
    m.weatherCycle = { initialWeather: 'Sunny', initialTempC: 24, rainStartTurn: 3, rainEndTurn: 8, rainOccurred: true };
    m.teams[1].score = 3;
    m.teams[2].score = 0;
    m.halftimeScore = [0, 2]; // comeback simulation
    m.stats.u1!.goals = 3;
    m.stats.u1!.assists = 3;
    m.stats.u1!.passesCompleted = 6;
    m.stats.u1!.saves = 2;
    m.stats.u2!.saves = 0;
    m.stats.u2!.interceptions = 4;
    m.stats.u2!.tacklesWon = 1;

    const unlocked = evaluateHiddenBadgeUnlocks({
      match: m,
      userId: 'u1',
      playerTeam: 1,
      winnerTeam: 1,
      visitedStadiums: partialVisited,
    });
    expect(new Set(unlocked)).toEqual(new Set(['world_tour', 'storm_chaser', 'hattrick_hero', 'brick_wall', 'ghost_playmaker', 'comeback_king']));
    const outfielderUnlocked = evaluateHiddenBadgeUnlocks({
      match: m,
      userId: 'u2',
      playerTeam: 1,
      winnerTeam: 1,
      visitedStadiums: [],
    });
    expect(outfielderUnlocked).not.toContain('brick_wall');

    // Unlocked secret badges stay hidden until earned, and show in /badges & /profile once unlocked (rules stay hidden)
    for (const id of unlocked) await store.economy.addBadge('g1', 'u1', id, 'secret_system');
    const saved = await store.economy.getBadges('g1', 'u1');
    expect(saved.length).toBe(6);

    const vaultBuf = await renderBadgesVaultCard({ username: 'OwnerSecretTest', unlockedIds: new Set(saved) });
    expect(vaultBuf.byteLength).toBeGreaterThan(5000);

    const dummyRow = {
      userId: 'u1', guildId: 'g1', username: 'u1', matchesPlayed: 1, wins: 1, draws: 0, losses: 0,
      goals: 3, assists: 3, shotsTaken: 3, successfulDribbles: 1, passesCompleted: 6, possessionWon: 2,
      possessionLost: 0, saves: 2, interceptions: 0, tacklesWon: 0, foulsCommitted: 0, foulsEarned: 0,
      impactPoints: 10, mvps: 1, penaltiesWon: 0, penaltiesLost: 0, penaltyGoals: 0, penaltySaves: 0,
      tournamentMatches: 0, tournamentGoals: 0, tournamentAssists: 0, tournamentSaves: 0,
    };
    const profileBadges = computeBadges(dummyRow, saved);
    expect(profileBadges.map((b) => b.replace(/^<[^>]+>\s*/, ''))).toEqual([
      'World Tour',
      'Storm Chaser',
      'Hat-Trick Hero',
      'Brick Wall',
      'Phantom Conductor',
      'Miracle Comeback',
    ]);

    // Canonical order: public BADGE_DEFS first, then unlocked secret badges
    const orderedBadges = computeBadges(dummyRow, [
      'admin',
      'beta_tester',
      'brick_wall',
      'co_owner',
      'storm_chaser',
      's1_winner',
      'owner',
    ]);
    expect(orderedBadges.map((b) => b.replace(/^<[^>]+>\s*/, ''))).toEqual([
      'Owner',
      'Co Owner',
      'Admin',
      'Beta Tester',
      'Season 1 Winner',
      'Storm Chaser',
      'Brick Wall',
    ]);
    await store.close();
  });
});
