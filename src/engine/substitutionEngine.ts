import { formatShortClockMinute, turnToMinute } from './clock.js';
import { getSlotNumber } from './constants.js';
import { is5v5Match } from './fiveVfiveEngine.js';
import { ensureStats, findPlayerSlot, getActorCaptainTeam, getSlot, pushEvent, type UserIdentity } from './matchUtils.js';
import { isUserActiveInCurrentPhase, resetTeamHalftimeReady, syncActiveUserIdsAfterRosterChange } from './teamManagement.js';
import type { EngineResult, MatchState, PlayerSlot, Position, SlotNumber, TeamId } from '../types/match.js';

function isSubAllowedStatus(status: MatchState['status']): boolean {
  return status === 'READY' || status === 'IN_PROGRESS' || status === 'HALFTIME' || status === 'PENALTY_SHOOTOUT';
}

function validateSubSlot(
  match: MatchState,
  captainTeam: TeamId,
  position: Position,
  incoming: UserIdentity,
  explicitSlot?: SlotNumber,
): { ok: true; slotNum: SlotNumber; outgoing: PlayerSlot } | { ok: false; error: string } {
  if (!isSubAllowedStatus(match.status)) return { ok: false, error: 'Substitutions are unavailable right now.' };
  if (findPlayerSlot(match, incoming.id)) return { ok: false, error: `**${incoming.displayName}** is already playing.` };
  if (match.subbedOutUserIds.includes(incoming.id)) return { ok: false, error: `**${incoming.displayName}** was already subbed out.` };

  let slotNum = is5v5Match(match) ? getSlot(match, captainTeam, position).slot : getSlotNumber(captainTeam, position);
  if (explicitSlot) {
    const explicit = match.slots[explicitSlot];
    if (!explicit || explicit.team !== captainTeam) return { ok: false, error: 'Selected slot does not belong to your team.' };
    slotNum = explicitSlot;
  }
  const outgoing = match.slots[slotNum];
  if (!outgoing) return { ok: false, error: 'Slot is empty.' };
  if (outgoing.wasSubbedIn) return { ok: false, error: `**${outgoing.displayName}** cannot be substituted again.` };
  return { ok: true, slotNum, outgoing };
}

function executeSubstitution(match: MatchState, team: TeamId, outgoing: PlayerSlot, incoming: UserIdentity): EngineResult {
  const wasActiveInTurn = isUserActiveInCurrentPhase(match, outgoing.userId);
  const subbedPendingShooter = match.subPhase === 'SHOOTING' && match.shooting?.shooterUserId === outgoing.userId;

  match.subbedOutUserIds.push(outgoing.userId);
  match.slots[outgoing.slot] = {
    slot: outgoing.slot,
    team,
    position: outgoing.position,
    role5v5: outgoing.role5v5,
    userId: incoming.id,
    username: incoming.username,
    displayName: incoming.displayName,
    avatarUrl: incoming.avatarUrl,
    warningCard: false,
    wasSubbedIn: true,
  };
  const inStats = ensureStats(match, incoming, team);
  if (subbedPendingShooter && match.stats[outgoing.userId] && match.stats[outgoing.userId]!.shotsTaken > 0) {
    match.stats[outgoing.userId]!.shotsTaken -= 1;
    inStats.shotsTaken += 1;
  }
  if (match.lastPasserUserId === outgoing.userId) match.lastPasserUserId = incoming.id;
  syncActiveUserIdsAfterRosterChange(match);
  if (outgoing.position === match.teams[team].captainPosition) resetTeamHalftimeReady(match, team);
  if (match.pendingSubs?.[team]) delete match.pendingSubs[team];

  (match.timeline ??= []).push({
    minute: match.turn > 0 ? turnToMinute(match.turn, match.teamSize) : 0,
    minuteLabel: match.turn > 0 ? formatShortClockMinute(match) : "0'",
    kind: 'SUB',
    team,
    userId: incoming.id,
    displayName: incoming.displayName,
    secondaryName: outgoing.displayName,
  });

  const events: string[] = [];
  pushEvent(match, events, `🔁 **Sub (${outgoing.role5v5 ?? outgoing.position}):** ${outgoing.displayName} ➡️ **${incoming.displayName}**`);
  return { ok: true, events, gifEvent: 'sub', actorUserId: incoming.id, refreshActivePrompt: wasActiveInTurn || match.status === 'HALFTIME' };
}

