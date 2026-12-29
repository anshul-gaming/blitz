import type { TeamSize } from '../types/fiveVfive.js';
import type { MatchState } from '../types/match.js';
import {
  FIVE_V_FIVE_ET_HALF_TURN,
  FIVE_V_FIVE_HALFTIME_TURN,
  FIVE_V_FIVE_TOTAL_ET_TURNS,
  FIVE_V_FIVE_TOTAL_TURNS,
} from './fiveVfiveTables.js';
import {
  EXTRA_TIME_HALF_TURN,
  HALFTIME_TURN,
  TOTAL_EXTRA_TIME_TURNS,
  TOTAL_TURNS,
} from './constants.js';

/** Maps turn numbers to base integer minutes (preserved for 3v3 & 5v5 core checks). */
export function turnToMinute(turn: number, teamSize: TeamSize = '3v3'): number {
  if (turn <= 0) return 0;
  const ht = teamSize === '5v5' ? FIVE_V_FIVE_HALFTIME_TURN : HALFTIME_TURN;
  const ft = teamSize === '5v5' ? FIVE_V_FIVE_TOTAL_TURNS : TOTAL_TURNS;
  const eth = teamSize === '5v5' ? FIVE_V_FIVE_ET_HALF_TURN : EXTRA_TIME_HALF_TURN;
  const etf = teamSize === '5v5' ? FIVE_V_FIVE_TOTAL_ET_TURNS : TOTAL_EXTRA_TIME_TURNS;
  if (turn <= ht) return Math.round(1 + ((turn - 1) / (ht - 1)) * 44);
  if (turn <= ft) return Math.round(46 + ((turn - ht - 1) / (ht - 1)) * 44);
  if (turn <= eth) return Math.round(91 + ((turn - ft - 1) / 3) * 14);
  const et2 = Math.min(turn, etf) - eth;
  return Math.round(106 + ((et2 - 1) / 3) * 14);
}

export function getMatchAddedTime(match: Pick<MatchState, 'addedTime'>): { firstHalf: number; secondHalf: number } {
  const ht = match.addedTime?.firstHalf ?? 3;
  const ft = match.addedTime?.secondHalf ?? 6;
  return {
    firstHalf: Math.max(1, Math.min(3, Math.trunc(ht))),
    secondHalf: Math.max(1, Math.min(6, Math.trunc(ft))),
  };
}

/**
 * Formats match minute with stoppage/added time in headlines:
 * - Normal 1st/2nd half: e.g. 24', 72'
 * - 1st Half Stoppage (max +3): e.g. 45+2'/45+3'
 * - 2nd Half Stoppage (max +6): e.g. 93'/90+6'
 * - Extra Time: e.g. 95' ET
 */
export function formatMatchMinuteHeadline(
  match: Pick<MatchState, 'turn' | 'teamSize' | 'addedTime' | 'status'>,
): string {
  if (match.turn <= 0) return "0'";
  const is5v5 = match.teamSize === '5v5';
  const ht = is5v5 ? FIVE_V_FIVE_HALFTIME_TURN : HALFTIME_TURN;
  const ft = is5v5 ? FIVE_V_FIVE_TOTAL_TURNS : TOTAL_TURNS;
  const { firstHalf, secondHalf } = getMatchAddedTime(match);
  const turn = match.turn;

  if (turn <= ht) {
    const stopStart = ht - 1;
    if (turn < stopStart) {
      const span = Math.max(1, stopStart - 2);
      const m = Math.round(1 + ((turn - 1) / span) * 44);
      return `${m}'`;
    }
    const step = turn - stopStart; // 0 or 1
    const cur = step === 0 ? Math.max(1, firstHalf - 1) : firstHalf;
    return `45+${cur}'/45+${firstHalf}'`;
  }

  if (turn <= ft) {
    const stopStart2 = ft - 2;
    if (turn < stopStart2) {
      const regStart2 = ht + 1;
      const span = Math.max(1, stopStart2 - 1 - regStart2);
      const m = Math.round(46 + ((turn - regStart2) / span) * 44);
      return `${m}'`;
    }
    const idx = turn - stopStart2; // 0, 1, 2
    const added =
      idx === 0
        ? Math.max(1, Math.floor(secondHalf / 3))
        : idx === 1
          ? Math.max(1, Math.round(secondHalf / 2))
          : secondHalf;
    return `${90 + added}'/90+${secondHalf}'`;
  }

  return `${turnToMinute(turn, match.teamSize)}' ET`;
}

/** Compact single-minute label (e.g. `45+2'`, `93'`, `36'`) for timelines & cards. */
export function formatShortClockMinute(
  match: Pick<MatchState, 'turn' | 'teamSize' | 'addedTime' | 'status'>,
): string {
  const full = formatMatchMinuteHeadline(match);
  return full.includes('/') ? `${full.split('/')[0]}` : full;
}

export function formatMatchClock(
  match: Pick<MatchState, 'status' | 'turn' | 'teams' | 'extraTime' | 'shootout' | 'teamSize' | 'addedTime' | 'halfTimeKind'>,
): string {
  const ft = match.teamSize === '5v5' ? FIVE_V_FIVE_TOTAL_TURNS : TOTAL_TURNS;
  const { firstHalf, secondHalf } = getMatchAddedTime(match);
  switch (match.status) {
    case 'LOBBY':
      return '⏱️ Lobby';
    case 'READY':
      return '⏱️ Pre Match';
    case 'HALFTIME':
      if (match.halfTimeKind === 'ET_BREAK') return "⏸️ Extra Time Break (90' FT)";
      if (match.halfTimeKind === 'ET_HALFTIME') return "⏸️ ET Half-Time (105' ET)";
      return `⏸️ Half-Time (45+${firstHalf}')`;
    case 'PENALTY_SHOOTOUT':
      return `🥅 Pens (R${match.shootout?.round ?? 1}: ${match.shootout?.scores[1] ?? 0}-${match.shootout?.scores[2] ?? 0})`;
    case 'FINISHED':
      if (match.shootout) {
        return `🏁 FT (${match.teams[1].score}-${match.teams[2].score} | ${match.shootout.scores[1]}-${match.shootout.scores[2]} Pens)`;
      }
      return match.extraTime || match.turn > ft ? "🏁 Full Time (120' AET)" : `🏁 Full Time (90+${secondHalf}')`;
    case 'YEETED':
      return '🚫 Cancelled';
    case 'IN_PROGRESS':
      return `⏱️ ${formatMatchMinuteHeadline(match)}`;
  }
}
