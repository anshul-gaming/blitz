import { describe, expect, it } from 'vitest';
import { buildTurnOutcomePayload } from '../src/discord/duelEmbeds.js';
import { buildShootoutPromptPayload } from '../src/discord/shootoutEmbeds.js';
import { GIF_EVENT_CHOICES, GIF_EVENT_GROUPS } from '../src/engine/constants.js';
import { DEFAULT_GIF_URLS } from '../src/engine/defaultGifs.js';
import { calculateImpactPoints, calculateMatchRating } from '../src/engine/matchStats.js';
import {
  chooseTossOption,
  createMatch,
  forceResolveActivePhaseTimeout,
  forceResolveShootoutTimeout,
  getMatchTurnTimeoutSeconds,
  getMatchWarningTiming,
  joinMatch,
  performToss,
  pickSetPiecePlayer,
  pickShootoutTaker,
  recordPlayerAfk,
  selectFreeKickMode,
  setFormation5v5,
  startMatch,
  submitCornerInterceptChoice,
  submitCornerPass,
  submitDuelChoice,
  submitKickoff,
  submitShootoutShot,
  submitShotChoice,
} from '../src/engine/stateMachine.js';
import { createFullMatch, makeUser } from './helpers.js';

function startAtAtkVsDef(mode: 'Classic' | 'Tournament' = 'Classic') {
  const m = createFullMatch('u1');
  m.mode = mode;
  m.matchType = mode === 'Tournament' ? 'Tournament' : 'Casual';
  performToss(m, 'u1', () => 0.1);
  chooseTossOption(m, 'u1', 'CENTRE');
  startMatch(m, 'u1');
  submitKickoff(m, 'u1', 'PASS_TO_MID');
  submitDuelChoice(m, 'u2', 'POSSESSION', 'PASS_TO_ATK');
  submitDuelChoice(m, 'u5', 'FACING', 'DRIBBLE');
  return m;
}

