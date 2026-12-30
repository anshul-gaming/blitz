import { getRequiredPlayerCount } from '../engine/fiveVfiveEngine.js';
import { getSlot } from '../engine/stateMachine.js';
import type { MatchState, PlayerSlot, Position, SlotNumber, TeamId } from '../types/match.js';
import { formatPlayerMention } from './turnCommentary.js';

export function buildJoinNoticeText(match: MatchState, joinedSlot: PlayerSlot): string {
  const count = Object.keys(match.slots).length;
  const req = getRequiredPlayerCount(match);
  const tName = match.teams[joinedSlot.team].name;
  const teamLabel = tName === `Team ${joinedSlot.team}` ? `Team ${joinedSlot.team}` : `Team ${joinedSlot.team} (${tName})`;
  const posLabel = joinedSlot.role5v5 ?? joinedSlot.position;
  const line = `⚽ ${formatPlayerMention(match, joinedSlot.userId)} joined the lobby as **${teamLabel} ${posLabel}** (**${count}/${req}**)`;
  return count >= req
    ? `${line}\n✅ Lobby full! Host ${formatPlayerMention(match, match.hostId)} can run \`/toss\`.`
    : line;
}

export function buildLeaveNoticeText(match: MatchState, userId: string): string {
  const count = Object.keys(match.slots).length;
  const req = getRequiredPlayerCount(match);
  return `👋 ${formatPlayerMention(match, userId)} left the lobby (**${count}/${req}**).`;
}

export function buildCaptainChangeNoticeText(match: MatchState, teamId: TeamId, pos: Position): string {
  const target = getSlot(match, teamId, pos);
  const tName = match.teams[teamId].name;
  const teamLabel = tName === `Team ${teamId}` ? `Team ${teamId}` : `${tName} (Team ${teamId})`;
  return `🧢 ${formatPlayerMention(match, target.userId)} is now assigned as **${teamLabel} Captain** (\`${target.role5v5 ?? pos}\`).`;
}

export function buildHostChangeNoticeText(match: MatchState, newHostUserId: string): string {
  return `👑 ${formatPlayerMention(match, newHostUserId)} is now assigned as **Match Host**.`;
}

export function buildTeamRenameNoticeText(teamId: TeamId, newName: string): string {
  return `🏷️ **Team ${teamId}** is now named **${newName}**.`;
}

export function buildSwapNoticeText(match: MatchState, snA: SlotNumber, snB: SlotNumber, fallbackText?: string): string {
  const sA = match.slots[snA];
  const sB = match.slots[snB];
  if (sA && sB) {
    return `🔄 Swapped ${formatPlayerMention(match, sA.userId)} (**Team ${sA.team} ${sA.role5v5 ?? sA.position}**) ↔ ${formatPlayerMention(match, sB.userId)} (**Team ${sB.team} ${sB.role5v5 ?? sB.position}**).`;
  }
  return fallbackText ?? '🔄 Updated team slots.';
}
