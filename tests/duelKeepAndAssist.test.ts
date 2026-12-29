import { describe, expect, it } from 'vitest';
import {
  apply5v5SpecialOutcome,
  chooseTossOption,
  createMatch,
  getDuelOptionSet,
  joinMatch,
  performToss,
  setFormation5v5,
  startMatch,
  submitDuelChoice,
  submitKickoff,
  submitSaveAttempt,
  submitShotChoice,
} from '../src/engine/stateMachine.js';
import type { MatchState } from '../src/types/match.js';
import { createFullMatch, makeUser } from './helpers.js';

function startStandard3v3(kickoff: 'PASS_TO_MID' | 'PASS_TO_DEF' = 'PASS_TO_MID'): MatchState {
  const m = createFullMatch('u1');
  expect(performToss(m, 'u1', () => 0.1).ok).toBe(true);
  expect(chooseTossOption(m, 'u1', 'CENTRE').ok).toBe(true);
  expect(startMatch(m, 'u1').ok).toBe(true);
  expect(submitKickoff(m, 'u1', kickoff).ok).toBe(true);
  return m;
}

function scoreWithActiveShot(m: MatchState, shooterId: string, gkId: string): void {
  const opts = [...(m.shooting?.options ?? [])];
  expect(opts.length).toBeGreaterThanOrEqual(4);
  const chosen = opts[0]!;
  const misses = opts.slice(1, 4);
  expect(submitShotChoice(m, shooterId, chosen).ok).toBe(true);
  for (const miss of misses) {
    submitSaveAttempt(m, gkId, miss);
  }
}