describe('Mode-Aware AFK Timeout System & New Miss/AFK GIFs', () => {
  it('uses 30s (warn at 15s) in Casual and 60s (warn at 40s) in Tournament, leaving sub-10s test timers untouched', () => {
    const casual = createFullMatch('u1');
    const tourney = createFullMatch('u1');
    tourney.mode = 'Tournament';
    tourney.matchType = 'Tournament';

    expect(getMatchTurnTimeoutSeconds(casual, 60)).toBe(30);
    expect(getMatchWarningTiming(30)).toEqual({ warnAfterSec: 15, remainingSec: 15 });

    expect(getMatchTurnTimeoutSeconds(tourney, 60)).toBe(60);
    expect(getMatchWarningTiming(60)).toEqual({ warnAfterSec: 40, remainingSec: 20 });

    const warsTourney = createFullMatch('u1');
    warsTourney.mode = 'Classic';
    warsTourney.matchType = 'Tournament';
    warsTourney.tournamentName = 'Wars';
    expect(getMatchTurnTimeoutSeconds(warsTourney, 60)).toBe(60);
    expect(getMatchTurnTimeoutSeconds(casual, 0.02)).toBe(0.02);
    expect(getMatchWarningTiming(0.02)).toBeNull();
  });

  it('burns try #1 on SAVING AFK without lucky auto-guess, concedes goal on 2nd AFK, and hands 5v5 Dual-GK tries 3-4', () => {
    const m = startAtAtkVsDef();
    submitDuelChoice(m, 'u1', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m, 'u6', 'FACING', 'LONG_SHOT');
    submitShotChoice(m, 'u1', 'Finesse');
    expect(m.subPhase).toBe('SAVING');

    const miss1 = forceResolveActivePhaseTimeout(m);
    expect(miss1.gifEvent).toBeUndefined();
    expect(miss1.phaseChanged).toBe(false);
    expect(m.saving?.attempt).toBe(2);
    expect(m.saving?.triedOptions).toEqual([]);
    expect(m.saving?.afkTimeouts).toBe(1);
    const outPayload1 = buildTurnOutcomePayload(m, miss1, null);
    const out1 = outPayload1.embeds[0]!.toJSON();
    expect(outPayload1.files).toEqual([]);
    expect(out1.image).toBeUndefined();
    expect(out1.description).toContain('was AFK smh smh · **2 guesses left**');
    expect(out1.footer?.text).toBe('Note: If he goes AFK again then Goal!');

    const goal2 = forceResolveActivePhaseTimeout(m);
    expect(goal2.triggeredGoal?.scorerId).toBe('u1');
    expect(m.teams[1].score).toBe(1);
    expect(m.afkCounts?.u6).toBe(2);
    expect(goal2.events.some((e) => e.includes('gone AFK **2 times**') && e.includes('/sub'))).toBe(true);

    // 5v5 2-1-2 Dual-GK: u9 AFKs tries 1-2 -> hands tries 3-4 cleanly to 2nd DEF u10
    const m5 = createMatch({ id: 'm5_afk', guildId: 'g1', channelId: 'c1', hostId: 'u1', teamSize: '5v5' });
    for (let i = 1; i <= 10; i++) joinMatch(m5, makeUser(`u${i}`));
    setFormation5v5(m5, 'u1', '2-1-2');
    setFormation5v5(m5, 'u6', '2-1-2');
    performToss(m5, 'u1', () => 0.1);
    chooseTossOption(m5, 'u1', 'CENTRE');
    startMatch(m5, 'u1');
    m5.subPhase = 'SAVING';
    m5.saving = {
      context: 'REGULAR', shootingTeam: 1, shooterRole: 'ATK', shooterSlot: 1,
      saverRole: 'DEF', saverSlot: 9, saverUserId: 'u9', chosenShot: 'Power Header',
      options: ['Power Header', 'Top Left', 'Top Right', 'Chip'], attempt: 1, maxAttempts: 4, triedOptions: [],
    };
    forceResolveActivePhaseTimeout(m5);
    expect(m5.saving.attempt).toBe(2);
    const handoff = forceResolveActivePhaseTimeout(m5);
    expect(handoff.phaseChanged).toBe(false);
    expect(m5.saving.attempt).toBe(3);
    expect(m5.saving.saverUserId).toBe('u10');
    expect(m5.saving.afkTimeouts).toBe(0);
    expect(m5.saving.triedOptions).toEqual([]);
  });

  it('skips AFK defender in Corner (4/4) and Indirect FK (5/5) without burning options and enters Header after last defender', () => {
    const m = startAtAtkVsDef();
    m.subPhase = 'SET_PIECE_CAPTAIN_PICK';
    m.captainPick = { kind: 'CORNER_KICK', team: 1, reason: 'Corner' };
    pickSetPiecePlayer(m, 'u1', 'MID');
    const chosen = m.cornerPass!.options[0]!;
    submitCornerPass(m, 'u2', chosen);

    expect(m.subPhase).toBe('CORNER_INTERCEPT');
    expect(m.cornerIntercept?.options.length).toBe(4);
    const skip1 = forceResolveActivePhaseTimeout(m);
    expect(skip1.gifEvent).toBeUndefined();
    expect(buildTurnOutcomePayload(m, skip1, null).embeds[0]?.toJSON().author?.name).toContain('Defender Skipped (AFK)');
    expect(m.cornerIntercept?.currentRole).toBe('MID');
    expect(m.cornerIntercept?.triedOptions).toEqual([]); // Still 4/4 intact!

    forceResolveActivePhaseTimeout(m); // MID skips
    expect(m.cornerIntercept?.currentRole).toBe('DEF');
    const headerRes = forceResolveActivePhaseTimeout(m); // Last DEF skips -> Header!
    expect(headerRes.phaseChanged).toBe(true);
    expect(m.subPhase).toBe('SHOOTING');
    expect(m.shooting?.context).toBe('CORNER_HEADER');

    // Indirect FK keeps all 5/5 choices intact when ATK is AFK
    const mFk = startAtAtkVsDef();
    mFk.subPhase = 'SET_PIECE_CAPTAIN_PICK';
    mFk.captainPick = { kind: 'FREE_KICK', team: 1, reason: 'Foul' };
    selectFreeKickMode(mFk, 'u1', 'INDIRECT');
    pickSetPiecePlayer(mFk, 'u1', 'MID');
    submitCornerPass(mFk, 'u2', mFk.cornerPass!.options[0]!);
    expect(mFk.cornerIntercept?.options.length).toBe(5);
    forceResolveActivePhaseTimeout(mFk);
    expect(mFk.cornerIntercept?.triedOptions).toEqual([]);
    expect(submitCornerInterceptChoice(mFk, 'u5', mFk.cornerIntercept!.options[0]!).ok).toBe(true);
  });

  it('turns SHOOTING and CORNER_PASS AFK timeouts over to defending DEF with shot_missed / corner_wasted', () => {
    const mShot = startAtAtkVsDef();
    submitDuelChoice(mShot, 'u1', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(mShot, 'u6', 'FACING', 'LONG_SHOT');
    const shotAfk = forceResolveActivePhaseTimeout(mShot);
    expect(shotAfk.gifEvent).toBe('shot_missed');
    expect(mShot.duel?.kind).toBe('DEF_VS_ATK');
    expect(mShot.duel?.possessingTeam).toBe(2);

    const mCorner = startAtAtkVsDef();
    mCorner.subPhase = 'SET_PIECE_CAPTAIN_PICK';
    mCorner.captainPick = { kind: 'CORNER_KICK', team: 1, reason: 'Corner' };
    pickSetPiecePlayer(mCorner, 'u1', 'MID');
    const cornerAfk = forceResolveActivePhaseTimeout(mCorner);
    expect(cornerAfk.gifEvent).toBe('corner_wasted');
    expect(mCorner.duel?.kind).toBe('DEF_VS_ATK');
    expect(mCorner.duel?.possessingTeam).toBe(2);
  });

  it('resolves STRIKER_PICK AFK as automatic miss and DEF_PICK AFK as automatic goal in Shootout, with zero Impact/Rating penalty', () => {
    const m = startAtAtkVsDef();
    m.status = 'PENALTY_SHOOTOUT';
    m.shootout = {
      round: 1, kicksInRound: 0, firstTeam: 1, kickingTeam: 1, stage: 'CAPTAIN_PICK',
      shooterRole: null, shooterUserId: null, chosenDirection: null,
      usedRolesThisCycle: { 1: [], 2: [] }, scores: { 1: 0, 2: 0 }, kicksTaken: { 1: 0, 2: 0 },
      history: [], winnerTeam: null,
    };

    pickShootoutTaker(m, 'u1', 'ATK');
    const strikerAfk = forceResolveShootoutTimeout(m);
    expect(strikerAfk.gifEvent).toBe('shootout_afk_miss');
    expect(m.shootout.history[0]?.afkOutcome).toBe('STRIKER_AFK');
    expect(m.shootout.scores[1]).toBe(0);

    pickShootoutTaker(m, 'u4', 'ATK');
    submitShootoutShot(m, 'u4', 'LEFT');
    const gkAfk = forceResolveShootoutTimeout(m);
    expect(gkAfk.gifEvent).toBe('shootout_afk_goal');
    expect(m.shootout.history[1]?.afkOutcome).toBe('DEF_AFK');
    expect(m.shootout.scores[2]).toBe(1);
    expect(strikerAfk.shootoutKickResult?.scored).toBe(false);
    expect(strikerAfk.events.join('\n')).toContain('⏰ **MISSED (AFK)!**');
    expect(gkAfk.shootoutKickResult?.scored).toBe(true);
    expect(gkAfk.events.join('\n')).toContain('⏰ **SCORED (GK AFK)!**');
    expect(buildShootoutPromptPayload(m, 99999)?.embeds[0]?.toJSON().description).toContain('`1st` ✅');

    // Explicit constraint: AFK counter warns Captain on 2+ AFKs WITHOUT penalizing Impact or Match Rating
    const baseStats = { ...m.stats.u1!, goals: 1, passesCompleted: 3 };
    const impactBefore = calculateImpactPoints(baseStats);
    const ratingBefore = calculateMatchRating(baseStats);
    expect(m.afkCounts?.u1).toBe(1);
    const warnEvents: string[] = [];
    recordPlayerAfk(m, 1, 'u1', warnEvents);
    expect(m.afkCounts?.u1).toBe(2);
    expect(warnEvents.some((e) => e.includes('gone AFK **2 times**'))).toBe(true);
    expect(calculateImpactPoints(baseStats)).toBe(impactBefore);
    expect(calculateMatchRating(baseStats)).toBe(ratingBefore);
  });

  it('registers the 4 new AFK/Miss GIF keys (without save_afk or corner_afk_skip) under afk_misses with working default URLs', () => {
    const newKeys = [
      'shot_missed', 'corner_wasted', 'shootout_afk_miss', 'shootout_afk_goal',
    ] as const;
    const grp = GIF_EVENT_GROUPS.find((g) => g.id === 'afk_misses');
    expect(grp?.keys).toEqual([...newKeys]);
    expect(GIF_EVENT_CHOICES.some((c) => (c.value as string) === 'save_afk')).toBe(false);
    expect(GIF_EVENT_CHOICES.some((c) => (c.value as string) === 'corner_afk_skip')).toBe(false);
    for (const k of newKeys) {
      expect(GIF_EVENT_CHOICES.some((c) => c.value === k)).toBe(true);
      expect(DEFAULT_GIF_URLS[k]).toMatch(/^https:\/\//);
    }
  });
});
