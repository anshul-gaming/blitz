import { getRequiredPlayerCount } from '../engine/fiveVfiveEngine.js';
import { getSlot } from '../engine/stateMachine.js';
import { formatPlayerMention } from './turnCommentary.js';
export function buildJoinNoticeText(match, joinedSlot) {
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
export function buildLeaveNoticeText(match, userId) {
    const count = Object.keys(match.slots).length;
    const req = getRequiredPlayerCount(match);
    return `👋 ${formatPlayerMention(match, userId)} left the lobby (**${count}/${req}**).`;
}
export function buildCaptainChangeNoticeText(match, teamId, pos) {
    const target = getSlot(match, teamId, pos);
    const tName = match.teams[teamId].name;
    const teamLabel = tName === `Team ${teamId}` ? `Team ${teamId}` : `${tName} (Team ${teamId})`;
    return `🧢 ${formatPlayerMention(match, target.userId)} is now assigned as **${teamLabel} Captain** (\`${target.role5v5 ?? pos}\`).`;
}
export function buildHostChangeNoticeText(match, newHostUserId) {
    return `👑 ${formatPlayerMention(match, newHostUserId)} is now assigned as **Match Host**.`;
}
export function buildTeamRenameNoticeText(teamId, newName) {
    return `🏷️ **Team ${teamId}** is now named **${newName}**.`;
}
export function buildSwapNoticeText(match, snA, snB, fallbackText) {
    const sA = match.slots[snA];
    const sB = match.slots[snB];
    if (sA && sB) {
        return `🔄 Swapped ${formatPlayerMention(match, sA.userId)} (**Team ${sA.team} ${sA.role5v5 ?? sA.position}**) ↔ ${formatPlayerMention(match, sB.userId)} (**Team ${sB.team} ${sB.role5v5 ?? sB.position}**).`;
    }
    return fallbackText ?? '🔄 Updated team slots.';
}
