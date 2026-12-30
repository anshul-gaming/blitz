import { describe, expect, it } from 'vitest';
import {
  buildCaptainChangeNoticeText,
  buildHelpEmbed,
  buildHostChangeNoticeText,
  buildJoinNoticeText,
  buildLeaveNoticeText,
  buildSwapNoticeText,
  buildTeamRenameNoticeText,
} from '../src/discord/lobbyEmbeds.js';
import { buildKickoffGraphicPayload } from '../src/discord/matchPreGameEmbeds.js';
import { buildQuestsTabPayload } from '../src/discord/questCommands.js';
import { renderScoreboardCardSync } from '../src/renderers/broadcastMatchCanvas.js';
import { renderMatchdayCardSync } from '../src/renderers/matchdayCanvas.js';
import {
  changeCaptain,
  changeHost,
  changeTeamName,
  chooseTossOption,
  createMatch,
  joinMatch,
  performToss,
  startMatch,
  substitutePlayer,
  swapPlayers,
} from '../src/engine/stateMachine.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { createFullMatch, makeUser } from './helpers.js';

describe('Broadcast V2 UI Features (/start, 1-line Notices, Extreme Fulltime, Quests & Help)', () => {
  it('renders clean 1-line roster/captain/host/rename/swap notices and /start Matchday Kick-Off card', async () => {
    const m = createMatch({ id: 'v2-ui', guildId: 'g1', channelId: 'c1', hostId: 'u1', mode: 'Knockout' });
    joinMatch(m, makeUser('u1'));
    joinMatch(m, makeUser('u2'));
    joinMatch(m, makeUser('u3'));
    expect(buildJoinNoticeText(m, m.slots[3]!)).toContain('joined the lobby as **Team 1 DEF** (**3/6**)');

    joinMatch(m, makeUser('u4'));
    joinMatch(m, makeUser('u5'));
    joinMatch(m, makeUser('u6'));
    expect(buildJoinNoticeText(m, m.slots[6]!)).toContain('Lobby full! Host <@u1> can run `/toss`');

    changeCaptain(m, 'u1', 2, 'DEF');
    expect(buildCaptainChangeNoticeText(m, 2, 'DEF')).toBe('🧢 <@u6> is now assigned as **Team 2 Captain** (`DEF`).');

    changeHost(m, 'u1', makeUser('u2'));
    expect(buildHostChangeNoticeText(m, 'u2')).toBe('👑 <@u2> is now assigned as **Match Host**.');

    changeTeamName(m, 'u2', 1, 'North London');
    expect(buildTeamRenameNoticeText(1, 'North London')).toBe('🏷️ **Team 1** is now named **North London**.');

    swapPlayers(m, 'u2', 1, 2);
    expect(buildSwapNoticeText(m, 1, 2)).toContain('🔄 Swapped <@u2>');

    performToss(m, 'u2', () => 0.1);
    chooseTossOption(m, 'u2', 'CENTRE');
    startMatch(m, 'u2');

    // /start Matchday Kick-Off graphic uses new Broadcast Matchday Card instead of cartoon stadium base
    const ko = await buildKickoffGraphicPayload(m);
    expect(ko.files[0]?.name).toBe('kickoff.png');
    expect(ko.embeds[0]?.toJSON().image?.url).toBe('attachment://kickoff.png');

    const prePng = renderMatchdayCardSync(m, { phase: 'KICKOFF' });
    expect(prePng.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    // 5v5 lobby card renders all 10 slots cleanly without overflow
    const m5 = createMatch({ id: 'v2-5v5', guildId: 'g1', channelId: 'c5', hostId: 'u1', teamSize: '5v5' });
    for (let i = 1; i <= 10; i++) joinMatch(m5, makeUser(`p${i}`));
    const m5Png = renderMatchdayCardSync(m5);
    expect(m5Png.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    delete m.slots[6];
    expect(buildLeaveNoticeText(m, 'u6')).toContain('left the lobby (**5/6**)');
  });

  it('handles extreme 5-5 scores with all subs & Sudden Death pens, plus compact /quests and /help', async () => {
    const m = createFullMatch('u1');
    m.mode = 'Knockout';
    performToss(m, 'u1', () => 0.1);
    chooseTossOption(m, 'u1', 'CENTRE');
    startMatch(m, 'u1');
    m.teams[1].score = 5;
    m.teams[2].score = 5;
    substitutePlayer(m, 'u1', 'DEF', makeUser('u7'));
    substitutePlayer(m, 'u4', 'MID', makeUser('u8'));
    m.timeline = [
      { minute: 4, kind: 'GOAL', team: 1, userId: 'u1', displayName: 'Player_u1', secondaryName: 'Player_u2' },
      { minute: 19, kind: 'GOAL', team: 1, userId: 'u1', displayName: 'Player_u1' },
      { minute: 38, kind: 'CARD', team: 2, userId: 'u6', displayName: 'Player_u6' },
      { minute: 55, kind: 'PENALTY_GOAL', team: 2, userId: 'u4', displayName: 'Player_u4' },
      { minute: 88, kind: 'SUB', team: 1, userId: 'u7', displayName: 'Player_u7', secondaryName: 'Player_u3' },
      { minute: 94, kind: 'SUB', team: 2, userId: 'u8', displayName: 'Player_u8', secondaryName: 'Player_u5' },
    ];
    m.shootout = {
      round: 7, kicksInRound: 0, firstTeam: 1, kickingTeam: 1, stage: 'CAPTAIN_PICK',
      shooterRole: null, shooterUserId: null, chosenDirection: null,
      usedRolesThisCycle: { 1: [], 2: [] }, scores: { 1: 6, 2: 5 }, kicksTaken: { 1: 7, 2: 7 },
      history: [], winnerTeam: 1,
    };

    const webp = renderScoreboardCardSync(m, 'FULLTIME', { name: 'Player_u1', rating: 9.8, team: 1 }, undefined, 'webp');
    expect(webp.subarray(0, 4).toString('ascii')).toBe('RIFF');

    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const qPayload = await buildQuestsTabPayload(store, 'g1', 'u1', 'daily');
    const qDesc = qPayload.embeds[0]!.toJSON().description!;
    expect(qDesc).not.toContain('🟩');
    expect(qDesc).toMatch(/`0\/\d+`\s+\(0%\)/);
    await store.close();

    const helpFields = buildHelpEmbed().toJSON().fields ?? [];
    expect(helpFields.map((f) => f.name)).toEqual([
      'Match Play',
      'Tactics & Captains',
      'Profile & Ranks',
      'Economy & Quests',
      'Community & Staff',
      'Policies & Support',
    ]);
  });
});
