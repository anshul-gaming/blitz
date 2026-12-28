import { oppositeTeam } from './constants.js';
import { BADGE_DEFS } from './shopCatalog.js';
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
    emoji: '<:bf_world_tour:1587201984652509244>',
    secretRule: `Play at least 1 finished match in all ${ALL_STADIUMS.length} stadiums`,
  },
  {
    id: 'storm_chaser',
    label: 'Storm Chaser',
    emoji: '<:bf_storm_chaser:1587201991074119855>',
    secretRule: 'Win a match in which dynamic Rain occurred',
  },
  {
    id: 'hattrick_hero',
    label: 'Hat-Trick Hero',
    emoji: '<:bf_hattrick_hero:1587201997243814039>',
    secretRule: 'Score 3 or more goals in a single match',
  },
  {
    id: 'brick_wall',
    label: 'Brick Wall',
    emoji: '<:bf_brick_wall:1587202003879067668>',
    secretRule: 'Win as GK with a clean sheet (0 conceded) and 2+ saves',
  },
  {
    id: 'ghost_playmaker',
    label: 'Phantom Conductor',
    emoji: '<:bf_ghost_playmaker:1587202010665590823>',
    secretRule: 'Record 3+ assists and 5+ completed passes in one match',
  },
  {
    id: 'comeback_king',
    label: 'Miracle Comeback',
    emoji: '<:bf_comeback_king:1587202016642601190>',
    secretRule: 'Win a match after trailing on score at Half-Time',
  },
];

export function findHiddenBadgeDef(badgeId: string): HiddenBadgeDef | undefined {
  const low = badgeId.trim().toLowerCase();
  return HIDDEN_BADGE_DEFS.find((b) => b.id === low);
}

/** Resolve badge display metadata from either public badges or secret badges. */
export function findAnyBadgeDef(badgeId: string): { id: string; label: string; emoji: string } | undefined {
  const low = badgeId.trim().toLowerCase();
  return BADGE_DEFS.find((b) => b.id === low) ?? findHiddenBadgeDef(low);
}

/** Return unlocked badge IDs ordered canonically: public badges first, then unlocked secret badges. */
export function getOrderedUnlockedBadgeIds(unlockedSet: Set<string>): string[] {
  const pubIds = BADGE_DEFS.filter((b) => unlockedSet.has(b.id)).map((b) => b.id);
  const secretIds = HIDDEN_BADGE_DEFS.filter((b) => unlockedSet.has(b.id)).map((b) => b.id);
  return [...pubIds, ...secretIds];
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
    if (won && match.teams[oppTeam].score === 0 && stats.saves >= 2) unlocked.push('brick_wall');
    if (stats.assists >= 3 && stats.passesCompleted >= 5) unlocked.push('ghost_playmaker');
  }

  if (won && match.halftimeScore) {
    const myHt = match.halftimeScore[playerTeam - 1]!;
    const oppHt = match.halftimeScore[oppTeam - 1]!;
    if (myHt < oppHt) unlocked.push('comeback_king');
  }

  return unlocked;
}
