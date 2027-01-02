import { describe, expect, it } from 'vitest';
import { buildTurnOutcomePayload } from '../src/discord/duelEmbeds.js';
import { buildLobbyEmbed, buildLobbyPayload } from '../src/discord/lobbyEmbeds.js';
import { buildMatchCreatedPayload } from '../src/discord/matchPreGameEmbeds.js';
import { buildShootoutBeginNoticePayload, buildShootoutPromptPayload } from '../src/discord/shootoutEmbeds.js';
import { formatMatchClock, turnToMinute } from '../src/engine/clock.js';
import { DEFAULT_GIF_URLS } from '../src/engine/defaultGifs.js';
import { getMatchWinnerTeam } from '../src/engine/matchStats.js';
import {
  agreeHalftimeResume,
  chooseTossOption,
  forceResolveShootoutTimeout,
  getEligibleShootoutRoles,
  performToss,
  pickShootoutTaker,
  resumeSecondHalf,
  startMatch,
  submitDuelChoice,
  submitKickoff,
  submitShootoutSave,
  submitShootoutShot,
} from '../src/engine/stateMachine.js';
import { ATK_EMOJI, MID_EMOJI } from '../src/engine/shopCatalog.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { createFullMatch } from './helpers.js';

describe('Knockout 3v3, Extra Time, Penalty Shootout & /start Mode Images', () => {
  it('attaches CLASSIC vs KNOCKOUT mode images on lobby creation and Match Created popups', () => {
    const classic = createFullMatch('u1');
    classic.mode = 'Classic';
    const cCreated = buildMatchCreatedPayload(classic);
    expect(cCreated.files[0]?.name).toBe('lobby_matchday.png');
    expect(cCreated.embeds[0]?.toJSON().author?.name).toContain('Classic');

    const cPayload = buildLobbyPayload(classic);
    expect(cPayload.files[0]?.name).toBe('lobby_matchday.png');
    expect(cPayload.embeds[0]?.toJSON().image?.url).toBe('attachment://lobby_matchday.png');

    const knockout = createFullMatch('u1');
    knockout.mode = 'Knockout';
    const kCreated = buildMatchCreatedPayload(knockout);
    expect(kCreated.files[0]?.name).toBe('lobby_matchday.png');
    expect(kCreated.embeds[0]?.toJSON().author?.name).toContain('Knockout');

    knockout.status = 'LOBBY';
    const lobbyJson = buildLobbyEmbed(knockout).toJSON();
    expect(lobbyJson.author?.name).toContain('Knockout');
    expect(lobbyJson.fields?.[0]?.value).toContain('`ATK` <@u1> 🧢👑');

    const kPayload = buildLobbyPayload(knockout);
    expect(kPayload.files[0]?.name).toBe('lobby_matchday.png');
    expect(kPayload.embeds[0]?.toJSON().image?.url).toBe('attachment://lobby_matchday.png');
  });

  it('transitions tied Knockout match -> Extra Time (91-120) -> 3v3 Penalty Shootout & stats', async () => {
    const m = createFullMatch('u1');
    m.mode = 'Knockout';
    performToss(m, 'u1', () => 0.1); // T1 wins toss
    chooseTossOption(m, 'u1', 'CENTRE');
    startMatch(m, 'u1');

    // Fast-forward to Turn 28 (93') tied 1-1 -> preserves 93' turn & GIF, enters ET_BREAK so captains/host swap/agree!
    m.teams[1].score = 1;
    m.teams[2].score = 1;
    m.turn = 28;
    m.halfTimeTriggered = true;
    m.subPhase = 'DUEL';
    m.duel = { kind: 'MID_VS_MID', possessingTeam: 1, possessionRole: 'MID', facingRole: 'MID', keepUpgrade: null, possessionChoice: null, facingChoice: null };
    submitDuelChoice(m, 'u2', 'POSSESSION', 'PASS_TO_ATK');
    const etRes = submitDuelChoice(m, 'u5', 'FACING', 'DRIBBLE');

    expect(etRes.triggeredExtraTime).toBe(true);
    expect(etRes.triggeredHalftime).toBe(true);
    expect(etRes.gifEvent).toBe('pass_to_atk');
    expect(m.status).toBe('HALFTIME');
    expect(m.halfTimeKind).toBe('ET_BREAK');
    expect(m.turn).toBe(28);
    expect(m.maxTurns).toBe(36);
    const etOutcomeJson = buildTurnOutcomePayload(m, etRes, null).embeds[0]!.toJSON();
    expect(etOutcomeJson.author?.name).toContain('Pass to Attack');
    expect(etOutcomeJson.description).not.toContain('Extra Time Break');
    const etContent = buildTurnOutcomePayload(m, etRes, null).content;
    expect(etContent).toMatch(/9\d'\/90\+\d'/);
    expect(etContent).not.toContain("91' ET");

    expect(agreeHalftimeResume(m, 'u1').phaseChanged).toBe(false);
    const etStart = agreeHalftimeResume(m, 'u4');
    expect(etStart.phaseChanged).toBe(true);
    expect(m.turn).toBe(29);
    expect(turnToMinute(29)).toBe(91);
    expect(m.subPhase).toBe('KICKOFF');

    // ET Half-Time break at Turn 32 (105' ET) -> preserves 105' ET turn -> Captains agree to start ET 2nd Half (106' ET)
    submitKickoff(m, 'u1', 'PASS_TO_MID');
    m.turn = 32;
    submitDuelChoice(m, 'u2', 'POSSESSION', 'PASS_TO_ATK');
    const ethRes = submitDuelChoice(m, 'u5', 'FACING', 'DRIBBLE');
    expect(ethRes.triggeredHalftime).toBe(true);
    expect(ethRes.gifEvent).toBe('pass_to_atk');
    expect(m.status).toBe('HALFTIME');
    expect(m.halfTimeKind).toBe('ET_HALFTIME');
    expect(m.turn).toBe(32);
    resumeSecondHalf(m);
    expect(m.turn).toBe(33);
    expect(turnToMinute(33)).toBe(106);
    expect(m.subPhase).toBe('KICKOFF');

    // End ET Turn 36 (120' ET) still tied -> keeps 120' interception animation (NOT penalty goal!) -> announces Penalties Will Begin
    submitKickoff(m, 'u4', 'PASS_TO_MID');
    m.turn = 36;
    submitDuelChoice(m, 'u5', 'POSSESSION', 'DRIBBLE');
    const soRes = submitDuelChoice(m, 'u2', 'FACING', 'DRIBBLE');
    expect(soRes.triggeredShootout).toBe(true);
    expect(soRes.gifEvent).toBe('interception');
    const soOutcomeJson = buildTurnOutcomePayload(m, soRes, null).embeds[0]!.toJSON();
    expect(soOutcomeJson.author?.name).toContain('Intercepted');
    expect(buildTurnOutcomePayload(m, soRes, null).content).toContain("120' ET");
    expect(buildShootoutBeginNoticePayload('Tie', null).embeds[0]!.toJSON().title).toContain('Penalties Will Begin!');
    expect(m.status).toBe('PENALTY_SHOOTOUT');
    expect(formatMatchClock(m)).toContain('Pens');

    // Verify Shootout GIF keys & Prompts
    expect(DEFAULT_GIF_URLS.shootout_kick).toContain('https://');
    expect(DEFAULT_GIF_URLS.shootout_goal).toContain('https://');
    expect(DEFAULT_GIF_URLS.shootout_save).toContain('https://');

    const takeTurn = (team: 1 | 2, role: 'ATK' | 'MID' | 'DEF', shot: 'LEFT' | 'CENTRE' | 'RIGHT', dive: 'LEFT' | 'CENTRE' | 'RIGHT') => {
      const capId = team === 1 ? 'u1' : 'u4';
      const takerId = m.slots[(team === 1 ? 0 : 3) + (role === 'ATK' ? 1 : role === 'MID' ? 2 : 3)]!.userId;
      const defId = team === 1 ? 'u6' : 'u3';

      expect(buildShootoutPromptPayload(m, 99999)?.components?.length).toBe(1);
      const pRes = pickShootoutTaker(m, capId, role);
      expect(pRes.ok).toBe(true);
      expect(pRes.gifEvent).toBe('shootout_kick');

      expect(buildShootoutPromptPayload(m, 99999)?.content).toBe(`<@${takerId}>`);
      expect(submitShootoutShot(m, takerId, shot).ok).toBe(true);

      expect(buildShootoutPromptPayload(m, 99999)?.content).toBe(`<@${defId}>`);
      return submitShootoutSave(m, defId, dive);
    };

    // Round 1/5: u1 scores, u4 misses/saved
    expect(buildShootoutPromptPayload(m, 99999)?.embeds[0]?.toJSON().title).toContain('Round 1/5');
    expect(takeTurn(1, 'ATK', 'LEFT', 'RIGHT').gifEvent).toBe('shootout_left_goal');
    expect(getEligibleShootoutRoles(m, 1)).toEqual(['MID', 'DEF']);
    expect(takeTurn(2, 'ATK', 'CENTRE', 'CENTRE').gifEvent).toBe('shootout_centre_miss');

    // Round 2/5: 2-0 with 3 left -> does NOT clinch early in 5/5!
    expect(takeTurn(1, 'MID', 'RIGHT', 'LEFT').triggeredFulltime).toBeUndefined();
    expect(takeTurn(2, 'MID', 'LEFT', 'LEFT').triggeredFulltime).toBeUndefined();
    expect(getEligibleShootoutRoles(m, 1)).toEqual(['DEF']);

    // Round 3/5: u3 scores, u6 saved -> 3-0 with 2 remaining -> mathematically clinches!
    takeTurn(1, 'DEF', 'CENTRE', 'LEFT');
    const winRes = takeTurn(2, 'DEF', 'RIGHT', 'RIGHT');
    expect(winRes.triggeredFulltime).toBe(true);
    expect(m.status).toBe('FINISHED');
    expect(m.shootout?.winnerTeam).toBe(1);
    expect(getMatchWinnerTeam(m)).toBe(1);

    const store = new SqliteMatchStore(':memory:');
    await store.init();
    await store.recordCompletedMatch(m);
    const u1Stats = await store.getPlayerStats('g1', 'u1');
    expect(u1Stats?.wins).toBe(1);
    expect(u1Stats?.draws).toBe(0);
    expect(u1Stats?.penaltyGoals).toBe(1);
    const u3Stats = await store.getPlayerStats('g1', 'u3');
    expect(u3Stats?.penaltySaves).toBe(3);
    await store.close();
  });

  it('enforces 5/5 -> Sudden Death rotation cycle (5 kicks = 2+2+1, 6th = remaining 1, 7th refreshes all 3) and 30s timeout', () => {
    const m = createFullMatch('u1');
    m.mode = 'Knockout';
    performToss(m, 'u1', () => 0.1);
    chooseTossOption(m, 'u1', 'CENTRE');
    startMatch(m, 'u1');
    m.status = 'PENALTY_SHOOTOUT';
    m.shootout = {
      round: 4, kicksInRound: 0, firstTeam: 1, kickingTeam: 1, stage: 'CAPTAIN_PICK',
      shooterRole: null, shooterUserId: null, chosenDirection: null,
      usedRolesThisCycle: { 1: [], 2: [] }, scores: { 1: 3, 2: 3 }, kicksTaken: { 1: 3, 2: 3 },
      history: [], winnerTeam: null,
    };

    const kick = (t: 1 | 2, r: 'ATK' | 'MID' | 'DEF', dir: 'LEFT' | 'CENTRE' | 'RIGHT', dive: 'LEFT' | 'CENTRE' | 'RIGHT') => {
      pickShootoutTaker(m, t === 1 ? 'u1' : 'u4', r);
      submitShootoutShot(m, m.shootout!.shooterUserId!, dir);
      return submitShootoutSave(m, t === 1 ? 'u6' : 'u3', dive);
    };
    // Rounds 4 & 5: ATK and MID kick again -> after 5 kicks: ATK=2, MID=2, DEF=1!
    kick(1, 'ATK', 'LEFT', 'RIGHT'); kick(2, 'ATK', 'LEFT', 'RIGHT');
    kick(1, 'MID', 'RIGHT', 'LEFT'); kick(2, 'MID', 'RIGHT', 'LEFT');
    expect(m.shootout.round).toBe(6); // Sudden Death!
    expect(getEligibleShootoutRoles(m, 1)).toEqual(['DEF']); // Only the 1 remaining player!
    expect(getEligibleShootoutRoles(m, 2)).toEqual(['DEF']);

    // Kick #6 (Sudden Death): tied again -> Cycle completes 3/3 -> Round 7 refreshes to all 3!
    kick(1, 'DEF', 'LEFT', 'RIGHT');
    kick(2, 'DEF', 'LEFT', 'RIGHT');
    expect(m.shootout.round).toBe(7);
    expect(getEligibleShootoutRoles(m, 1)).toEqual(['ATK', 'MID', 'DEF']);
    expect(getEligibleShootoutRoles(m, 2)).toEqual(['ATK', 'MID', 'DEF']);

    // Timeout Captain Pick -> ATK; Timeout Striker -> AFK Miss (shootout_afk_miss); T2 GK AFK -> Team 1 wins!
    expect(forceResolveShootoutTimeout(m).ok).toBe(true);
    const t1Miss = forceResolveShootoutTimeout(m);
    expect(t1Miss.ok).toBe(true);
    expect(t1Miss.gifEvent).toBe('shootout_afk_miss');
    expect(t1Miss.shootoutKickResult?.scored).toBe(false);

    // T2 Captain timeout picks ATK, T2 Striker shoots -> T1 GK AFK? Wait: test T2 Striker AFK Miss -> T2 tied 6-6 vs 6-7 -> next round T1 GK AFK scores or manual T1 win!
    expect(forceResolveShootoutTimeout(m).ok).toBe(true);
    const t2Miss = forceResolveShootoutTimeout(m);
    expect(t2Miss.gifEvent).toBe('shootout_afk_miss');
    expect(m.shootout.round).toBe(8);

    // Round 8: T1 picks MID (ATK kicked in R7) & T2 GK times out -> Automatic Goal (7-6), then T2 Striker AFK Misses -> T1 wins!
    expect(pickShootoutTaker(m, 'u1', 'MID').ok).toBe(true);
    expect(submitShootoutShot(m, 'u2', 'LEFT').ok).toBe(true);
    const gkAfk = forceResolveShootoutTimeout(m);
    expect(gkAfk.gifEvent).toBe('shootout_afk_goal');
    expect(gkAfk.shootoutKickResult?.scored).toBe(true);
    expect(m.shootout.scores[1]).toBe(7);

    expect(forceResolveShootoutTimeout(m).ok).toBe(true);
    const finalRes = forceResolveShootoutTimeout(m);
    expect(finalRes.triggeredFulltime).toBe(true);
    expect(m.shootout.winnerTeam).toBe(1);
  });
});
