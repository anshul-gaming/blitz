import { describe, expect, it } from 'vitest';
import {
  agreeHalftimeResume,
  canShowLivescore,
  changeCaptain,
  changeHost,
  changeTeamName,
  chooseTossOption,
  createMatch,
  joinMatch,
  kickPlayer,
  leaveMatch,
  performToss,
  startMatch,
  submitDuelChoice,
  submitKickoff,
  submitSaveAttempt,
  submitShotChoice,
  substitutePlayer,
  swapPlayers,
  yeetMatch,
} from '../src/engine/stateMachine.js';
import { createFullMatch, makeUser } from './helpers.js';

describe('Lobby, Team Management, Toss & Start', () => {
  it('blocks /leave and /livescore until 6 players join, then auto-triggers livescore at 6', () => {
    const match = createMatch({ id: 'm1', guildId: 'g1', channelId: 'c1', hostId: 'u1' });

    for (let i = 1; i <= 5; i++) {
      const res = joinMatch(match, makeUser(`u${i}`));
      expect(res.ok).toBe(true);
      expect(res.triggeredLivescore).toBeUndefined();
      expect(canShowLivescore(match)).toBe(false);
    }

    const earlyLeave = leaveMatch(match, 'u2');
    expect(earlyLeave.ok).toBe(false);
    expect(earlyLeave.error).toContain('6 players');

    const sixth = joinMatch(match, makeUser('u6'));
    expect(sixth.ok).toBe(true);
    expect(sixth.triggeredLivescore).toBe(true);
    expect(canShowLivescore(match)).toBe(true);

    // Leaving is allowed once 6 players are in before match starts
    const allowedLeave = leaveMatch(match, 'u6');
    expect(allowedLeave.ok).toBe(true);
    expect(match.status).toBe('LOBBY');
    expect(canShowLivescore(match)).toBe(false);
  });

  it('allows swaps and empty-slot moves during LOBBY before all players join', () => {
    const match = createMatch({ id: 'm_lob', guildId: 'g1', channelId: 'c1', hostId: 'u1' });
    for (let i = 1; i <= 4; i++) joinMatch(match, makeUser(`u${i}`));
    expect(match.status).toBe('LOBBY');

    // Host swaps occupied #2 <-> #4 (inter-team in LOBBY) and moves #3 into empty #5
    expect(swapPlayers(match, 'u1', 2, 4).ok).toBe(true);
    expect(match.slots[2]?.userId).toBe('u4');
    expect(match.slots[4]?.userId).toBe('u2');
    expect(swapPlayers(match, 'u1', 3, 5).ok).toBe(true);
    expect(match.slots[3]).toBeUndefined();
    expect(match.slots[5]?.userId).toBe('u3');

    // Next /join fills the opened #3 slot cleanly
    expect(joinMatch(match, makeUser('u5')).ok).toBe(true);
    expect(match.slots[3]?.userId).toBe('u5');
  });

  it('enforces /swap permissions for Host vs Captain and blocks inter-team swaps during halftime', () => {
    const match = createFullMatch('u1'); // u1 = T1 ATK (captain), u4 = T2 ATK (captain)

    // Non-host, non-captain (u2 = T1 MID) cannot swap
    expect(swapPlayers(match, 'u2', 1, 2).ok).toBe(false);

    // Captain u4 (Team 2) can swap within Team 2 (4 <-> 5), but not inter-team (4 <-> 1)
    expect(swapPlayers(match, 'u4', 4, 1).ok).toBe(false);
    const t2Intra = swapPlayers(match, 'u4', 4, 5);
    expect(t2Intra.ok).toBe(true);
    expect(match.slots[5]?.userId).toBe('u4');
    // Captaincy follows u4 to MID
    expect(match.teams[2].captainPosition).toBe('MID');

    // Host u1 can swap inter-team pre-match (3 <-> 6)
    expect(swapPlayers(match, 'u1', 3, 6).ok).toBe(true);
    expect(match.slots[3]?.userId).toBe('u6');
    expect(match.slots[6]?.userId).toBe('u3');

    // Start match -> /swap MUST be blocked mid-game (IN_PROGRESS)
    performToss(match, 'u1', () => 0.1); // Team 1 wins
    chooseTossOption(match, 'u1', 'CENTRE');
    startMatch(match, 'u1');
    expect(swapPlayers(match, 'u1', 1, 2).ok).toBe(false);
    expect(swapPlayers(match, 'u4', 4, 5).ok).toBe(false);

    // Move to HALFTIME -> intra-team swaps allowed, inter-team swaps rejected even for host
    match.status = 'HALFTIME';
    expect(swapPlayers(match, 'u1', 1, 4).ok).toBe(false);
    expect(swapPlayers(match, 'u1', 1, 2).ok).toBe(true);
  });

  it('handles /cc, /ctn, and /sub including preventing re-substitution', () => {
    const match = createFullMatch('u1');

    // /cc host only
    expect(changeCaptain(match, 'u2', 1, 'MID').ok).toBe(false);
    expect(changeCaptain(match, 'u1', 1, 'MID').ok).toBe(true);
    expect(match.teams[1].captainPosition).toBe('MID'); // Now u2 is T1 captain

    // /ctn host both, captain own only
    expect(changeTeamName(match, 'u2', 2, 'Hackers').ok).toBe(false);
    expect(changeTeamName(match, 'u2', 1, 'Lions').ok).toBe(true);
    expect(changeTeamName(match, 'u1', 2, 'Tigers').ok).toBe(true);
    expect(match.teams[1].name).toBe('Lions');
    expect(match.teams[2].name).toBe('Tigers');

    // /sub captain only, cannot re-sub subbed-in or subbed-out player
    expect(substitutePlayer(match, 'u1', 'ATK', makeUser('u7')).ok).toBe(false); // u1 is no longer captain
    const subRes = substitutePlayer(match, 'u2', 'ATK', makeUser('u7')); // u2 subs u1 -> u7
    expect(subRes.ok).toBe(true);
    expect(match.slots[1]?.userId).toBe('u7');

    // Cannot sub u7 out again ("A substituted player can't get substituted again")
    expect(substitutePlayer(match, 'u2', 'ATK', makeUser('u8')).ok).toBe(false);
    // Cannot sub u1 back into DEF either
    expect(substitutePlayer(match, 'u2', 'DEF', makeUser('u1')).ok).toBe(false);
  });

  it('completes toss (Centre vs Side), /start requires toss, and /yeet obeys admin/host perms', () => {
    const match = createFullMatch('u1');

    // Cannot start before toss
    expect(startMatch(match, 'u1').ok).toBe(false);

    // Toss winner Team 2 chooses Side -> Team 1 gets 1st half, Team 2 gets 2nd half
    expect(performToss(match, 'u4', () => 0.9).ok).toBe(true);
    expect(match.toss.winnerTeam).toBe(2);
    expect(chooseTossOption(match, 'u1', 'SIDE').ok).toBe(false); // wrong captain
    expect(chooseTossOption(match, 'u4', 'SIDE').ok).toBe(true);
    expect(match.toss.firstHalfKickoffTeam).toBe(1);
    expect(match.toss.secondHalfKickoffTeam).toBe(2);

    // Only host can /start
    expect(startMatch(match, 'u4').ok).toBe(false);
    expect(startMatch(match, 'u1').ok).toBe(true);
    expect(match.status).toBe('IN_PROGRESS');
    expect(match.subPhase).toBe('KICKOFF');

    // Kick-Off by Team 1 ATK (u1)
    expect(submitKickoff(match, 'u4', 'PASS_TO_MID').ok).toBe(false);
    expect(submitKickoff(match, 'u1', 'PASS_TO_MID').ok).toBe(true);
    expect(match.subPhase).toBe('DUEL');
    expect(match.duel?.kind).toBe('MID_VS_MID');

    // Yeet check
    expect(yeetMatch(match, 'u2', false).ok).toBe(false);
    expect(yeetMatch(match, 'u2', true).ok).toBe(true);
    expect(match.status).toBe('YEETED');
  });

  it('handles /ch host transfer and dual-captain Half-Time resume agreement', () => {
    const m = createFullMatch('u1');
    performToss(m, 'u1', () => 0.1);
    chooseTossOption(m, 'u1', 'CENTRE');

    // Non-host non-admin cannot change host; host or admin can transfer even to spectator
    expect(changeHost(m, 'u2', makeUser('u3'), false).ok).toBe(false);
    expect(changeHost(m, 'u1', makeUser('u2'), false).ok).toBe(true);
    expect(m.hostId).toBe('u2');
    // Admin can transfer host if current host goes offline
    expect(changeHost(m, 'admin9', makeUser('u4'), true).ok).toBe(true);
    expect(m.hostId).toBe('u4');
    expect(startMatch(m, 'u1').ok).toBe(false);
    expect(startMatch(m, 'u4').ok).toBe(true);

    // Move to HALFTIME where u4 is BOTH Team 2 Captain AND Host: clicking Agree still waits for Team 1 Captain (u1)
    m.status = 'HALFTIME';
    m.subPhase = null;
    expect(agreeHalftimeResume(m, 'u2').ok).toBe(false); // non-captain rejected
    const cap2Agree = agreeHalftimeResume(m, 'u4');
    expect(cap2Agree.ok).toBe(true);
    expect(cap2Agree.phaseChanged).toBe(false);
    expect(m.status).toBe('HALFTIME');

    const cap1Agree = agreeHalftimeResume(m, 'u1');
    expect(cap1Agree.ok).toBe(true);
    expect(cap1Agree.phaseChanged).toBe(true);
    expect(m.status).toBe('IN_PROGRESS');
    expect(m.kickoffTeam).toBe(2);
  });

  it('gives zero free pass or assist credit from Kick-Off when receiver scores on next turn', () => {
    const m = createFullMatch('u1');
    performToss(m, 'u1', () => 0.1);
    chooseTossOption(m, 'u1', 'CENTRE');
    startMatch(m, 'u1');
    submitKickoff(m, 'u1', 'PASS_TO_MID');
    expect(m.stats.u1?.passesCompleted).toBe(0);
    expect(m.lastPasserUserId).toBeNull();

    // MID (u2) dribbles past u5 into MID_VS_DEF then scores LONG_SHOT -> u1 must have 0 assists & 0 passes!
    submitDuelChoice(m, 'u2', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m, 'u5', 'FACING', 'PASS_TO_ATK');
    submitDuelChoice(m, 'u2', 'POSSESSION', 'LONG_SHOT');
    submitDuelChoice(m, 'u6', 'FACING', 'DRIBBLE');
    const shot = m.shooting!.options[0]!;
    submitShotChoice(m, 'u2', shot);
    submitSaveAttempt(m, 'u6', m.saving!.options[1]!);
    submitSaveAttempt(m, 'u6', m.saving!.options[2]!);
    const goalRes = submitSaveAttempt(m, 'u6', m.saving!.options[3]!);
    expect(goalRes.triggeredGoal?.scorerId).toBe('u2');
    expect(goalRes.triggeredGoal?.assistId).toBeNull();
    expect(m.stats.u1?.assists).toBe(0);
    expect(m.stats.u1?.passesCompleted).toBe(0);
  });

  it('handles /kick by player or slot for Host/Admin pre-match, protects Host, and blocks post-kickoff', () => {
    const match = createMatch({ id: 'm_kick', guildId: 'g1', channelId: 'c1', hostId: 'u1' });
    joinMatch(match, makeUser('u1'));
    joinMatch(match, makeUser('u2'));
    joinMatch(match, { id: 'bot_99_1', username: 'Bot_99', displayName: 'Bot_99' });

    // Non-host non-admin rejected; host protected; mismatched slot/user rejected
    expect(kickPlayer(match, 'u2', { userId: 'u2' }, false).ok).toBe(false);
    expect(kickPlayer(match, 'u1', { userId: 'u1' }, false).ok).toBe(false);
    expect(kickPlayer(match, 'u1', {}, false).ok).toBe(false);
    expect(kickPlayer(match, 'u1', { userId: 'u2', slot: 3 }, false).ok).toBe(false);

    // Host kicks human in LOBBY (before 6 players join)
    const kickHuman = kickPlayer(match, 'u1', { userId: 'u2' }, false);
    expect(kickHuman.ok).toBe(true);
    expect(match.slots[2]).toBeUndefined();
    expect(match.stats.u2).toBeUndefined();

    // Fill remaining slots up to READY and perform partial toss
    joinMatch(match, makeUser('u2'));
    joinMatch(match, makeUser('u4'));
    joinMatch(match, makeUser('u5'));
    joinMatch(match, makeUser('u6'));
    expect(match.status).toBe('READY');
    performToss(match, 'u1', () => 0.1);
    expect(match.toss.winnerTeam).toBe(1);

    // Moderation admin kicks Bot_99 by slot #3 -> status returns to LOBBY and toss resets
    const kickBot = kickPlayer(match, 'mod_user', { slot: 3 }, true);
    expect(kickBot.ok).toBe(true);
    expect(kickBot.phaseChanged).toBe(true);
    expect(match.slots[3]).toBeUndefined();
    expect(match.status).toBe('LOBBY');
    expect(match.toss.winnerTeam).toBeNull();

    // Re-fill and start -> kicking blocked after kickoff
    joinMatch(match, makeUser('u3'));
    performToss(match, 'u1', () => 0.1);
    chooseTossOption(match, 'u1', 'CENTRE');
    startMatch(match, 'u1');
    expect(kickPlayer(match, 'u1', { userId: 'u3' }, true).ok).toBe(false);
  });
});
