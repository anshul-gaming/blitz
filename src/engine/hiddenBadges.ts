import { oppositeTeam } from './constants.js';
import { ALL_STADIUMS } from './venueHelper.js';
import type { MatchState, TeamId } from '../types/match.js';

export interface HiddenBadgeDef {
  id: string;
  label: string;
  emoji: string;
  secretRule: string;
}

export const HIDDEN_BADGE_DEFS: readonly HiddenBadgeDef[] = [
  {
    id: 'world_tour',
    label: 'World Tour',
    emoji: '🌍',
    secretRule: `Play at least 1 finished match in all ${ALL_STADIUMS.length} stadiums`,
  },
  {
    id: 'storm_chaser',
    label: 'Storm Chaser',
    emoji: '⛈️',
    secretRule: 'Win a match in which dynamic Rain occurred',
  },
  {
    id: 'hattrick_hero',
    label: 'Hat-Trick Hero',
    emoji: '🔥',
    secretRule: 'Score 3 or more goals in a single match',
  },
  {
    id: 'brick_wall',
    label: 'Brick Wall',
    emoji: '🧱',
    secretRule: 'Win with a clean sheet (0 conceded) and 2+ saves/interceptions/tackles',
  },
  {
    id: 'ghost_playmaker',
    label: 'Phantom Conductor',
    emoji: '👻',
    secretRule: 'Record 3+ assists and 5+ completed passes in one match',
  },
  {
    id: 'comeback_king',
    label: 'Miracle Comeback',
    emoji: '🦅',
    secretRule: 'Win a match after trailing on score at Half-Time',
  },
];

export function findHiddenBadgeDef(badgeId: string): HiddenBadgeDef | undefined {
  const low = badgeId.trim().toLowerCase();
  return HIDDEN_BADGE_DEFS.find((b) => b.id === low);
}

/** Determine which hidden/secret badges a player unlocked from this finished match. */
export function evaluateHiddenBadgeUnlocks(params: {
  match: MatchState;
  userId: string;
  playerTeam: TeamId;
  winnerTeam: TeamId | null;
  visitedStadiums: readonly string[];
}): string[] {
  const { match, userId, playerTeam, winnerTeam, visitedStadiums } = params;
  const stats = match.stats[userId];
  const oppTeam = oppositeTeam(playerTeam);
  const won = winnerTeam === playerTeam;
  const unlocked: string[] = [];

  const stadiumSet = new Set(visitedStadiums);
  if (match.matchVenue?.stadium) stadiumSet.add(match.matchVenue.stadium);
  if (ALL_STADIUMS.every((s) => stadiumSet.has(s))) unlocked.push('world_tour');

  const hadRain = match.matchVenue?.weather === 'Rain' || Boolean(match.weatherCycle?.rainOccurred);
  if (won && hadRain) unlocked.push('storm_chaser');

  if (stats) {
    if (stats.goals >= 3) unlocked.push('hattrick_hero');
    const defActions = stats.saves + stats.interceptions + stats.tacklesWon;
    if (won && match.teams[oppTeam].score === 0 && defActions >= 2) unlocked.push('brick_wall');
    if (stats.assists >= 3 && stats.passesCompleted >= 5) unlocked.push('ghost_playmaker');
  }

  if (won && match.halftimeScore) {
    const myHt = match.halftimeScore[playerTeam - 1]!;
    const oppHt = match.halftimeScore[oppTeam - 1]!;
    if (myHt < oppHt) unlocked.push('comeback_king');
  }

  return unlocked;
}
