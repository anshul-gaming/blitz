import { describe, expect, it } from 'vitest';
import { buildLobbyEmbed, buildLobbyPayload } from '../src/discord/lobbyEmbeds.js';
import { buildMatchCreatedPayload } from '../src/discord/matchPreGameEmbeds.js';
import { buildShootoutPromptPayload } from '../src/discord/shootoutEmbeds.js';
import { formatMatchClock, turnToMinute } from '../src/engine/clock.js';
import { DEFAULT_GIF_URLS } from '../src/engine/defaultGifs.js';
import { getMatchWinnerTeam } from '../src/engine/matchStats.js';
import {
  chooseTossOption,
  forceResolveShootoutTimeout,
  getEligibleShootoutRoles,
  performToss,
  pickShootoutTaker,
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
    expect(cCreated.files[0]?.name).toBe('classic_start.jpg');
    expect(cCreated.embeds[0]?.toJSON().description).toContain('### CLASSIC');
    expect(cCreated.embeds[0]?.toJSON().description).toContain('Host auto-joined');

    const cPayload = buildLobbyPayload(classic);
    expect(cPayload.files[0]?.name).toBe('classic_start.jpg');
    expect(cPayload.embeds[0]?.toJSON().image?.url).toBe('attachment://classic_start.jpg');

    const knockout = createFullMatch('u1');
    knockout.mode = 'Knockout';
    const kCreated = buildMatchCreatedPayload(knockout);
    expect(kCreated.files[0]?.name).toBe('knockout_start.jpg');
    expect(kCreated.embeds[0]?.toJSON().description).toContain('### KNOCKOUT');

    knockout.status = 'LOBBY';
    const lobbyDesc = buildLobbyEmbed(knockout).toJSON().description ?? '';
    expect(lobbyDesc).toContain('### 🏟️ Match Lobby');
    expect(lobbyDesc).not.toContain('Live Match Score');
    expect(lobbyDesc).toContain(`**#1 • ${ATK_EMOJI} Attack:**\n<@u1> 🧢 👑\n\n**#2 • ${MID_EMOJI} Midfield:**`);

    const kPayload = buildLobbyPayload(knockout);
    expect(kPayload.files[0]?.name).toBe('knockout_start.jpg');
    expect(kPayload.embeds[0]?.toJSON().image?.url).toBe('attachment://knockout_start.jpg');
  });

  it('transitions tied Knockout match -> Extra Time (91-120) -> 3v3 Penalty Shootout & stats', async () => {
    const m = createFullMatch('u1');
    m.mode = 'Knockout';
    performToss(m, 'u1', () => 0.1); // T1 wins toss
    chooseTossOption(m, 'u1', 'CENTRE');
    startMatch(m, 'u1');

    // Fast-forward to Turn 28 tied 1-1
    m.teams[1].score = 1;
    m.teams[2].score = 1;
    m.turn = 28;
    m.halfTimeTriggered = true;
    m.subPhase = 'DUEL';
    m.duel = { kind: 'MID_VS_MID', possessingTeam: 1, possessionRole: 'MID', facingRole: 'MID', keepUpgrade: null, possessionChoice: null, facingChoice: null };
    submitDuelChoice(m, 'u2', 'POSSESSION', 'PASS_TO_ATK');
    const etRes = submitDuelChoice(m, 'u5', 'FACING', 'DRIBBLE');

    expect(etRes.triggeredExtraTime).toBe(true);
    expect(m.extraTime).toBe(true);
    expect(m.turn).toBe(29);
    expect(turnToMinute(29)).toBe(91);
    expect(m.maxTurns).toBe(36);
    expect(m.subPhase).toBe('KICKOFF');

    // ET Half-Time switch at Turn 32 -> 33 (106')
    submitKickoff(m, 'u1', 'PASS_TO_MID');
    m.turn = 32;
    submitDuelChoice(m, 'u2', 'POSSESSION', 'PASS_TO_ATK');
    submitDuelChoice(m, 'u5', 'FACING', 'DRIBBLE');
    expect(m.turn).toBe(33);
    expect(turnToMinute(33)).toBe(106);
    expect(m.subPhase).toBe('KICKOFF');

    // End ET Turn 36 still tied -> 3v3 Penalty Shootout
    submitKickoff(m, 'u4', 'PASS_TO_MID');
    m.turn = 36;
    submitDuelChoice(m, 'u5', 'POSSESSION', 'PASS_TO_ATK');
    const soRes = submitDuelChoice(m, 'u2', 'FACING', 'DRIBBLE');
    expect(soRes.triggeredShootout).toBe(true);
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

    // Round 1: u1 scores (Left vs Right), u4 misses/saved (Centre vs Centre)
    expect(takeTurn(1, 'ATK', 'LEFT', 'RIGHT').gifEvent).toBe('shootout_left_goal');
    expect(getEligibleShootoutRoles(m, 1)).toEqual(['MID', 'DEF']);
    expect(takeTurn(2, 'ATK', 'CENTRE', 'CENTRE').gifEvent).toBe('shootout_centre_miss');

    // Round 2: u2 scores, u5 misses -> mathematically 2-0 with 1 left -> Team 1 clinches immediately!
    takeTurn(1, 'MID', 'RIGHT', 'LEFT');
    const winRes = takeTurn(2, 'MID', 'LEFT', 'LEFT');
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
    expect(u3Stats?.penaltySaves).toBe(2);
    await store.close();
  });

  it('supports Sudden Death and 30s timeout auto-resolution', () => {
    const m = createFullMatch('u1');
    m.mode = 'Knockout';
    performToss(m, 'u1', () => 0.1);
    chooseTossOption(m, 'u1', 'CENTRE');
    startMatch(m, 'u1');
    m.status = 'PENALTY_SHOOTOUT';
    m.shootout = {
      round: 4, kicksInRound: 0, firstTeam: 1, kickingTeam: 1, stage: 'CAPTAIN_PICK',
      shooterRole: null, shooterUserId: null, chosenDirection: null,
      usedRolesThisCycle: { 1: [], 2: [] }, scores: { 1: 2, 2: 2 }, kicksTaken: { 1: 3, 2: 3 },
      history: [], winnerTeam: null,
    };

    // Timeout Captain Pick -> auto-picks ATK; Timeout Striker -> CENTRE; DEF dives LEFT -> GOAL (3-2)
    expect(forceResolveShootoutTimeout(m).ok).toBe(true);
    expect(m.shootout.stage).toBe('STRIKER_PICK');
    expect(forceResolveShootoutTimeout(m).ok).toBe(true);
    expect(m.shootout.stage).toBe('DEF_PICK');
    expect(submitShootoutSave(m, 'u6', 'LEFT').triggeredFulltime).toBeUndefined();

    // T2 DEF timeout dives CENTRE -> T2 kicks CENTRE -> SAVED by u3 -> T1 wins 3-2 in Sudden Death!
    forceResolveShootoutTimeout(m);
    forceResolveShootoutTimeout(m);
    const finalRes = forceResolveShootoutTimeout(m);
    expect(finalRes.triggeredFulltime).toBe(true);
    expect(m.shootout.winnerTeam).toBe(1);
  });
});
