import type { EngineResult, MatchState, MatchType } from '../types/match.js';

export function resolveMatchType(match: Pick<MatchState, 'mode' | 'matchType'>): MatchType {
  if (match.matchType === 'Tournament' || match.mode === 'Tournament') return 'Tournament';
  return 'Casual';
}

export function isTournamentMatch(match: Pick<MatchState, 'mode' | 'matchType'>): boolean {
  return resolveMatchType(match) === 'Tournament';
}

/** True only for official tournament matches (excludes Casual Friendly matches with hidden rules). */
export function isOfficialTournamentMatch(
  match: Pick<MatchState, 'mode' | 'matchType' | 'tournamentKind'>,
): boolean {
  if (!isTournamentMatch(match)) return false;
  return match.tournamentKind !== 'casual' && match.tournamentKind !== 'pending';
}

/** True if any practice bot occupies a slot or recorded stats in this match. */
export function hasPracticeBotInMatch(
  match: Pick<MatchState, 'slots' | 'stats' | 'subbedOutUserIds'>,
): boolean {
  return (
    Object.values(match.slots).some((sl) => Boolean(sl?.userId.startsWith('bot_'))) ||
    Object.keys(match.stats).some((uid) => uid.startsWith('bot_')) ||
    (match.subbedOutUserIds ?? []).some((uid) => uid.startsWith('bot_'))
  );
}

/**
 * True when practice bots are in the lobby AND the match is Casual (not an Official Tournament).
 * Casual bot matches must NOT credit career stats, rank points, quests, or payouts.
 */
export function isCasualBotLobbyMatch(
  match: Pick<MatchState, 'mode' | 'matchType' | 'tournamentKind' | 'slots' | 'stats' | 'subbedOutUserIds'>,
): boolean {
  return hasPracticeBotInMatch(match) && !isOfficialTournamentMatch(match);
}

/** Format human-readable mode/tournament badge text for cards, footers, and lobbies. */
export function formatMatchTypeBadge(
  match: Pick<MatchState, 'mode' | 'matchType' | 'teamSize' | 'tournamentKind' | 'tournamentName' | 'twoLeg' | 'solo1v1'>,
): string {
  const size = match.solo1v1 ? ' 1v1' : match.teamSize === '5v5' ? ' 5v5' : '';
  const legTag = match.twoLeg ? ' • Leg 2' : '';
  if (!isTournamentMatch(match)) return `${match.mode}${size} • Casual${legTag}`;
  if (match.tournamentKind === 'casual') return `${match.mode}${size} • Casual (Hidden)${legTag}`;
  if (match.tournamentName) return `${match.tournamentName} (${match.mode}${size})${legTag}`;
  if (match.mode === 'Tournament') return `Tournament${size}${legTag}`;
  return `${match.mode}${size} • Tournament${legTag}`;
}

/** Select Casual Match or an Official Tournament Name for a `/create ... type:Tournament` lobby. */
export function selectTournamentSetup(
  match: MatchState,
  actorId: string,
  selection: { kind: 'casual' } | { kind: 'official'; tournamentName: string },
  isOwner = false,
): EngineResult {
  if (actorId !== match.hostId && !isOwner) {
    return { ok: false, error: 'Only the match host can choose Casual Match or Tournament.', events: [] };
  }
  if (match.status !== 'LOBBY' && match.status !== 'READY') {
    return { ok: false, error: 'Tournament selection is locked after kickoff.', events: [] };
  }
  if (!isTournamentMatch(match)) {
    return { ok: false, error: 'Tournament setup only applies when type is Tournament.', events: [] };
  }
  if (selection.kind === 'casual') {
    match.tournamentKind = 'casual';
    match.tournamentName = null;
    return { ok: true, events: ['🏟️ Selected **Casual Match** (shots & GK guesses hidden, `/tprofile` stats off).'] };
  }
  match.tournamentKind = 'official';
  match.tournamentName = selection.tournamentName;
  return { ok: true, events: [`🏆 Selected Tournament: **${selection.tournamentName}** (shots hidden + \`/tprofile\` stats active!).`] };
}

export function formatCasualShotSummary(chosenShot: string, triedOptions: readonly string[]): string {
  const guessesBlock =
    triedOptions.length > 0
      ? `\n${triedOptions.map((opt, idx) => `${idx + 1}. ${opt}`).join('\n')}`
      : ' None';
  return `🎯 **Shot:** **${chosenShot}**\n• 🧤 **GK Guessed:**${guessesBlock}`;
}
