import { getTeamSlots5v5, is5v5Match } from './fiveVfiveEngine.js';
import {
  enterShooting, finalizeTurnProgress, getSlot, getTeamCaptain, pushEvent, transitionToDuel,
} from './matchUtils.js';
import { formatCasualShotSummary, isTournamentMatch } from './matchVisibility.js';
import type { DuelKind, EngineResult, MatchState, PlayerSlot, Position, SlotNumber, TeamId } from '../types/match.js';

export function selectFreeKickMode(
  match: MatchState,
  actorId: string,
  mode: 'DIRECT' | 'INDIRECT',
): EngineResult {
  if (match.status !== 'IN_PROGRESS' || match.subPhase !== 'SET_PIECE_CAPTAIN_PICK' || match.captainPick?.kind !== 'FREE_KICK') {
    return { ok: false, error: 'No Free Kick mode selection is active.', events: [] };
  }
  const captain = getTeamCaptain(match, match.captainPick.team);
  if (actorId !== captain.userId) {
    return { ok: false, error: `Only **${captain.displayName}** can choose Direct or Indirect.`, events: [] };
  }
  match.captainPick.freeKickMode = mode;
  return { ok: true, events: [], phaseChanged: false };
}

export function buildIndirectFkPassSetup(
  match: MatchState,
  team: TeamId,
  takerSlot: SlotNumber,
): { options: string[]; targetSlots: Record<string, SlotNumber> } {
  const targetSlots: Record<string, SlotNumber> = {};
  if (is5v5Match(match)) {
    const mates = getTeamSlots5v5(match, team)
      .filter((s) => s.slot !== takerSlot)
      .sort((a, b) => (a.position === 'ATK' ? -1 : b.position === 'ATK' ? 1 : 0));
    const specs: Array<{ prefix: string; mate: PlayerSlot }> = [
      { prefix: 'Ground Pass', mate: mates[0]! },
      { prefix: 'Lofted Ball', mate: mates[1] ?? mates[0]! },
      { prefix: 'Through Ball', mate: mates[2] ?? mates[0]! },
      { prefix: 'Driven Pass', mate: mates[3] ?? mates[1] ?? mates[0]! },
      { prefix: 'Whipped Cross', mate: mates[0]! },
    ];
    const options = specs.map(({ prefix, mate }) => {
      const label = `${prefix} to ${mate.role5v5 ?? mate.position} (${mate.displayName})`.slice(0, 100);
      targetSlots[label] = mate.slot;
      return label;
    });
    return { options, targetSlots };
  }

  const taker = match.slots[takerSlot];
  const others = (['ATK', 'MID', 'DEF'] as const)
    .filter((p) => p !== taker?.position)
    .map((p) => getSlot(match, team, p));
  const [p1, p2] = [others[0]!, others[1]!];
  const defs: Array<{ label: string; target: SlotNumber }> = [
    { label: `Ground Pass to ${p1.position}`, target: p1.slot },
    { label: `Lofted Ball to ${p1.position}`, target: p1.slot },
    { label: `Whipped Cross to ${p1.position}`, target: p1.slot },
    { label: `Ground Pass to ${p2.position}`, target: p2.slot },
    { label: `Lofted Ball to ${p2.position}`, target: p2.slot },
  ];
  for (const d of defs) targetSlots[d.label] = d.target;
  return { options: defs.map((d) => d.label), targetSlots };
}

export function resolveFreeKickCaptainChoice(
  match: MatchState,
  team: TeamId,
  mode: 'DIRECT' | 'INDIRECT',
  chosen: PlayerSlot,
  events: string[],
): EngineResult {
  const roleTag = chosen.role5v5 ?? chosen.position;
  match.lastPasserUserId = null;
  match.lastPasserTeam = null;

  if (mode === 'INDIRECT') {
    const setup = buildIndirectFkPassSetup(match, team, chosen.slot);
    match.subPhase = 'CORNER_PASS';
    match.cornerPass = {
      kind: 'INDIRECT_FK',
      attackingTeam: team,
      takerRole: chosen.position,
      takerSlot: chosen.slot,
      takerUserId: chosen.userId,
      options: setup.options,
      targetSlots: setup.targetSlots,
    };
    pushEvent(match, events, `⚡ **${chosen.displayName}** (${roleTag}) lines up the **Indirect Free Kick**!`);
    return { ok: true, events, actorUserId: chosen.userId, phaseChanged: true };
  }

  enterShooting(match, 'FREE_KICK', team, chosen.position, chosen.slot);
  pushEvent(match, events, `🎯 **${chosen.displayName}** (${roleTag}) lines up the **Direct Free Kick**!`);
  return { ok: true, events, actorUserId: chosen.userId, phaseChanged: true };
}

export function resolveDirectFreeKickSave(
  match: MatchState,
  saver: PlayerSlot,
  shooter: PlayerSlot,
  defendingTeam: TeamId,
  events: string[],
  now: number,
  rng: () => number = Math.random,
): EngineResult {
  const sv = match.saving!;
  const isTourney = isTournamentMatch(match);
  match.lastPasserUserId = null;
  match.lastPasserTeam = null;

  if (rng() < 0.5) {
    const atkTeam = sv.shootingTeam;
    const tipMsg = isTourney
      ? `🧤 **Tipped wide (#${sv.attempt})!** **${saver.displayName}** concedes a **Corner Kick**!`
      : `🧤 **Tipped wide (#${sv.attempt})!** **${saver.displayName}** concedes a **Corner Kick**!\n\n${formatCasualShotSummary(sv.chosenShot, sv.triedOptions)}`;
    match.saving = null;
    match.subPhase = 'SET_PIECE_CAPTAIN_PICK';
    match.captainPick = { kind: 'CORNER_KICK', team: atkTeam, reason: 'Free kick tipped behind for a corner' };
    pushEvent(match, events, tipMsg);
    return { ok: true, events, gifEvent: 'corner_save', actorUserId: saver.userId, phaseChanged: true };
  }

  match.stats[saver.userId]!.possessionWon += 1;
  match.stats[shooter.userId]!.possessionLost += 1;
  const saverRole = sv.saverRole;
  const nextKind: DuelKind = saverRole === 'MID' ? 'MID_DEFENSE_RECOVERY' : 'DEF_VS_ATK';
  const saveMsg = isTourney
    ? `🧤 **Saved (#${sv.attempt})!** **${saver.displayName}** holds the **Free Kick**!`
    : `🧤 **Saved (#${sv.attempt})!** **${saver.displayName}** holds the **Free Kick**!\n\n${formatCasualShotSummary(sv.chosenShot, sv.triedOptions)}`;
  match.saving = null;
  transitionToDuel(match, nextKind, defendingTeam, null, saver.slot);
  pushEvent(match, events, saveMsg);
  return { ...finalizeTurnProgress(match, events, now, null, null, 'free_kick_save'), actorUserId: saver.userId };
}
