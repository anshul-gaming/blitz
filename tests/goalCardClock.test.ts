import { describe, expect, it } from 'vitest';
import { buildActivePhasePromptAsync, buildTurnOutcomePayload } from '../src/discord/duelEmbeds.js';
import { dispatchPostTransitionEffects, type ControllerContext } from '../src/discord/interactionHandlers.js';
import { sendTurnOutcomeToChannel } from '../src/discord/matchPostEffects.js';
import { buildGoalLivescorePayload } from '../src/discord/matchPreGameEmbeds.js';
import { formatMatchClock, formatMatchMinuteHeadline } from '../src/engine/clock.js';
import {
  chooseTossOption,
  forceResolveDuelTimeout,
  performToss,
  pickSetPiecePlayer,
  startMatch,
  submitCornerInterceptChoice,
  submitCornerPass,
  submitDuelChoice,
  submitKickoff,
  submitSaveAttempt,
  submitShotChoice,
} from '../src/engine/stateMachine.js';
import { renderGoalLivescoreWebp } from '../src/renderers/goalScoreboardCanvas.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { createFullMatch } from './helpers.js';

describe('Stoppage Time Headlines, Marker Guess Broadcast & Compact Post-Goal Card', () => {
  it('displays 45+N/45+3 and 93/90+6 added time in headlines and removes Turn X/28 text', async () => {
    const match = createFullMatch('u1');
    match.addedTime = { firstHalf: 3, secondHalf: 6 };
    performToss(match, 'u1', () => 0.1);
    chooseTossOption(match, 'u1', 'CENTRE');
    startMatch(match, 'u1');
    submitKickoff(match, 'u1', 'PASS_TO_MID');

    // No Turn X/28 anywhere in clock, prompts, or duel outcomes
    expect(formatMatchClock(match)).not.toContain('Turn');
    const prompt1 = await buildActivePhasePromptAsync(match, 99999);
    const p1Desc = prompt1?.embeds[0]?.toJSON().description ?? '';
    expect(p1Desc).not.toContain('Turn ');
    expect(p1Desc).not.toContain('/28');

    // 1st Half added time (turn 13 & 14 -> max +3)
    match.turn = 13;
    expect(formatMatchMinuteHeadline(match)).toBe("45+2'/45+3'");
    match.turn = 14;
    expect(formatMatchMinuteHeadline(match)).toBe("45+3'/45+3'");

    // 2nd Half added time (turn 27 out of +6 -> 93'/90+6')
    match.turn = 27;
    expect(formatMatchMinuteHeadline(match)).toBe("93'/90+6'");
    expect(formatMatchClock(match)).toBe("⏱️ 93'/90+6'");

    const prompt27 = await buildActivePhasePromptAsync(match, 99999);
    expect(prompt27?.embeds[0]?.toJSON().author?.name).toContain("93'/90+6'");
  });

  it('reveals what marker guessed on missed interception and sends compact goal card without lineups', async () => {
    const match = createFullMatch('u1');
    match.addedTime = { firstHalf: 2, secondHalf: 6 };
    performToss(match, 'u1', () => 0.1);
    chooseTossOption(match, 'u1', 'CENTRE');
    startMatch(match, 'u1');
    submitKickoff(match, 'u1', 'PASS_TO_MID');

    // MID u2 passes to ATK while MID u5 guesses Dribble (fails to intercept)
    submitDuelChoice(match, 'u2', 'POSSESSION', 'PASS_TO_ATK');
    const duelRes = submitDuelChoice(match, 'u5', 'FACING', 'DRIBBLE');
    expect(duelRes.events.join('\n')).toContain('Player_u5 guessed **Dribble**');

    const outcome = buildTurnOutcomePayload(match, duelRes, null);
    expect(outcome.embeds[0]?.toJSON().description).toContain('Player_u5: **Dribble**');

    // Late 93'/90+6' goal -> compact card without lineup section!
    match.turn = 27;
    submitDuelChoice(match, 'u1', 'POSSESSION', 'DRIBBLE');
    const shotPromptRes = submitDuelChoice(match, 'u6', 'FACING', 'PASS_BACK');
    expect(shotPromptRes.events.join('\n')).toContain('Player_u6 guessed **Pass Back**');

    submitShotChoice(match, 'u1', 'Top Right');
    submitSaveAttempt(match, 'u6', 'Centre');
    submitSaveAttempt(match, 'u6', 'Bottom Left');
    const goalRes = submitSaveAttempt(match, 'u6', 'Chip');
    expect(goalRes.triggeredGoal).toBeDefined();

    const goalPayload = await buildGoalLivescorePayload(match, goalRes.triggeredGoal!, goalRes.events);
    const goalJson = goalPayload.embeds[0]!.toJSON();
    expect(goalJson.description ?? '').not.toContain('Lineup');
    expect(goalJson.footer?.text).toContain("96'/90+6'");
    expect(goalPayload.files[0]?.name).toBe('goal_scoreboard.webp');

    const buf = await renderGoalLivescoreWebp(match, goalRes.triggeredGoal!);
    expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF');
  });

  it('plays Goal GIF inside the goal message embed (not below scoreboard) and sends AFK forfeit message + GIF', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    await store.setGif('g1', 'goal', 'https://media.tenor.com/goal-test.gif', 'u1');
    await store.setGif('g1', 'possession_forfeited_atk', 'https://media.tenor.com/forfeit-atk.gif', 'u1');

    const match = createFullMatch('u1');
    performToss(match, 'u1', () => 0.1);
    chooseTossOption(match, 'u1', 'CENTRE');
    startMatch(match, 'u1');
    submitKickoff(match, 'u1', 'PASS_TO_MID');
    submitDuelChoice(match, 'u2', 'POSSESSION', 'PASS_TO_ATK');
    submitDuelChoice(match, 'u5', 'FACING', 'DRIBBLE');
    submitDuelChoice(match, 'u1', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(match, 'u6', 'FACING', 'PASS_BACK');
    submitShotChoice(match, 'u1', 'Top Right');
    submitSaveAttempt(match, 'u6', 'Centre');
    submitSaveAttempt(match, 'u6', 'Bottom Left');
    const goalRes = submitSaveAttempt(match, 'u6', 'Chip');

    const sent: Array<{ embeds?: Array<{ toJSON(): { image?: { url?: string }; description?: string } }>; files?: Array<{ name?: string }> }> = [];
    const fakeChannel = {
      send: async (p: (typeof sent)[number]) => {
        sent.push(p);
        return { id: `m_${sent.length}` };
      },
    } as never;
    const fakeCtx = {
      matches: new Map([[match.channelId, match]]),
      store,
      config: { TURN_TIMEOUT_SECONDS: 60, HALFTIME_SECONDS: 30 },
      saveMatchState: async () => {},
      scheduleTimersForMatch: () => {},
      getSendableChannel: async () => fakeChannel,
    } as unknown as ControllerContext;

    await sendTurnOutcomeToChannel(store, fakeChannel, match, goalRes);
    await dispatchPostTransitionEffects(fakeCtx, fakeChannel, match, goalRes);

    // Msg 0: Goal message embed carries the Goal GIF directly; Msg 1: Scoreboard card only carries goal_scoreboard.webp (no extra GIF embed)
    expect(sent[0]?.embeds?.length).toBe(1);
    expect(sent[0]?.embeds?.[0]?.toJSON().description).toContain('GOAL!!');
    expect(sent[0]?.embeds?.[0]?.toJSON().image?.url).toBe('https://media.tenor.com/goal-test.gif');
    expect(sent[1]?.embeds?.length).toBe(1);
    expect(sent[1]?.embeds?.[0]?.toJSON().image?.url).toBe('attachment://goal_scoreboard.webp');

    // Attacker AFK even when defender already chose non-matching guess -> forces possession forfeit + GIF
    const mAfk = createFullMatch('u1');
    performToss(mAfk, 'u1', () => 0.1);
    chooseTossOption(mAfk, 'u1', 'CENTRE');
    startMatch(mAfk, 'u1');
    mAfk.subPhase = 'DUEL';
    mAfk.duel = { kind: 'ATK_VS_DEF', possessingTeam: 1, possessionRole: 'ATK', facingRole: 'DEF', possessionChoice: null, facingChoice: 'PASS_BACK' };
    const afkRes = forceResolveDuelTimeout(mAfk);
    expect(afkRes.ok).toBe(true);
    expect(afkRes.gifEvent).toBe('possession_forfeited_atk');
    expect(afkRes.events.join('\n')).toContain('Possession Forfeited (AFK)');
    expect(mAfk.duel?.possessingTeam).toBe(2);

    const afkSent: typeof sent = [];
    await sendTurnOutcomeToChannel(
      store,
      { send: async (p: (typeof sent)[number]) => (afkSent.push(p), { id: 'afk1' }) } as never,
      mAfk,
      afkRes,
    );
    expect(afkSent[0]?.embeds?.[0]?.toJSON().description).toContain('Possession Forfeited (AFK)');
    expect(afkSent[0]?.embeds?.[0]?.toJSON().image?.url).toBe('https://media.tenor.com/forfeit-atk.gif');
    store.close();
  });

  it('forfeits defense with possession_forfeited_def when marker is AFK instead of auto-guessing', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    await store.setGif('g1', 'possession_forfeited_def', 'https://media.tenor.com/forfeit-def.gif', 'u1');

    const mAtk = createFullMatch('u1');
    performToss(mAtk, 'u1', () => 0.1);
    chooseTossOption(mAtk, 'u1', 'CENTRE');
    startMatch(mAtk, 'u1');
    mAtk.subPhase = 'DUEL';
    mAtk.duel = { kind: 'ATK_VS_DEF', possessingTeam: 1, possessionRole: 'ATK', facingRole: 'DEF', possessionChoice: 'DRIBBLE', facingChoice: null };
    const atkRes = forceResolveDuelTimeout(mAtk);
    expect(atkRes.ok).toBe(true);
    expect(atkRes.gifEvent).toBe('possession_forfeited_def');
    expect(atkRes.events.join('\n')).toContain('forfeited defense!');
    expect(atkRes.events.join('\n')).not.toContain('guessed');
    expect(mAtk.subPhase).toBe('SHOOTING');

    const mMid = createFullMatch('u1');
    performToss(mMid, 'u1', () => 0.1);
    chooseTossOption(mMid, 'u1', 'CENTRE');
    startMatch(mMid, 'u1');
    mMid.subPhase = 'DUEL';
    mMid.duel = { kind: 'MID_VS_MID', possessingTeam: 1, possessionRole: 'MID', facingRole: 'MID', possessionChoice: 'PASS_TO_ATK', facingChoice: null };
    const midRes = forceResolveDuelTimeout(mMid);
    expect(midRes.ok).toBe(true);
    expect(midRes.gifEvent).toBe('possession_forfeited_def');
    expect(mMid.duel?.kind).toBe('ATK_VS_DEF');
    expect(mMid.duel?.possessingTeam).toBe(1);

    const defSent: Array<{ embeds?: Array<{ toJSON(): { description?: string; image?: { url?: string } } }> }> = [];
    await sendTurnOutcomeToChannel(
      store,
      { send: async (p: (typeof defSent)[number]) => (defSent.push(p), { id: 'def1' }) } as never,
      mMid,
      midRes,
    );
    expect(defSent[0]?.embeds?.[0]?.toJSON().description).toContain('forfeited defense!');
    expect(defSent[0]?.embeds?.[0]?.toJSON().image?.url).toBe('https://media.tenor.com/forfeit-def.gif');
    store.close();
  });

  it('plays corner_crossed when cross is unintercepted, corner_header on goal, and corner_interception when intercepted', () => {
    const mCorner = createFullMatch('u1');
    performToss(mCorner, 'u1', () => 0.1);
    chooseTossOption(mCorner, 'u1', 'CENTRE');
    startMatch(mCorner, 'u1');
    mCorner.subPhase = 'SET_PIECE_CAPTAIN_PICK';
    mCorner.captainPick = { kind: 'CORNER_KICK', team: 1, promptText: 'Corner Kick' };

    expect(pickSetPiecePlayer(mCorner, 'u1', 'MID').ok).toBe(true);
    expect(submitCornerPass(mCorner, 'u2', 'Lob Pass to ATK').gifEvent).toBe('corner');
    submitCornerInterceptChoice(mCorner, 'u4', 'Ground Pass to ATK');
    submitCornerInterceptChoice(mCorner, 'u5', 'Ground Pass to DEF');
    const crossRes = submitCornerInterceptChoice(mCorner, 'u6', 'Lob Pass to DEF');
    expect(crossRes.ok).toBe(true);
    expect(crossRes.gifEvent).toBe('corner_crossed');
    expect(mCorner.subPhase).toBe('SHOOTING');
    expect(mCorner.shooting?.context).toBe('CORNER_HEADER');

    submitShotChoice(mCorner, 'u1', 'Power Header');
    submitSaveAttempt(mCorner, 'u6', 'Diving Header');
    submitSaveAttempt(mCorner, 'u6', 'Glancing Header');
    const goalRes = submitSaveAttempt(mCorner, 'u6', 'Looping Header');
    expect(goalRes.gifEvent).toBe('corner_header');

    const mInt = createFullMatch('u1');
    performToss(mInt, 'u1', () => 0.1);
    chooseTossOption(mInt, 'u1', 'CENTRE');
    startMatch(mInt, 'u1');
    mInt.subPhase = 'SET_PIECE_CAPTAIN_PICK';
    mInt.captainPick = { kind: 'CORNER_KICK', team: 1, promptText: 'Corner Kick' };
    expect(pickSetPiecePlayer(mInt, 'u1', 'MID').ok).toBe(true);
    expect(submitCornerPass(mInt, 'u2', 'Lob Pass to ATK').ok).toBe(true);
    const intRes = submitCornerInterceptChoice(mInt, 'u4', 'Lob Pass to ATK');
    expect(intRes.ok).toBe(true);
    expect(intRes.gifEvent).toBe('corner_interception');
    expect(mInt.subPhase).toBe('DUEL');
  });
});