function resolveSubTeam(
  match: MatchState,
  actorId: string,
  explicitSlot: SlotNumber | undefined,
  isOwner: boolean,
  explicitTeam?: TeamId,
): { ok: true; team: TeamId } | { ok: false; error: string } {
  const captainTeam = getActorCaptainTeam(match, actorId);
  if (!isOwner) {
    return captainTeam ? { ok: true, team: captainTeam } : { ok: false, error: 'Only a team captain can substitute.' };
  }
  if (explicitSlot) {
    const explicit = match.slots[explicitSlot];
    if (!explicit) return { ok: false, error: `Slot #${explicitSlot} is empty.` };
    if (explicitTeam && explicit.team !== explicitTeam) {
      return { ok: false, error: `Slot #${explicitSlot} belongs to ${match.teams[explicit.team].name}, not ${match.teams[explicitTeam].name}.` };
    }
    return { ok: true, team: explicit.team };
  }
  if (explicitTeam) return { ok: true, team: explicitTeam };
  if (captainTeam) return { ok: true, team: captainTeam };
  return { ok: false, error: 'Pick `team` (Team 1 / Team 2) or `slot` to substitute a player as Bot Owner.' };
}

export function substitutePlayer(
  match: MatchState,
  actorId: string,
  position: Position,
  incoming: UserIdentity,
  explicitSlot?: SlotNumber,
  isOwner = false,
  explicitTeam?: TeamId,
): EngineResult {
  const teamPick = resolveSubTeam(match, actorId, explicitSlot, isOwner, explicitTeam);
  if (!teamPick.ok) return { ok: false, error: teamPick.error, events: [] };
  const check = validateSubSlot(match, teamPick.team, position, incoming, explicitSlot);
  if (!check.ok) return { ok: false, error: check.error, events: [] };
  return executeSubstitution(match, teamPick.team, check.outgoing, incoming);
}

/** Queue a pending substitution request requiring the incoming player to run `/subconfirm`. */
export function requestSubstitution(
  match: MatchState,
  actorId: string,
  position: Position,
  incoming: UserIdentity,
  explicitSlot?: SlotNumber,
  now = Date.now(),
  isOwner = false,
  explicitTeam?: TeamId,
): EngineResult {
  const teamPick = resolveSubTeam(match, actorId, explicitSlot, isOwner, explicitTeam);
  if (!teamPick.ok) return { ok: false, error: teamPick.error, events: [] };
  const check = validateSubSlot(match, teamPick.team, position, incoming, explicitSlot);
  if (!check.ok) return { ok: false, error: check.error, events: [] };
  match.pendingSubs ??= {};
  match.pendingSubs[teamPick.team] = {
    team: teamPick.team,
    slot: check.slotNum,
    position: check.outgoing.position,
    outgoingUserId: check.outgoing.userId,
    outgoingDisplayName: check.outgoing.displayName,
    incoming,
    requestedByUserId: actorId,
    requestedAt: now,
  };
  const roleLabel = check.outgoing.role5v5 ?? check.outgoing.position;
  return {
    ok: true,
    events: [
      `🔁 **Sub Request (${match.teams[teamPick.team].name} • ${roleLabel}):** ${check.outgoing.displayName} ➡️ <@${incoming.id}>\n<@${incoming.id}>, run \`/subconfirm\` to enter the match!`,
    ],
  };
}

/** Confirm and execute a pending substitution request by the incoming player. */
export function confirmSubstitution(match: MatchState, incoming: UserIdentity): EngineResult {
  if (!isSubAllowedStatus(match.status)) return { ok: false, error: 'Substitutions are unavailable right now.', events: [] };
  const pending = ([1, 2] as const).map((t) => match.pendingSubs?.[t]).find((p) => p?.incoming.id === incoming.id);
  if (!pending) return { ok: false, error: 'You do not have a pending substitution request in this match.', events: [] };

  const currentSlot = match.slots[pending.slot];
  const movedSlot = currentSlot?.userId === pending.outgoingUserId ? currentSlot : findPlayerSlot(match, pending.outgoingUserId);
  if (!movedSlot || movedSlot.team !== pending.team || movedSlot.wasSubbedIn) {
    delete match.pendingSubs?.[pending.team];
    return { ok: false, error: `**${pending.outgoingDisplayName}** is no longer eligible to be substituted.`, events: [] };
  }
  if (findPlayerSlot(match, incoming.id)) {
    delete match.pendingSubs?.[pending.team];
    return { ok: false, error: `**${incoming.displayName}** is already playing.`, events: [] };
  }
  if (match.subbedOutUserIds.includes(incoming.id)) {
    delete match.pendingSubs?.[pending.team];
    return { ok: false, error: `**${incoming.displayName}** was already subbed out.`, events: [] };
  }
  return executeSubstitution(match, pending.team, movedSlot, incoming);
}