describe('Duel KEEP Lay-Offs, Interceptions, Assists & 5v5 Transitions', () => {
  it('MID_VS_DEF KEEP passes to ATK cleanly and credits assist when ATK scores', () => {
    const m = startStandard3v3('PASS_TO_MID');
    expect(submitDuelChoice(m, 'u2', 'POSSESSION', 'DRIBBLE').ok).toBe(true);
    expect(submitDuelChoice(m, 'u5', 'FACING', 'PASS_TO_DEF').ok).toBe(true);
    expect(m.duel?.kind).toBe('MID_VS_DEF');
    expect(getDuelOptionSet(m).possessionSlot.slot).toBe(2);

    expect(submitDuelChoice(m, 'u2', 'POSSESSION', 'KEEP').ok).toBe(true);
    expect(submitDuelChoice(m, 'u6', 'FACING', 'PASS_BACK').ok).toBe(true);
    expect(m.duel?.possessingTeam).toBe(1);
    expect(m.duel?.kind).toBe('ATK_VS_DEF');
    expect(getDuelOptionSet(m).possessionSlot.slot).toBe(1);
    expect(m.stats['u2']?.possessionLost).toBe(0);
    expect(m.stats['u2']?.passesCompleted).toBeGreaterThanOrEqual(1);
    expect(m.lastPasserUserId).toBe('u2');

    expect(submitDuelChoice(m, 'u1', 'POSSESSION', 'DRIBBLE').ok).toBe(true);
    expect(submitDuelChoice(m, 'u6', 'FACING', 'PASS_BACK').ok).toBe(true);
    expect(m.subPhase).toBe('SHOOTING');
    scoreWithActiveShot(m, 'u1', 'u6');

    expect(m.stats['u1']?.goals).toBe(1);
    expect(m.stats['u2']?.assists).toBe(1);
  });

  it('DEF_MIDFIELD_VS_MID KEEP lays off to MID (no turnover when MID guesses PTA) and credits DEF assist if MID scores', () => {
    const m = startStandard3v3('PASS_TO_DEF');
    expect(submitDuelChoice(m, 'u3', 'POSSESSION', 'DRIBBLE').ok).toBe(true);
    expect(submitDuelChoice(m, 'u4', 'FACING', 'PASS_TO_MID').ok).toBe(true);
    expect(m.duel?.kind).toBe('DEF_MIDFIELD_VS_MID');
    expect(getDuelOptionSet(m).possessionSlot.slot).toBe(3);

    expect(submitDuelChoice(m, 'u3', 'POSSESSION', 'KEEP').ok).toBe(true);
    expect(submitDuelChoice(m, 'u5', 'FACING', 'PASS_TO_ATK').ok).toBe(true);
    expect(m.duel?.possessingTeam).toBe(1);
    expect(m.duel?.kind).toBe('MID_VS_MID');
    expect(getDuelOptionSet(m).possessionSlot.slot).toBe(2);
    expect(m.stats['u3']?.possessionLost).toBe(0);
    expect(m.stats['u5']?.interceptions).toBe(0);
    expect(m.lastPasserUserId).toBe('u3');

    // DEF dribbles -> MID gets ball and scores via LONG_SHOT -> DEF gets Assist
    expect(submitDuelChoice(m, 'u2', 'POSSESSION', 'DRIBBLE').ok).toBe(true);
    expect(submitDuelChoice(m, 'u5', 'FACING', 'PASS_TO_DEF').ok).toBe(true);
    expect(m.duel?.kind).toBe('MID_VS_DEF');
    expect(submitDuelChoice(m, 'u2', 'POSSESSION', 'LONG_SHOT').ok).toBe(true);
    expect(submitDuelChoice(m, 'u6', 'FACING', 'PASS_BACK').ok).toBe(true);
    expect(m.subPhase).toBe('SHOOTING');
    scoreWithActiveShot(m, 'u2', 'u6');

    expect(m.stats['u2']?.goals).toBe(1);
    expect(m.stats['u3']?.assists).toBe(1);
  });

  it('DEF_MIDFIELD_VS_MID KEEP still loses possession when opposing MID correctly guesses KEEP', () => {
    const m = startStandard3v3('PASS_TO_DEF');
    expect(submitDuelChoice(m, 'u3', 'POSSESSION', 'DRIBBLE').ok).toBe(true);
    expect(submitDuelChoice(m, 'u4', 'FACING', 'PASS_TO_MID').ok).toBe(true);
    expect(m.duel?.kind).toBe('DEF_MIDFIELD_VS_MID');

    expect(submitDuelChoice(m, 'u3', 'POSSESSION', 'KEEP').ok).toBe(true);
    expect(submitDuelChoice(m, 'u5', 'FACING', 'KEEP').ok).toBe(true);
    expect(m.duel?.possessingTeam).toBe(2);
    expect(m.duel?.kind).toBe('MID_VS_MID');
    expect(m.duel?.possessionSlot).toBe(5);
    expect(m.stats['u5']?.interceptions).toBe(1);
    expect(m.stats['u3']?.possessionLost).toBe(1);
    expect(m.lastPasserUserId).toBeNull();
  });

  it('DEF_ATTACKING_VS_DEF KEEP lays off to ATK and credits DEF assist when ATK scores', () => {
    const m = startStandard3v3('PASS_TO_MID');
    m.duel = {
      kind: 'DEF_ATTACKING_VS_DEF',
      possessingTeam: 1,
      possessionRole: 'DEF',
      facingRole: 'DEF',
      possessionSlot: 3,
      facingSlot: 6,
      keepUpgrade: null,
      possessionChoice: null,
      facingChoice: null,
    };

    const optSet = getDuelOptionSet(m);
    expect(optSet.possessionOptions.map((o) => o.id)).toContain('KEEP');
    expect(submitDuelChoice(m, 'u3', 'POSSESSION', 'KEEP').ok).toBe(true);
    expect(submitDuelChoice(m, 'u6', 'FACING', 'PASS_BACK').ok).toBe(true);
    expect(m.duel?.possessingTeam).toBe(1);
    expect(m.duel?.kind).toBe('ATK_VS_DEF');
    expect(getDuelOptionSet(m).possessionSlot.slot).toBe(1);
    expect(m.lastPasserUserId).toBe('u3');

    expect(submitDuelChoice(m, 'u1', 'POSSESSION', 'DRIBBLE').ok).toBe(true);
    expect(submitDuelChoice(m, 'u6', 'FACING', 'PASS_BACK').ok).toBe(true);
    scoreWithActiveShot(m, 'u1', 'u6');

    expect(m.stats['u1']?.goals).toBe(1);
    expect(m.stats['u3']?.assists).toBe(1);
  });

  it('5v5 routes KEEP to vertical ATK wing partner, PASS_RIGHT into MID_VS_DEF faces DEF, and CLEAR interception clears lastPasser', () => {
    const m = createMatch({ id: 'm5k', guildId: 'g1', channelId: 'c1', hostId: 'u1', mode: 'Classic', teamSize: '5v5' });
    for (let i = 1; i <= 10; i++) joinMatch(m, makeUser(`u${i}`));
    expect(setFormation5v5(m, 'u1', '2-2-1').ok).toBe(true);
    expect(setFormation5v5(m, 'u6', '2-1-2').ok).toBe(true);
    expect(performToss(m, 'u1', () => 0.1).ok).toBe(true);
    expect(chooseTossOption(m, 'u1', 'CENTRE').ok).toBe(true);
    expect(startMatch(m, 'u1').ok).toBe(true);

    // RM (slot 4) KEEP in MID_VS_DEF -> RW (slot 2) in ATK_VS_DEF
    m.subPhase = 'DUEL';
    m.duel = {
      kind: 'MID_VS_DEF',
      possessingTeam: 1,
      possessionRole: 'MID',
      facingRole: 'DEF',
      possessionSlot: 4,
      facingSlot: 9,
      keepUpgrade: null,
      possessionChoice: null,
      facingChoice: null,
    };
    expect(submitDuelChoice(m, 'u4', 'POSSESSION', 'KEEP').ok).toBe(true);
    expect(submitDuelChoice(m, 'u9', 'FACING', 'LONG_SHOT').ok).toBe(true);
    expect(m.duel?.kind).toBe('ATK_VS_DEF');
    expect(m.duel?.possessionSlot).toBe(2);
    expect(m.lastPasserUserId).toBe('u4');

    // 2-2-1 LM (slot 3) PASS_RIGHT vs 2-1-2 CM (slot 8) -> MID_VS_DEF must face DEF (not CM)
    m.lastPasserUserId = null;
    m.duel = {
      kind: 'MID_VS_MID',
      possessingTeam: 1,
      possessionRole: 'MID',
      facingRole: 'MID',
      possessionSlot: 3,
      facingSlot: 8,
      keepUpgrade: null,
      possessionChoice: null,
      facingChoice: null,
    };
    expect(submitDuelChoice(m, 'u3', 'POSSESSION', 'PASS_RIGHT').ok).toBe(true);
    expect(submitDuelChoice(m, 'u8', 'FACING', 'DRIBBLE').ok).toBe(true);
    expect(m.duel?.kind).toBe('MID_VS_DEF');
    expect(m.duel?.possessionSlot).toBe(4);
    expect(getDuelOptionSet(m).effectiveFacingSlot.position).toBe('DEF');

    // CLEAR intercepted by CM clears stale lastPasserUserId
    m.lastPasserUserId = 'u2';
    m.lastPasserTeam = 1;
    m.duel = {
      kind: 'DEF_VS_ATK',
      possessingTeam: 1,
      possessionRole: 'DEF',
      facingRole: 'ATK',
      possessionSlot: 5,
      facingSlot: 6,
      keepUpgrade: null,
      possessionChoice: null,
      facingChoice: null,
    };
    const clrRes = apply5v5SpecialOutcome(m, m.slots[5]!, m.slots[6]!, 'CLEAR', 99999, () => 0.9);
    expect(clrRes?.ok).toBe(true);
    expect(m.duel?.possessingTeam).toBe(2);
    expect(m.lastPasserUserId).toBeNull();
    expect(m.lastPasserTeam).toBeNull();
  });
});
