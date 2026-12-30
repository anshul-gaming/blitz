import { describe, expect, it } from 'vitest';
import { buildActivePhasePayload } from '../src/discord/turnEmbeds.js';
import { buildShootoutPromptPayload } from '../src/discord/shootoutEmbeds.js';
import {
  apply5v5SpecialOutcome,
  createMatch,
  getActorCaptainTeam,
  getDuelOptionSet,
  getEligibleShootoutSlots,
  getSlot,
  joinMatch,
  performToss,
  pickSetPiecePlayer,
  pickShootoutTaker,
  setFormation5v5,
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
  swapPlayers,
  chooseTossOption,
} from '../src/engine/stateMachine.js';
import { FIVE_V_FIVE_DUAL_GK_SHOT_EXTRA } from '../src/engine/fiveVfiveTables.js';
import { turnToMinute } from '../src/engine/clock.js';
import { buildLobbyEmbed } from '../src/discord/lobbyEmbeds.js';
import { renderScoreboardWebp } from '../src/renderers/scoreboardCanvas.js';
import { makeUser } from './helpers.js';

function createFull5v5Match() {
  const m = createMatch({ id: 'm5', guildId: 'g1', channelId: 'c1', hostId: 'u1', mode: 'Classic', teamSize: '5v5' });
  for (let i = 1; i <= 10; i++) {
    joinMatch(m, makeUser(`u${i}`));
  }
  return m;
}

