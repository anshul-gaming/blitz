import { describe, expect, it } from 'vitest';
import {
  chooseTossOption,
  getDuelOptionSet,
  performToss,
  pickSetPiecePlayer,
  startMatch,
  submitDuelChoice,
  submitKickoff,
  submitSaveAttempt,
  submitShotChoice,
} from '../src/engine/stateMachine.js';
import { buildActivePhasePayload } from '../src/discord/turnEmbeds.js';
import { createFullMatch } from './helpers.js';

function startAtKickoff(kickoffChoice: 'PASS_TO_MID' | 'PASS_TO_DEF' = 'PASS_TO_MID') {
  const match = createFullMatch('u1');
  performToss(match, 'u1', () => 0.1); // Team 1 wins
  chooseTossOption(match, 'u1', 'CENTRE'); // Team 1 kicks off 1st half
  startMatch(match, 'u1');
  submitKickoff(match, 'u1', kickoffChoice);
  return match;
}

describe('Matchups, Keep Upgrades, Tackles & Interceptions', () => {
  it('supports MID Keep -> Through Pass to DEF (Hold Ball, Whip Cross 5 headers, First Time Shot 4 shots)', () => {
    const match = startAtKickoff('PASS_TO_MID');
    expect(match.duel?.kind).toBe('MID_VS_MID');

    // u2 (T1 MID) keeps, u5 (T2 MID) dribbles -> unlocks THROUGH_PASS_TO_DEF
    const r1 = submitDuelChoice(match, 'u2', 'POSSESSION', 'KEEP');
    expect(r1.phaseChanged).toBe(false);
    const r2 = submitDuelChoice(match, 'u5', 'FACING', 'DRIBBLE');
    expect(r2.ok).toBe(true);
    expect(match.duel?.keepUpgrade).toBe('THROUGH_PASS_TO_DEF');

    const opts = getDuelOptionSet(match);
    expect(opts.possessionOptions.some((o) => o.id === 'THROUGH_PASS_TO_DEF')).toBe(true);

    submitDuelChoice(match, 'u2', 'POSSESSION', 'THROUGH_PASS_TO_DEF');
    submitDuelChoice(match, 'u5', 'FACING', 'PASS_TO_ATK');
    expect(match.duel?.kind).toBe('DEF_THROUGH_VS_DEF');
    expect(match.duel?.possessingTeam).toBe(1);
    expect(match.duel?.possessionRole).toBe('DEF');

    // Exact 3 options: Hold the Ball, Whip a Cross, First Time Shot
    const thruOpts = getDuelOptionSet(match);
    expect(thruOpts.possessionOptions.map((o) => o.id)).toEqual(['HOLD_BALL', 'WHIP_CROSS', 'FIRST_TIME_SHOT']);

    // 1) Hold the Ball moves the ball to ATK (u1) with DEF (u3) as passer
    submitDuelChoice(match, 'u3', 'POSSESSION', 'HOLD_BALL');
    submitDuelChoice(match, 'u6', 'FACING', 'WHIP_CROSS');
    expect(match.duel?.kind).toBe('ATK_VS_DEF');
    expect(match.duel?.possessingTeam).toBe(1);
    expect(match.lastPasserUserId).toBe('u3');

    // 2) Whip a Cross -> 5 heading options for ATK (u1), DEF (u3) gets assist on goal
    const mCross = startAtKickoff('PASS_TO_MID');
    submitDuelChoice(mCross, 'u2', 'POSSESSION', 'KEEP');
    submitDuelChoice(mCross, 'u5', 'FACING', 'DRIBBLE');
    submitDuelChoice(mCross, 'u2', 'POSSESSION', 'THROUGH_PASS_TO_DEF');
    submitDuelChoice(mCross, 'u5', 'FACING', 'PASS_TO_ATK');
    submitDuelChoice(mCross, 'u3', 'POSSESSION', 'WHIP_CROSS');
    const whipRes = submitDuelChoice(mCross, 'u6', 'FACING', 'HOLD_BALL');
    expect(whipRes.gifEvent).toBe('whip_cross');
    expect(mCross.subPhase).toBe('SHOOTING');
    expect(mCross.shooting?.shooterRole).toBe('ATK');
    expect(mCross.shooting?.context).toBe('CROSS_HEADER');
    expect(mCross.shooting?.options.length).toBe(5);
    submitShotChoice(mCross, 'u1', mCross.shooting!.options[0]!);
    submitSaveAttempt(mCross, 'u6', mCross.saving!.options[1]!);
    submitSaveAttempt(mCross, 'u6', mCross.saving!.options[2]!);
    const goalRes = submitSaveAttempt(mCross, 'u6', mCross.saving!.options[3]!);
    expect(goalRes.triggeredGoal).toMatchObject({ scorerId: 'u1', assistId: 'u3' });

    // 3) First Time Shot -> 4 shot options for DEF (u3) to score & returns 2t on interception
    const mShot = startAtKickoff('PASS_TO_MID');
    submitDuelChoice(mShot, 'u2', 'POSSESSION', 'KEEP');
    submitDuelChoice(mShot, 'u5', 'FACING', 'DRIBBLE');
    submitDuelChoice(mShot, 'u2', 'POSSESSION', 'THROUGH_PASS_TO_DEF');
    submitDuelChoice(mShot, 'u5', 'FACING', 'PASS_TO_ATK');
    submitDuelChoice(mShot, 'u3', 'POSSESSION', 'FIRST_TIME_SHOT');
    submitDuelChoice(mShot, 'u6', 'FACING', 'WHIP_CROSS');
    expect(mShot.subPhase).toBe('SHOOTING');
    expect(mShot.shooting?.shooterRole).toBe('DEF');
    expect(mShot.shooting?.context).toBe('DEF_FIRST_TIME_SHOT');
    expect(mShot.shooting?.options.length).toBe(4);
    submitShotChoice(mShot, 'u3', mShot.shooting!.options[0]!);
    submitSaveAttempt(mShot, 'u6', mShot.saving!.options[0]!);
    expect(mShot.teams[1].defReturningTurns).toBe(2);

    // 4) Tackle vs Hold the Ball wins cleanly; Tackle vs First Time Shot draws Penalty
    const mTackle = startAtKickoff('PASS_TO_MID');
    submitDuelChoice(mTackle, 'u2', 'POSSESSION', 'KEEP');
    submitDuelChoice(mTackle, 'u5', 'FACING', 'DRIBBLE');
    submitDuelChoice(mTackle, 'u2', 'POSSESSION', 'THROUGH_PASS_TO_DEF');
    submitDuelChoice(mTackle, 'u5', 'FACING', 'PASS_TO_ATK');
    submitDuelChoice(mTackle, 'u3', 'POSSESSION', 'HOLD_BALL');
    submitDuelChoice(mTackle, 'u6', 'FACING', 'TACKLE');
    expect(mTackle.duel?.possessingTeam).toBe(2);
    expect(mTackle.duel?.kind).toBe('DEF_VS_ATK');
  });

  it('supports ATK Keep -> Timed Shot (5 options) and DEF Keep -> Steam Through', () => {
    const match = startAtKickoff('PASS_TO_DEF');
    expect(match.duel?.kind).toBe('DEF_VS_ATK');

    // DEF u3 keeps -> unlocks STEAM_THROUGH
    submitDuelChoice(match, 'u3', 'POSSESSION', 'KEEP');
    submitDuelChoice(match, 'u4', 'FACING', 'DRIBBLE');
    expect(match.duel?.keepUpgrade).toBe('STEAM_THROUGH');

    submitDuelChoice(match, 'u3', 'POSSESSION', 'STEAM_THROUGH');
    submitDuelChoice(match, 'u4', 'FACING', 'PASS_TO_MID');
    expect(match.duel?.kind).toBe('DEF_MIDFIELD_VS_MID');

    // DEF passes to ATK -> ATK_VS_DEF
    submitDuelChoice(match, 'u3', 'POSSESSION', 'PASS_TO_ATK');
    submitDuelChoice(match, 'u5', 'FACING', 'DRIBBLE');
    expect(match.duel?.kind).toBe('ATK_VS_DEF');

    // ATK Keep -> TIMED_SHOT -> 5 shot options
    submitDuelChoice(match, 'u1', 'POSSESSION', 'KEEP');
    submitDuelChoice(match, 'u6', 'FACING', 'LONG_SHOT');
    expect(match.duel?.keepUpgrade).toBe('TIMED_SHOT');

    submitDuelChoice(match, 'u1', 'POSSESSION', 'TIMED_SHOT');
    submitDuelChoice(match, 'u6', 'FACING', 'DRIBBLE');
    expect(match.subPhase).toBe('SHOOTING');
    expect(match.shooting?.options.length).toBe(5);
  });

  it('enforces Tackle success vs Warning Card + Free Kick/Penalty and removes Tackle permanently', () => {
    const match = startAtKickoff('PASS_TO_MID');

    // Clean tackle vs Dribble -> Team 2 wins possession
    submitDuelChoice(match, 'u2', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(match, 'u5', 'FACING', 'TACKLE');
    expect(match.duel?.possessingTeam).toBe(2);
    expect(match.duel?.kind).toBe('MID_VS_MID');
    expect(match.slots[2]?.warningCard).toBe(false);

    // Failed tackle in midfield vs Pass -> Warning Card + Free Kick
    submitDuelChoice(match, 'u5', 'POSSESSION', 'PASS_TO_ATK');
    submitDuelChoice(match, 'u2', 'FACING', 'TACKLE');
    expect(match.slots[2]?.warningCard).toBe(true);
    expect(match.subPhase).toBe('SET_PIECE_CAPTAIN_PICK');
    expect(match.captainPick?.kind).toBe('FREE_KICK');
    expect(match.captainPick?.team).toBe(2);

    // Verify u2 can no longer select Tackle in future MID_VS_MID duel
    match.subPhase = 'DUEL';
    match.captainPick = null;
    match.duel = {
      kind: 'MID_VS_MID',
      possessingTeam: 2,
      possessionRole: 'MID',
      facingRole: 'MID',
      keepUpgrade: null,
      possessionChoice: null,
      facingChoice: null,
    };
    const optSet = getDuelOptionSet(match);
    expect(optSet.facingOptions.some((o) => o.id === 'TACKLE')).toBe(false);
  });

  it('handles Penalty on failed tackle in Attacking Zone', () => {
    const match = startAtKickoff('PASS_TO_MID');
    submitDuelChoice(match, 'u2', 'POSSESSION', 'PASS_TO_ATK');
    submitDuelChoice(match, 'u5', 'FACING', 'DRIBBLE');
    expect(match.duel?.kind).toBe('ATK_VS_DEF');

    submitDuelChoice(match, 'u1', 'POSSESSION', 'PASS_BACK');
    submitDuelChoice(match, 'u6', 'FACING', 'TACKLE');
    expect(match.slots[6]?.warningCard).toBe(true);
    expect(match.subPhase).toBe('SET_PIECE_CAPTAIN_PICK');
    expect(match.captainPick?.kind).toBe('PENALTY');
    expect(match.captainPick?.team).toBe(1);
  });

  it('applies Updated Interceptions: DEF Long Shot (2-turn return), MID Dribble -> DEF vs MID, DEF Dribble -> DEF vs DEF', () => {
    // 1. DEF Long Shot intercepted -> 2 turns to return + emergency MID cover
    const m1 = startAtKickoff('PASS_TO_DEF');
    submitDuelChoice(m1, 'u3', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m1, 'u4', 'FACING', 'KEEP');
    submitDuelChoice(m1, 'u3', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m1, 'u5', 'FACING', 'KEEP');
    expect(m1.duel?.kind).toBe('DEF_ATTACKING_VS_DEF');

    submitDuelChoice(m1, 'u3', 'POSSESSION', 'LONG_SHOT');
    submitDuelChoice(m1, 'u6', 'FACING', 'LONG_SHOT');
    expect(m1.teams[1].defReturningTurns).toBe(2);
    expect(m1.duel?.possessingTeam).toBe(2);
    expect(m1.duel?.kind).toBe('DEF_VS_ATK');

    // Team 2 launches Long Pass to ATK while Team 1 DEF still has 1 turn left -> MID u2 covers!
    submitDuelChoice(m1, 'u6', 'POSSESSION', 'LONG_PASS_TO_ATK');
    submitDuelChoice(m1, 'u1', 'FACING', 'DRIBBLE');
    expect(m1.teams[1].defReturningTurns).toBe(1);
    expect(m1.duel?.kind).toBe('ATK_VS_DEF');
    const coverOpts = getDuelOptionSet(m1);
    expect(coverOpts.isEmergencyCover).toBe(true);
    expect(coverOpts.effectiveFacingSlot.userId).toBe('u2');

    // 2. MID Dribble intercepted by DEF -> DEF_VS_ATK
    const m2 = startAtKickoff('PASS_TO_MID');
    submitDuelChoice(m2, 'u2', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m2, 'u5', 'FACING', 'PASS_TO_ATK');
    expect(m2.duel?.kind).toBe('MID_VS_DEF');

    submitDuelChoice(m2, 'u2', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m2, 'u6', 'FACING', 'DRIBBLE');
    expect(m2.duel?.kind).toBe('DEF_VS_ATK');
    expect(m2.duel?.possessingTeam).toBe(2);

    // 3. DEF Dribble in attacking zone loses possession (interception OR tackle) -> winning DEF faces opp ATK (DEF_VS_ATK)
    const m3 = startAtKickoff('PASS_TO_DEF');
    submitDuelChoice(m3, 'u3', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m3, 'u4', 'FACING', 'KEEP');
    submitDuelChoice(m3, 'u3', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m3, 'u5', 'FACING', 'KEEP');
    expect(m3.duel?.kind).toBe('DEF_ATTACKING_VS_DEF');
    submitDuelChoice(m3, 'u3', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m3, 'u6', 'FACING', 'DRIBBLE');
    expect(m3.duel?.kind).toBe('DEF_VS_ATK');
    expect(m3.duel?.possessingTeam).toBe(2);
    expect(getDuelOptionSet(m3).possessionSlot.userId).toBe('u6');
    expect(getDuelOptionSet(m3).effectiveFacingSlot.userId).toBe('u1');

    const m3Tackle = startAtKickoff('PASS_TO_DEF');
    submitDuelChoice(m3Tackle, 'u3', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m3Tackle, 'u4', 'FACING', 'KEEP');
    submitDuelChoice(m3Tackle, 'u3', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m3Tackle, 'u5', 'FACING', 'KEEP');
    submitDuelChoice(m3Tackle, 'u3', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m3Tackle, 'u6', 'FACING', 'TACKLE');
    expect(m3Tackle.duel?.kind).toBe('DEF_VS_ATK');
    expect(m3Tackle.duel?.possessingTeam).toBe(2);
    expect(getDuelOptionSet(m3Tackle).possessionSlot.userId).toBe('u6');
    expect(getDuelOptionSet(m3Tackle).effectiveFacingSlot.userId).toBe('u1');
  });

  it('clears prior passer on Free Kick fouls so direct Free Kick goals award zero assists', () => {
    const match = startAtKickoff('PASS_TO_DEF');
    submitDuelChoice(match, 'u3', 'POSSESSION', 'PASS_TO_MID');
    submitDuelChoice(match, 'u4', 'FACING', 'DRIBBLE');
    expect(match.lastPasserUserId).toBe('u3');

    submitDuelChoice(match, 'u2', 'POSSESSION', 'PASS_TO_ATK');
    submitDuelChoice(match, 'u5', 'FACING', 'TACKLE');
    expect(match.captainPick?.kind).toBe('FREE_KICK');
    expect(match.lastPasserUserId).toBeNull();

    pickSetPiecePlayer(match, 'u1', 'ATK');
    submitShotChoice(match, 'u1', 'Curve');
    submitSaveAttempt(match, 'u6', 'Knuckle');
    submitSaveAttempt(match, 'u6', 'Low Driven');
    const fkGoal = submitSaveAttempt(match, 'u6', 'Power');
    expect(fkGoal.triggeredGoal?.assistId).toBeNull();
    expect(match.stats.u3?.assists).toBe(0);
  });

  it('locks a player duel choice once selected so it cannot be changed', () => {
    const match = startAtKickoff('PASS_TO_MID');
    expect(submitDuelChoice(match, 'u2', 'POSSESSION', 'PASS_TO_ATK').ok).toBe(true);
    expect(submitDuelChoice(match, 'u2', 'POSSESSION', 'DRIBBLE').ok).toBe(false);
    const lockedPrompt = buildActivePhasePayload(match, 99999);
    expect(lockedPrompt?.components[0]?.toJSON().components[0]?.disabled).toBe(true);
    expect(lockedPrompt?.components[1]?.toJSON().components[0]?.disabled).toBe(false);
    expect(submitDuelChoice(match, 'u5', 'FACING', 'DRIBBLE').ok).toBe(true);
    expect(match.duel?.kind).toBe('ATK_VS_DEF');
  });

  it('resets defReturningTurns on Free Kick / Penalty fouls so DEF saves with 3 tries instead of MID with 2', () => {
    const m = startAtKickoff('PASS_TO_DEF');
    m.teams[1].defReturningTurns = 2;
    m.duel = { kind: 'MID_VS_MID', possessingTeam: 2, possessionRole: 'MID', facingRole: 'MID', keepUpgrade: null, possessionChoice: null, facingChoice: null };
    submitDuelChoice(m, 'u5', 'POSSESSION', 'PASS_TO_ATK');
    submitDuelChoice(m, 'u2', 'FACING', 'TACKLE');
    expect(m.captainPick?.kind).toBe('FREE_KICK');
    expect(m.teams[1].defReturningTurns).toBe(0);

    pickSetPiecePlayer(m, 'u4', 'ATK');
    submitShotChoice(m, 'u4', 'Curve');
    expect(m.saving?.saverRole).toBe('DEF');
    expect(m.saving?.saverUserId).toBe('u3');
    expect(m.saving?.maxAttempts).toBe(3);
  });
});
