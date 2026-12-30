import { describe, expect, it } from 'vitest';
import { buildActivePhasePayload } from '../src/discord/turnEmbeds.js';
import { SIX_HEADER_SHOTS } from '../src/engine/constants.js';
import {
  chooseTossOption,
  getDuelOptionSet,
  performToss,
  pickSetPiecePlayer,
  selectFreeKickMode,
  startMatch,
  stepBotTurn,
  submitCornerInterceptChoice,
  submitCornerPass,
  submitDuelChoice,
  submitKickoff,
  submitSaveAttempt,
  submitShotChoice,
} from '../src/engine/stateMachine.js';
import { createFullMatch } from './helpers.js';

function startAfterMidfieldFoul() {
  const match = createFullMatch('u1');
  performToss(match, 'u1', () => 0.1);
  chooseTossOption(match, 'u1', 'CENTRE');
  startMatch(match, 'u1');
  submitKickoff(match, 'u1', 'PASS_TO_MID');
  submitDuelChoice(match, 'u2', 'POSSESSION', 'PASS_TO_ATK');
  submitDuelChoice(match, 'u5', 'FACING', 'TACKLE');
  return match;
}

describe('Direct & Indirect Free Kick Mechanism', () => {
  it('presents Direct vs Indirect dropdown then taker dropdown, and resolves Direct 4-shot with standard Try #1/#2 save & Try #3 corner', () => {
    const mCorner = startAfterMidfieldFoul();
    mCorner.matchVenue = { stadium: 'Wembley Stadium, England', pitch: 'Lush', weather: 'Sunny', tempC: 25, referee: 'Taylor' };
    expect(mCorner.subPhase).toBe('SET_PIECE_CAPTAIN_PICK');
    expect(mCorner.captainPick?.kind).toBe('FREE_KICK');

    // Step 1: Direct vs Indirect dropdown
    const modePrompt = buildActivePhasePayload(mCorner, 99999);
    const modeMenu = modePrompt?.components?.[0]?.toJSON().components[0] as { type: number; custom_id: string; options: Array<{ value: string }> };
    expect(modeMenu.type).toBe(3);
    expect(modeMenu.custom_id).toContain(':fk_mode');
    expect(modeMenu.options.map((o) => o.value)).toEqual(['DIRECT', 'INDIRECT']);

    // Wrong actor cannot choose mode
    expect(selectFreeKickMode(mCorner, 'u4', 'DIRECT').ok).toBe(false);
    const modeRes = selectFreeKickMode(mCorner, 'u1', 'DIRECT');
    expect(modeRes.ok).toBe(true);
    expect(modeRes.phaseChanged).toBe(false);

    // Step 2: Taker dropdown
    const takerPrompt = buildActivePhasePayload(mCorner, 99999);
    const takerMenu = takerPrompt?.components?.[0]?.toJSON().components[0] as { type: number; custom_id: string };
    expect(takerMenu.type).toBe(3);
    expect(takerMenu.custom_id).toContain(':setpiece_pick');

    pickSetPiecePlayer(mCorner, 'u1', 'ATK');
    expect(mCorner.subPhase).toBe('SHOOTING');
    expect(mCorner.shooting?.options.length).toBe(4);
    submitShotChoice(mCorner, 'u1', 'Curve');

    // Miss Try #1 & #2, save on Try #3 (Sunny) -> Corner Kick!
    expect(submitSaveAttempt(mCorner, 'u6', 'Knuckle').phaseChanged).toBe(false);
    expect(submitSaveAttempt(mCorner, 'u6', 'Power').phaseChanged).toBe(false);
    const cornerRes = submitSaveAttempt(mCorner, 'u6', 'Curve');
    expect(cornerRes.phaseChanged).toBe(true);
    expect(cornerRes.gifEvent).toBe('corner_save');
    expect(mCorner.subPhase).toBe('SET_PIECE_CAPTAIN_PICK');
    expect(mCorner.captainPick?.kind).toBe('CORNER_KICK');
    expect(mCorner.captainPick?.team).toBe(1);

    // Save on Try #1 or Try #2 (Sunny) -> Defender holds cleanly with free_kick_save!
    const mSave = startAfterMidfieldFoul();
    mSave.matchVenue = { stadium: 'Wembley Stadium, England', pitch: 'Lush', weather: 'Sunny', tempC: 25, referee: 'Taylor' };
    selectFreeKickMode(mSave, 'u1', 'DIRECT');
    pickSetPiecePlayer(mSave, 'u1', 'ATK');
    submitShotChoice(mSave, 'u1', 'Power');
    expect(submitSaveAttempt(mSave, 'u6', 'Curve').phaseChanged).toBe(false);
    const holdRes = submitSaveAttempt(mSave, 'u6', 'Power');
    expect(holdRes.phaseChanged).toBe(true);
    expect(holdRes.gifEvent).toBe('free_kick_save');
    expect(mSave.subPhase).toBe('DUEL');
    expect(mSave.duel?.possessingTeam).toBe(2);
    expect(mSave.duel?.kind).toBe('DEF_VS_ATK');
  });

  it('runs Indirect 5-option pass to teammate -> 6-header shot with taker assist, or interception', () => {
    const match = startAfterMidfieldFoul();
    selectFreeKickMode(match, 'u1', 'INDIRECT');
    pickSetPiecePlayer(match, 'u1', 'MID');
    expect(match.subPhase).toBe('CORNER_PASS');
    expect(match.cornerPass?.kind).toBe('INDIRECT_FK');
    expect(match.cornerPass?.options.length).toBe(5);

    const passPrompt = buildActivePhasePayload(match, 99999);
    expect(passPrompt?.embeds?.[0]?.toJSON().author?.name).toContain('Indirect Free Kick');

    const passRes = submitCornerPass(match, 'u2', 'Whipped Cross to ATK');
    expect(passRes.gifEvent).toBe('free_kick_cross');
    expect(match.subPhase).toBe('CORNER_INTERCEPT');
    expect(match.cornerIntercept?.kind).toBe('INDIRECT_FK');

    // All 3 defenders miss (5 options -> higher pass success!)
    expect(submitCornerInterceptChoice(match, 'u4', 'Ground Pass to ATK').phaseChanged).toBe(false);
    expect(submitCornerInterceptChoice(match, 'u5', 'Lofted Ball to ATK').phaseChanged).toBe(false);
    const openHeader = submitCornerInterceptChoice(match, 'u6', 'Ground Pass to DEF');
    expect(openHeader.phaseChanged).toBe(true);
    expect(match.subPhase).toBe('SHOOTING');
    expect(match.shooting?.context).toBe('INDIRECT_FK_HEADER');
    expect(match.shooting?.shooterUserId).toBe('u1');
    expect(match.shooting?.options.length).toBe(6);
    expect(match.shooting?.options).toEqual([...SIX_HEADER_SHOTS]);

    submitShotChoice(match, 'u1', 'Power Header');
    submitSaveAttempt(match, 'u6', 'Diving Header');
    submitSaveAttempt(match, 'u6', 'Glancing Header');
    const goalRes = submitSaveAttempt(match, 'u6', 'Looping Header');
    expect(goalRes.triggeredGoal).toEqual({
      scoringTeam: 1,
      scorerId: 'u1',
      assistId: 'u2',
      shotName: 'Power Header',
    });
    expect(goalRes.gifEvent).toBe('free_kick_header_goal');
    expect(match.stats['u2']?.assists).toBe(1);

    // Indirect FK header saved maps to corner_cleared (Corner Header Save)
    const mSaveHdr = startAfterMidfieldFoul();
    selectFreeKickMode(mSaveHdr, 'u1', 'INDIRECT');
    pickSetPiecePlayer(mSaveHdr, 'u1', 'MID');
    submitCornerPass(mSaveHdr, 'u2', 'Whipped Cross to ATK');
    submitCornerInterceptChoice(mSaveHdr, 'u4', 'Ground Pass to ATK');
    submitCornerInterceptChoice(mSaveHdr, 'u5', 'Lofted Ball to ATK');
    submitCornerInterceptChoice(mSaveHdr, 'u6', 'Ground Pass to DEF');
    submitShotChoice(mSaveHdr, 'u1', 'Power Header');
    expect(submitSaveAttempt(mSaveHdr, 'u6', 'Power Header').gifEvent).toBe('corner_cleared');

    // Non-DEF (ATK) clearing Indirect Free Kick cross gives possession to DEF vs indirect FK team ATK
    const mInt = startAfterMidfieldFoul();
    selectFreeKickMode(mInt, 'u1', 'INDIRECT');
    pickSetPiecePlayer(mInt, 'u1', 'MID');
    submitCornerPass(mInt, 'u2', 'Ground Pass to DEF');
    const intRes = submitCornerInterceptChoice(mInt, 'u4', 'Ground Pass to DEF');
    expect(intRes.phaseChanged).toBe(true);
    expect(intRes.gifEvent).toBe('free_kick_cross_cleared');
    expect(intRes.actorUserId).toBe('u4');
    expect(intRes.events.join('\n')).toContain('takes possession!');
    expect(mInt.subPhase).toBe('DUEL');
    expect(mInt.duel?.kind).toBe('DEF_VS_ATK');
    expect(mInt.duel?.possessingTeam).toBe(2);
    expect(mInt.duel?.possessionSlot).toBe(6);
    expect(getDuelOptionSet(mInt).possessionSlot.userId).toBe('u6');
    expect(getDuelOptionSet(mInt).effectiveFacingSlot.userId).toBe('u1');
    expect(mInt.stats['u4']?.interceptions).toBe(1);

    // MID clearing Indirect Free Kick cross also gives possession to DEF vs indirect FK team ATK
    const mMidInt = startAfterMidfieldFoul();
    selectFreeKickMode(mMidInt, 'u1', 'INDIRECT');
    pickSetPiecePlayer(mMidInt, 'u1', 'ATK');
    submitCornerPass(mMidInt, 'u1', 'Ground Pass to MID');
    submitCornerInterceptChoice(mMidInt, 'u4', 'Ground Pass to DEF');
    const midIntRes = submitCornerInterceptChoice(mMidInt, 'u5', 'Ground Pass to MID');
    expect(midIntRes.phaseChanged).toBe(true);
    expect(midIntRes.gifEvent).toBe('free_kick_cross_cleared');
    expect(midIntRes.actorUserId).toBe('u5');
    expect(mMidInt.duel?.kind).toBe('DEF_VS_ATK');
    expect(mMidInt.duel?.possessingTeam).toBe(2);
    expect(getDuelOptionSet(mMidInt).possessionSlot.userId).toBe('u6');
    expect(getDuelOptionSet(mMidInt).effectiveFacingSlot.userId).toBe('u1');
    expect(mMidInt.stats['u5']?.interceptions).toBe(1);
  });

  it('auto-steps bot captain cleanly through Free Kick mode and taker choice', () => {
    const m = startAfterMidfieldFoul();
    m.slots[1]!.userId = 'bot_1';
    m.stats['bot_1'] = m.stats['u1']!;
    const botStep = stepBotTurn(m, () => 0.8); // >= 0.5 chooses INDIRECT
    expect(botStep?.ok).toBe(true);
    expect(m.subPhase).toBe('CORNER_PASS');
    expect(m.cornerPass?.kind).toBe('INDIRECT_FK');
  });
});
