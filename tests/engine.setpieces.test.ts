import { describe, expect, it } from 'vitest';
import { buildActivePhasePayload } from '../src/discord/turnEmbeds.js';
import { buildShootoutPromptPayload } from '../src/discord/shootoutEmbeds.js';
import {
  chooseTossOption,
  performToss,
  pickSetPiecePlayer,
  resumeSecondHalf,
  startMatch,
  submitCornerInterceptChoice,
  submitCornerPass,
  submitDuelChoice,
  submitKickoff,
  submitSaveAttempt,
  submitShootoutSave,
  submitShootoutShot,
  submitShotChoice,
  substitutePlayer,
} from '../src/engine/stateMachine.js';
import { createFullMatch, makeUser } from './helpers.js';

function startAtAtkVsDef() {
  const match = createFullMatch('u1');
  performToss(match, 'u1', () => 0.1);
  chooseTossOption(match, 'u1', 'CENTRE');
  startMatch(match, 'u1');
  submitKickoff(match, 'u1', 'PASS_TO_MID');
  submitDuelChoice(match, 'u2', 'POSSESSION', 'PASS_TO_ATK');
  submitDuelChoice(match, 'u5', 'FACING', 'DRIBBLE');
  return match;
}

describe('Shooting, Saves, Set Pieces, Half-Time & Full 28-Turn Match', () => {
  it('handles 3-try save outcomes: 1st/2nd save -> DEF possession, 3rd save -> Corner -> Header -> Goal with Assist', () => {
    // 1. Save on 2nd try
    const m1 = startAtAtkVsDef();
    submitDuelChoice(m1, 'u1', 'POSSESSION', 'DRIBBLE'); // 10 shots
    submitDuelChoice(m1, 'u6', 'FACING', 'LONG_SHOT');
    expect(m1.shooting?.options.length).toBe(10);

    submitShotChoice(m1, 'u1', 'Finesse');
    expect(m1.subPhase).toBe('SAVING');

    const miss1 = submitSaveAttempt(m1, 'u6', 'Centre');
    expect(miss1.phaseChanged).toBe(false);
    expect(m1.saving?.attempt).toBe(2);

    const save2 = submitSaveAttempt(m1, 'u6', 'Finesse');
    expect(save2.phaseChanged).toBe(true);
    expect(m1.duel?.possessingTeam).toBe(2);
    expect(m1.duel?.kind).toBe('DEF_VS_ATK');
    expect(m1.stats['u6']?.saves).toBe(1);

    // 2. Save on 3rd try -> Corner -> 3 defenders miss -> Header -> 3 misses -> Goal -> Kick-Off!
    const m2 = startAtAtkVsDef();
    submitDuelChoice(m2, 'u1', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m2, 'u6', 'FACING', 'LONG_SHOT');
    submitShotChoice(m2, 'u1', 'Chip');
    submitSaveAttempt(m2, 'u6', 'Centre');
    submitSaveAttempt(m2, 'u6', 'Top Right');
    const save3 = submitSaveAttempt(m2, 'u6', 'Chip');

    expect(save3.phaseChanged).toBe(true);
    expect(m2.subPhase).toBe('SET_PIECE_CAPTAIN_PICK');
    expect(m2.captainPick?.kind).toBe('CORNER_KICK');

    // Captain u1 picks MID u2 to take corner
    pickSetPiecePlayer(m2, 'u1', 'MID');
    expect(m2.subPhase).toBe('CORNER_PASS');
    expect(m2.cornerPass?.options).toContain('Lob Pass to ATK');

    submitCornerPass(m2, 'u2', 'Lob Pass to ATK');
    expect(m2.subPhase).toBe('CORNER_INTERCEPT');
    expect(m2.cornerIntercept?.currentRole).toBe('ATK');

    // Wrong order: MID u5 and DEF u6 cannot guess before ATK u4
    expect(submitCornerInterceptChoice(m2, 'u5', 'Ground Pass to ATK').ok).toBe(false);
    expect(submitCornerInterceptChoice(m2, 'u6', 'Ground Pass to ATK').ok).toBe(false);

    // Sequential: ATK u4 misses -> MID u5 misses -> DEF u6 misses -> Header shot!
    const atkMiss = submitCornerInterceptChoice(m2, 'u4', 'Ground Pass to ATK');
    expect(atkMiss.phaseChanged).toBe(false);
    expect(m2.cornerIntercept?.currentRole).toBe('MID');

    const midMiss = submitCornerInterceptChoice(m2, 'u5', 'Ground Pass to DEF');
    expect(midMiss.phaseChanged).toBe(false);
    expect(m2.cornerIntercept?.currentRole).toBe('DEF');

    const ciRes = submitCornerInterceptChoice(m2, 'u6', 'Lob Pass to DEF');
    expect(ciRes.phaseChanged).toBe(true);
    expect(m2.subPhase).toBe('SHOOTING');
    expect(m2.shooting?.context).toBe('CORNER_HEADER');
    expect(m2.shooting?.options.length).toBe(7);

    submitShotChoice(m2, 'u1', 'Power Header');
    submitSaveAttempt(m2, 'u6', 'Diving Header');
    submitSaveAttempt(m2, 'u6', 'Glancing Header');
    const goalRes = submitSaveAttempt(m2, 'u6', 'Looping Header');

    expect(goalRes.triggeredGoal).toEqual({
      scoringTeam: 1,
      scorerId: 'u1',
      assistId: 'u2',
      shotName: 'Power Header',
    });
    expect(m2.teams[1].score).toBe(1);
    expect(m2.stats['u1']?.goals).toBe(1);
    expect(m2.stats['u2']?.assists).toBe(1);
    expect(m2.subPhase).toBe('KICKOFF');
    expect(m2.kickoffTeam).toBe(2);

    // Kick-off works immediately after goal for Team 2 ATK (u4)
    const postGoalKickoff = submitKickoff(m2, 'u4', 'PASS_TO_MID');
    expect(postGoalKickoff.ok).toBe(true);
    expect(m2.subPhase).toBe('DUEL');
    expect(m2.duel?.kind).toBe('MID_VS_MID');
    expect(m2.duel?.possessingTeam).toBe(2);
  });

  it('handles sequential Corner interception: ATK -> ATK_VS_DEF, MID -> MID_VS_MID', () => {
    const match = startAtAtkVsDef();
    submitDuelChoice(match, 'u1', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(match, 'u6', 'FACING', 'LONG_SHOT');
    submitShotChoice(match, 'u1', 'Centre');
    submitSaveAttempt(match, 'u6', 'Top Right');
    submitSaveAttempt(match, 'u6', 'Top Left');
    submitSaveAttempt(match, 'u6', 'Centre');

    pickSetPiecePlayer(match, 'u1', 'DEF');
    submitCornerPass(match, 'u3', 'Ground Pass to ATK');
    // ATK intercepts on first guess -> normal ATK_VS_DEF!
    const atkIntercept = submitCornerInterceptChoice(match, 'u4', 'Ground Pass to ATK');
    expect(atkIntercept.phaseChanged).toBe(true);
    expect(match.subPhase).toBe('DUEL');
    expect(match.duel?.kind).toBe('ATK_VS_DEF');
    expect(match.duel?.possessingTeam).toBe(2);

    // Second scenario: ATK misses -> MID intercepts on second guess -> normal MID_VS_MID!
    const m2 = startAtAtkVsDef();
    submitDuelChoice(m2, 'u1', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m2, 'u6', 'FACING', 'LONG_SHOT');
    submitShotChoice(m2, 'u1', 'Centre');
    submitSaveAttempt(m2, 'u6', 'Top Right');
    submitSaveAttempt(m2, 'u6', 'Top Left');
    submitSaveAttempt(m2, 'u6', 'Centre');
    pickSetPiecePlayer(m2, 'u1', 'DEF');
    submitCornerPass(m2, 'u3', 'Lob Pass to ATK');
    submitCornerInterceptChoice(m2, 'u4', 'Ground Pass to ATK');
    const midIntercept = submitCornerInterceptChoice(m2, 'u5', 'Lob Pass to ATK');
    expect(midIntercept.phaseChanged).toBe(true);
    expect(m2.duel?.kind).toBe('MID_VS_MID');
    expect(m2.duel?.possessingTeam).toBe(2);
  });

  it('handles Free Kick (4 choices) and Penalty (8 choices) using dropdown menus', () => {
    const match = startAtAtkVsDef();
    submitDuelChoice(match, 'u1', 'POSSESSION', 'PASS_BACK');
    submitDuelChoice(match, 'u6', 'FACING', 'TACKLE');
    expect(match.captainPick?.kind).toBe('PENALTY');

    // Captain taker selection renders as a StringSelectMenu dropdown (component type 3)
    const penPickPrompt = buildActivePhasePayload(match, 99999);
    const penRowJson = penPickPrompt?.components?.[0]?.toJSON();
    expect(penRowJson?.components[0]?.type).toBe(3);

    pickSetPiecePlayer(match, 'u1', 'ATK');
    expect(match.shooting?.options.length).toBe(8);
    expect(match.shooting?.options).toContain('Panenka');

    const penShootPrompt = buildActivePhasePayload(match, 99999);
    expect(penShootPrompt?.components?.[0]?.toJSON().components[0]?.type).toBe(3);

    // Free Kick captain selection & shooting also render as StringSelectMenu dropdowns
    match.subPhase = 'SET_PIECE_CAPTAIN_PICK';
    match.shooting = null;
    match.captainPick = { kind: 'FREE_KICK', team: 1, reason: 'Foul' };
    const fkPickPrompt = buildActivePhasePayload(match, 99999);
    expect(fkPickPrompt?.components?.[0]?.toJSON().components[0]?.type).toBe(3);

    // Shootout captain pick also uses StringSelectMenu dropdown (type 3)
    match.status = 'PENALTY_SHOOTOUT';
    match.shootout = {
      round: 1, kicksInRound: 0, firstTeam: 1, kickingTeam: 1, stage: 'CAPTAIN_PICK',
      shooterRole: null, shooterUserId: null, chosenDirection: null,
      usedRolesThisCycle: { 1: [], 2: [] }, scores: { 1: 0, 2: 0 }, kicksTaken: { 1: 0, 2: 0 },
      history: [], winnerTeam: null,
    };
    const soPrompt = buildShootoutPromptPayload(match, 99999);
    expect(soPrompt?.components?.[0]?.toJSON().components[0]?.type).toBe(3);
  });

  it('runs a complete 28-turn match with Half-Time at Turn 14 and Full-Time at Turn 28', () => {
    const match = createFullMatch('u1');
    performToss(match, 'u1', () => 0.1); // Team 1 wins
    chooseTossOption(match, 'u1', 'CENTRE'); // Team 1 1st half, Team 2 2nd half
    startMatch(match, 'u1');
    submitKickoff(match, 'u1', 'PASS_TO_MID');

    // Play 14 turns (1st half) by alternating MID passes without interception
    for (let t = 1; t <= 14; t++) {
      expect(match.turn).toBe(t);
      const posUser = match.duel!.possessingTeam === 1 ? 'u2' : 'u5';
      const facUser = match.duel!.possessingTeam === 1 ? 'u5' : 'u2';
      // Keep match in MID_VS_MID via interception so turns advance cleanly 1 by 1
      submitDuelChoice(match, posUser, 'POSSESSION', 'PASS_TO_ATK');
      const res = submitDuelChoice(match, facUser, 'FACING', 'PASS_TO_ATK');
      if (t === 14) {
        expect(res.triggeredHalftime).toBe(true);
        expect(match.status).toBe('HALFTIME');
      } else {
        expect(match.status).toBe('IN_PROGRESS');
      }
    }

    // Resume 2nd half -> Team 2 kicks off at Turn 15 (46')
    const resumeRes = resumeSecondHalf(match);
    expect(resumeRes.ok).toBe(true);
    expect(match.turn).toBe(15);
    expect(match.kickoffTeam).toBe(2);
    submitKickoff(match, 'u4', 'PASS_TO_MID');

    // Play turns 15..28 (2nd half)
    for (let t = 15; t <= 28; t++) {
      expect(match.turn).toBe(t);
      const posUser = match.duel!.possessingTeam === 1 ? 'u2' : 'u5';
      const facUser = match.duel!.possessingTeam === 1 ? 'u5' : 'u2';
      submitDuelChoice(match, posUser, 'POSSESSION', 'PASS_TO_ATK');
      const res = submitDuelChoice(match, facUser, 'FACING', 'PASS_TO_ATK');
      if (t === 28) {
        expect(res.triggeredFulltime).toBe(true);
        expect(match.status).toBe('FINISHED');
      }
    }
  });

  it('transfers active control, stats, and prompt refresh when /sub happens mid-shot, mid-save, or in shootout', () => {
    const m = startAtAtkVsDef();
    // u2 is MID, make u2 Team 1 captain so u2 can sub u1 out right during SHOOTING
    m.teams[1].captainPosition = 'MID';
    submitDuelChoice(m, 'u1', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m, 'u6', 'FACING', 'LONG_SHOT');
    expect(m.subPhase).toBe('SHOOTING');
    expect(m.stats.u1?.shotsTaken).toBe(1);

    // Sub u1 (offline shooter) -> u7 mid-SHOOTING!
    const subShot = substitutePlayer(m, 'u2', 'ATK', makeUser('u7'));
    expect(subShot.ok).toBe(true);
    expect(subShot.refreshActivePrompt).toBe(true);
    expect(m.shooting?.shooterUserId).toBe('u7');
    expect(m.stats.u1?.shotsTaken).toBe(0);
    expect(m.stats.u7?.shotsTaken).toBe(1);
    expect(submitShotChoice(m, 'u1', 'Top Right').ok).toBe(false);
    expect(submitShotChoice(m, 'u7', 'Top Right').ok).toBe(true);

    // Sub defending GK u6 -> u8 right during SAVING (by Team 2 captain u4)
    expect(m.subPhase).toBe('SAVING');
    const subGk = substitutePlayer(m, 'u4', 'DEF', makeUser('u8'));
    expect(subGk.ok).toBe(true);
    expect(subGk.refreshActivePrompt).toBe(true);
    expect(m.saving?.saverUserId).toBe('u8');
    expect(submitSaveAttempt(m, 'u6', 'Top Right').ok).toBe(false);
    const saved = submitSaveAttempt(m, 'u8', 'Top Right');
    expect(saved.ok).toBe(true);
    expect(m.stats.u8?.saves).toBe(1);

    // Sub during PENALTY_SHOOTOUT STRIKER_PICK
    m.status = 'PENALTY_SHOOTOUT';
    m.shootout = {
      round: 1, kicksInRound: 0, firstTeam: 1, kickingTeam: 1, stage: 'STRIKER_PICK',
      shooterRole: 'DEF', shooterSlot: 3, shooterUserId: 'u3', chosenDirection: null,
      usedRolesThisCycle: { 1: [], 2: [] }, scores: { 1: 0, 2: 0 }, kicksTaken: { 1: 0, 2: 0 },
      history: [], winnerTeam: null,
    };
    const subSo = substitutePlayer(m, 'u2', 'DEF', makeUser('u9'));
    expect(subSo.ok).toBe(true);
    expect(subSo.refreshActivePrompt).toBe(true);
    expect(m.shootout.shooterUserId).toBe('u9');
    expect(submitShootoutShot(m, 'u9', 'LEFT').ok).toBe(true);
    expect(submitShootoutSave(m, 'u8', 'RIGHT').ok).toBe(true);
  });

  it('awards zero assists on Penalty goals after an earlier pass', () => {
    const mPen = startAtAtkVsDef();
    expect(mPen.lastPasserUserId).toBe('u2');
    submitDuelChoice(mPen, 'u1', 'POSSESSION', 'PASS_BACK');
    submitDuelChoice(mPen, 'u6', 'FACING', 'TACKLE');
    expect(mPen.lastPasserUserId).toBeNull();
    pickSetPiecePlayer(mPen, 'u1', 'ATK');
    submitShotChoice(mPen, 'u1', 'Panenka');
    submitSaveAttempt(mPen, 'u6', 'Power');
    submitSaveAttempt(mPen, 'u6', 'Placement');
    const penGoal = submitSaveAttempt(mPen, 'u6', 'Slow Roll');
    expect(penGoal.triggeredGoal?.assistId).toBeNull();
    expect(mPen.stats.u2?.assists).toBe(0);
  });
});