describe('Spectra 5v5 Mode (2-2-1 & 2-1-2 Formations)', () => {
  it('supports 10-player lobby, formation switching, 44-turn clock & WebP scoreboard', () => {
    const m = createFull5v5Match();
    expect(m.status).toBe('READY');
    expect(m.maxTurns).toBe(44);
    expect(turnToMinute(1, '5v5')).toBe(1);
    expect(turnToMinute(22, '5v5')).toBe(45);
    expect(turnToMinute(23, '5v5')).toBe(46);
    expect(turnToMinute(44, '5v5')).toBe(90);

    // Team 1 captain switches to 2-1-2 (LW, RW, CM, LB, RB)
    const fRes = setFormation5v5(m, 'u1', '2-1-2');
    expect(fRes.ok).toBe(true);
    expect(m.formations?.[1]).toBe('2-1-2');
    expect(m.slots[4]?.role5v5).toBe('LB');
    expect(m.slots[5]?.role5v5).toBe('RB');

    const lobbyJson = buildLobbyEmbed(m).toJSON();
    expect(lobbyJson.author?.name).toContain('Classic 5v5 • Casual');
    expect(lobbyJson.fields?.[0]?.value).toContain('`LB`');
    // Exactly 1 captain cap (🧢) per team in 5v5 lineup (not both LW and RW)
    const allLineupText = `${lobbyJson.fields?.[0]?.value ?? ''}\n${lobbyJson.fields?.[1]?.value ?? ''}`;
    expect(allLineupText.match(/🧢/g)?.length).toBe(2);
    expect(getActorCaptainTeam(m, 'u1')).toBe(1);
    expect(getActorCaptainTeam(m, 'u2')).toBeNull();
    expect(getActorCaptainTeam(m, 'u6')).toBe(2);
    expect(getActorCaptainTeam(m, 'u7')).toBeNull();

    const buf = renderScoreboardWebp(m);
    expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF');
  });

  it('blocks consecutive side passes, supports Whip a Cross & Clear (75%/25%), and enforces 2-1-2 Dual-GK', () => {
    const m = createFull5v5Match();
    setFormation5v5(m, 'u1', '2-1-2');
    // Set Team 2 (u6 captain) to 2-1-2 so Dual-GK triggers when Team 1 shoots!
    setFormation5v5(m, 'u6', '2-1-2');

    performToss(m, 'u1', () => 0.1); // Team 1 wins toss
    chooseTossOption(m, 'u1', 'CENTRE');
    startMatch(m, 'u1');

    // u1 (ATK) kicks off to MID (u3)
    submitKickoff(m, 'u1', 'PASS_TO_MID');
    const opts1 = getDuelOptionSet(m);
    expect(opts1.possessionOptions.map((o) => o.id)).toContain('PASS_RIGHT');

    // Perform Pass Right -> blocks Pass Left/Right on immediate next turn
    submitDuelChoice(m, 'u3', 'POSSESSION', 'PASS_RIGHT');
    const spRes = submitDuelChoice(m, getSlot(m, 2, 'MID').userId, 'FACING', 'DRIBBLE');
    expect(spRes.gifEvent).toBe('pass_right');
    expect(m.lastSidePassTeam).toBe(1);

    const opts2 = getDuelOptionSet(m);
    expect(opts2.possessionOptions.map((o) => o.id)).not.toContain('PASS_RIGHT');
    expect(opts2.possessionOptions.map((o) => o.id)).not.toContain('PASS_LEFT');

    // Whip a Cross transitions to ally attacker RW (u2) with CORNER_HEADER + "Shoot Between the Defenders" vs Dual-GK!
    submitDuelChoice(m, 'u3', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m, getSlot(m, 2, 'MID').userId, 'FACING', 'PASS_BACK');
    expect(m.duel?.kind).toBe('MID_VS_DEF');
    expect(getDuelOptionSet(m).possessionOptions.map((o) => o.id)).toEqual(['DRIBBLE', 'LONG_SHOT', 'KEEP', 'PASS_BACK']);

    // Reach ATK_VS_DEF via KEEP (includes KEEP->TIMED_SHOT)
    submitDuelChoice(m, 'u3', 'POSSESSION', 'KEEP');
    submitDuelChoice(m, getSlot(m, 2, 'DEF').userId, 'FACING', 'DRIBBLE');
    expect(m.duel?.kind).toBe('ATK_VS_DEF');
    expect(getDuelOptionSet(m).possessionOptions.map((o) => o.id)).toContain('KEEP');

    submitDuelChoice(m, 'u1', 'POSSESSION', 'WHIP_CROSS');
    const whipRes = submitDuelChoice(m, getSlot(m, 2, 'DEF').userId, 'FACING', 'DRIBBLE');
    expect(whipRes.gifEvent).toBe('whip_cross');
    expect(m.subPhase).toBe('SHOOTING');
    expect(m.shooting?.shooterUserId).toBe('u2');
    expect(m.shooting?.options).toContain(FIVE_V_FIVE_DUAL_GK_SHOT_EXTRA);

    // Shooter RW (u2) shoots Between the Defenders -> Dual GK u9 (LB) gets 2 tries + u10 (RB) gets 2 tries!
    submitShotChoice(m, 'u2', FIVE_V_FIVE_DUAL_GK_SHOT_EXTRA);
    expect(m.saving?.maxAttempts).toBe(4);
    expect(m.saving?.saverUserId).toBe('u9');

    submitSaveAttempt(m, 'u9', 'Power Header');
    submitSaveAttempt(m, 'u9', 'Diving Header');
    // Switched cleanly to RB (u10) for tries 3 & 4 + UI pings u10!
    expect(m.saving?.attempt).toBe(3);
    expect(m.saving?.saverUserId).toBe('u10');
    expect(buildActivePhasePayload(m, 99999)?.content).toContain('<@u10>');
    const saveRes = submitSaveAttempt(m, 'u10', FIVE_V_FIVE_DUAL_GK_SHOT_EXTRA);
    expect(saveRes.ok).toBe(true);
    expect(m.duel?.possessionSlot).toBe(10);

    // Clear 25% finds striker vs 75% intercepted
    const clrGood = apply5v5SpecialOutcome(m, getSlot(m, 1, 'DEF'), getSlot(m, 2, 'ATK'), 'CLEAR', Date.now(), () => 0.1);
    expect(clrGood?.gifEvent).toBe('long_pass_to_atk');
    const clrBad = apply5v5SpecialOutcome(m, getSlot(m, 1, 'DEF'), getSlot(m, 2, 'ATK'), 'CLEAR', Date.now(), () => 0.8);
    expect(clrBad?.gifEvent).toBe('interception');
  });

  it('supports 5v5 Corners (all 5 takers, 4 teammate passes, LB->RB->CM & CB->LM->RM intercept queues, no repeat corner)', () => {
    const m = createFull5v5Match(); // 2-2-1 default (CB=u10, LM=u8, RM=u9)
    performToss(m, 'u1', () => 0.1);
    chooseTossOption(m, 'u1', 'CENTRE');
    startMatch(m, 'u1');
    m.subPhase = 'SET_PIECE_CAPTAIN_PICK';
    m.captainPick = { kind: 'CORNER_KICK', team: 1, reason: 'Corner' };

    // Captain dropdown includes all 5 teammates
    const pickMenu = buildActivePhasePayload(m, 99999)?.components?.[0]?.toJSON().components?.[0];
    expect((pickMenu as { options?: unknown[] })?.options?.length).toBe(5);

    // Captain picks RW (slot 2 = u2) -> builds 4 pass options targeting the other 4 teammates!
    pickSetPiecePlayer(m, 'u1', 'SLOT:2');
    expect(m.cornerPass?.options.length).toBe(4);
    const chosenPass = m.cornerPass!.options[3]!; // Lob Pass to CB (u5)
    submitCornerPass(m, 'u2', chosenPass);

    // 2-2-1 interception queue: CB (u10) -> LM (u8) -> RM (u9)!
    expect(m.cornerIntercept?.queueSlots).toEqual([10, 8, 9]);
    submitCornerInterceptChoice(m, 'u10', m.cornerPass ? chosenPass : m.cornerIntercept!.options[0]!);
    expect(m.cornerIntercept?.currentSlot).toBe(8);
    submitCornerInterceptChoice(m, 'u8', m.cornerIntercept!.options[1]!);
    expect(m.cornerIntercept?.currentSlot).toBe(9);
    submitCornerInterceptChoice(m, 'u9', m.cornerIntercept!.options[2]!);

    // All 3 missed -> targeted CB (u5) receives Header; 3rd save changes possession (NO repeat corner!)
    expect(m.subPhase).toBe('SHOOTING');
    expect(m.shooting?.shooterUserId).toBe('u5');
    submitShotChoice(m, 'u5', m.shooting!.options[0]!);
    submitSaveAttempt(m, 'u10', m.saving!.options[1]!);
    submitSaveAttempt(m, 'u10', m.saving!.options[2]!);
    const noRepeat = submitSaveAttempt(m, 'u10', m.saving!.chosenShot);
    expect(noRepeat.ok).toBe(true);
    expect(m.subPhase).toBe('DUEL');
    expect(m.duel?.possessingTeam).toBe(2);

    // Also test 2-1-2 interception queue -> LB (u9) -> RB (u10) -> CM (u8)
    const m212 = createFull5v5Match();
    setFormation5v5(m212, 'u6', '2-1-2');
    performToss(m212, 'u1', () => 0.1);
    chooseTossOption(m212, 'u1', 'CENTRE');
    startMatch(m212, 'u1');
    m212.subPhase = 'SET_PIECE_CAPTAIN_PICK';
    m212.captainPick = { kind: 'CORNER_KICK', team: 1, reason: 'Corner' };
    pickSetPiecePlayer(m212, 'u1', 'SLOT:1');
    submitCornerPass(m212, 'u1', m212.cornerPass!.options[0]!);
    expect(m212.cornerIntercept?.queueSlots).toEqual([9, 10, 8]);
  });

  it('fixes 5v5 Penalties (1v1 3 tries), Free Kicks (5 opts vs Dual-GK), 2v1 Side Pass shots, /sub slots & 5v5 Shootout', () => {
    const m = createFull5v5Match();
    setFormation5v5(m, 'u6', '2-1-2');
    // Swap u1 <-> u5 before start preserves role5v5 on slot positions
    expect(swapPlayers(m, 'u1', 1, 5).ok).toBe(true);
    expect(m.slots[1]?.role5v5).toBe('LW');
    expect(m.slots[5]?.role5v5).toBe('CB');
    expect(swapPlayers(m, 'u1', 1, 5).ok).toBe(true);

    performToss(m, 'u1', () => 0.1);
    chooseTossOption(m, 'u1', 'CENTRE');
    startMatch(m, 'u1');

    // Free Kick vs 2-1-2 gets 5th "Shoot Between the Defenders" so 4-try Dual-GK isn't 100% save
    m.subPhase = 'SET_PIECE_CAPTAIN_PICK';
    m.captainPick = { kind: 'FREE_KICK', team: 1, reason: 'FK' };
    pickSetPiecePlayer(m, 'u1', 'SLOT:4');
    expect(m.shooting?.shooterUserId).toBe('u4');
    expect(m.shooting?.options.length).toBe(5);
    expect(m.shooting?.options).toContain(FIVE_V_FIVE_DUAL_GK_SHOT_EXTRA);

    // Penalty vs 2-1-2 stays 1v1 (8 options vs 3 saves!)
    m.subPhase = 'SET_PIECE_CAPTAIN_PICK';
    m.captainPick = { kind: 'PENALTY', team: 1, reason: 'Pen' };
    pickSetPiecePlayer(m, 'u1', 'SLOT:2');
    submitShotChoice(m, 'u2', 'Panenka');
    expect(m.saving?.maxAttempts).toBe(3);

    // Sub exact 5v5 wing slot 2 (RW) preserves role5v5='RW'
    const subRes = substitutePlayer(m, 'u1', 'ATK', makeUser('u11'), 2);
    expect(subRes.ok).toBe(true);
    expect(m.slots[2]?.role5v5).toBe('RW');

    // ATK_VS_DEF vs 1-DEF 2-2-1: Side Pass triggers 7-option shot on ally attacker + Keep upgrades to Timed Shot!
    const mAtk = createFull5v5Match();
    performToss(mAtk, 'u1', () => 0.1);
    chooseTossOption(mAtk, 'u1', 'CENTRE');
    startMatch(mAtk, 'u1');
    submitKickoff(mAtk, 'u1', 'PASS_TO_MID');
    submitDuelChoice(mAtk, 'u3', 'POSSESSION', 'PASS_TO_ATK');
    submitDuelChoice(mAtk, 'u8', 'FACING', 'DRIBBLE');
    submitDuelChoice(mAtk, 'u1', 'POSSESSION', 'PASS_RIGHT');
    submitDuelChoice(mAtk, 'u10', 'FACING', 'DRIBBLE');
    expect(mAtk.subPhase).toBe('SHOOTING');
    expect(mAtk.shooting?.shooterUserId).toBe('u2');
    expect(mAtk.shooting?.options.length).toBe(7);

    // 5v5 Knockout Penalty Shootout cycles all 5 slots
    mAtk.status = 'PENALTY_SHOOTOUT';
    mAtk.shootout = {
      round: 1, kicksInRound: 0, firstTeam: 1, kickingTeam: 1, stage: 'CAPTAIN_PICK',
      shooterRole: null, shooterSlot: null, shooterUserId: null, chosenDirection: null,
      usedRolesThisCycle: { 1: [], 2: [] }, usedSlotsThisCycle: { 1: [], 2: [] },
      scores: { 1: 0, 2: 0 }, kicksTaken: { 1: 0, 2: 0 }, history: [], winnerTeam: null,
    };
    const soOpts = (buildShootoutPromptPayload(mAtk, 99999)?.components?.[0]?.toJSON().components?.[0] as { options?: unknown[] })?.options;
    expect(soOpts?.length).toBe(5);
    expect(pickShootoutTaker(mAtk, 'u1', 'SLOT:4').ok).toBe(true);
    expect(submitShootoutShot(mAtk, 'u4', 'LEFT').ok).toBe(true);
    expect(submitShootoutSave(mAtk, 'u10', 'RIGHT').ok).toBe(true);
    expect(getEligibleShootoutSlots(mAtk, 1)).toEqual([1, 2, 3, 5]);
  });

  it('gives 5v5 markers 2 interception guesses (+ Tackle button) when facing 5+ options', () => {
    const m = createFull5v5Match();
    setFormation5v5(m, 'u1', '2-1-2');
    setFormation5v5(m, 'u6', '2-1-2');
    performToss(m, 'u1', () => 0.1);
    chooseTossOption(m, 'u1', 'CENTRE');
    startMatch(m, 'u1');
    submitKickoff(m, 'u1', 'PASS_TO_MID');
    submitDuelChoice(m, 'u3', 'POSSESSION', 'PASS_TO_ATK');
    submitDuelChoice(m, 'u8', 'FACING', ['DRIBBLE', 'KEEP']); // MID_VS_MID: 6 opts -> 2 guesses, missed PASS_TO_ATK

    // ATK_VS_DEF in 5v5 has 7 options -> marker gets 2 guesses + dedicated Tackle button
    const optSet = getDuelOptionSet(m);
    expect(optSet.possessionOptions.length).toBe(7);
    expect(optSet.facingMaxGuesses).toBe(2);

    const prompt = buildActivePhasePayload(m, 99999);
    const facMenu = prompt?.components?.[1]?.toJSON().components?.[0] as { min_values?: number; max_values?: number; options?: Array<{ value: string }> };
    expect(facMenu.min_values).toBe(2);
    expect(facMenu.max_values).toBe(2);
    expect(facMenu.options?.some((o) => o.value === 'TACKLE')).toBe(false);
    expect(prompt?.components?.[2]?.toJSON().components?.[0]?.type).toBe(2); // Tackle button

    // Cannot combine TACKLE with a guess
    expect(submitDuelChoice(m, 'u9', 'FACING', ['TACKLE', 'DRIBBLE']).ok).toBe(false);

    // 2nd guess in marker array intercepts cleanly (WHIP_CROSS guessed alongside DRIBBLE)
    submitDuelChoice(m, 'u1', 'POSSESSION', 'WHIP_CROSS');
    const intRes = submitDuelChoice(m, 'u9', 'FACING', ['DRIBBLE', 'WHIP_CROSS']);
    expect(intRes.phaseChanged).toBe(true);
    expect(intRes.gifEvent).toBe('interception');
    expect(m.stats['u9']?.interceptions).toBe(1);
  });
});
