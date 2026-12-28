import { getMatchWinnerTeam, getParticipatingPlayerStats } from './matchStats.js';
import {
  DAILY_QUEST_POOL,
  QUEST_SLOTS_COUNT,
  WEEKLY_QUEST_POOL,
  pickPlayerRandomQuests,
  resolvePlayerQuestsForPeriod,
} from './questCatalog.js';
import type { DailyQuestDef, QuestCadence, QuestStatType } from '../types/economy.js';
import type { MatchState } from '../types/match.js';

export { DAILY_QUEST_POOL, WEEKLY_QUEST_POOL, QUEST_SLOTS_COUNT, pickPlayerRandomQuests, resolvePlayerQuestsForPeriod };

/** Code-level lock for per-match BFC cash payouts. Set to true when re-enabling match cash. */
export const MATCH_CASH_PAYOUTS_ENABLED = false;

export const IST_OFFSET_MS = 19_800_000;
const DAY_MS = 86_400_000;

export interface PlayerMatchPayout {
  userId: string;
  username: string;
  bscEarned: number;
  fantasyPoints: number;
  questIncrements: Partial<Record<QuestStatType, number>>;
}

export function getUtcDateKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** Return IST daily period key (`D:YYYY-MM-DD`), resetting every day at 00:00 AM IST. */
export function getIstDateKey(now = Date.now()): string {
  const ist = new Date(now + IST_OFFSET_MS);
  return `D:${ist.toISOString().slice(0, 10)}`;
}

/** Return IST weekly period key (`W:YYYY-MM-DD`), running Sun 00:00 AM IST to Sat 23:59 PM IST. */
export function getIstWeekKey(now = Date.now()): string {
  const ist = new Date(now + IST_OFFSET_MS);
  const sundayShifted = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - ist.getUTCDay());
  return `W:${new Date(sundayShifted).toISOString().slice(0, 10)}`;
}

/** Unix seconds of the next 00:00 AM IST daily reset. */
export function getNextIstDailyResetUnix(now = Date.now()): number {
  const ist = new Date(now + IST_OFFSET_MS);
  const nextShifted = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + 1);
  return Math.floor((nextShifted - IST_OFFSET_MS) / 1000);
}

/** Unix seconds of the next Sunday 00:00 AM IST weekly reset. */
export function getNextIstWeeklyResetUnix(now = Date.now()): number {
  const ist = new Date(now + IST_OFFSET_MS);
  const nextSunShifted = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - ist.getUTCDay() + 7);
  return Math.floor((nextSunShifted - IST_OFFSET_MS) / 1000);
}

export function getDefaultDailyQuests(guildId: string, questDate: string, userId = '__default__'): DailyQuestDef[] {
  const cadence: QuestCadence = questDate.startsWith('W:') ? 'weekly' : 'daily';
  return pickPlayerRandomQuests(guildId, userId, questDate, cadence, QUEST_SLOTS_COUNT);
}

/** Suppress unused DAY_MS lint while keeping IST constants clear. */
export const IST_DAY_MS = DAY_MS;

export function computeMatchRewards(match: MatchState, mvpUserId: string | null): PlayerMatchPayout[] {
  const winner = getMatchWinnerTeam(match);
  const payouts: PlayerMatchPayout[] = [];

  for (const s of getParticipatingPlayerStats(match)) {
    const isWin = winner !== null && s.team === winner;
    const isDraw = winner === null;
    const conceded = match.teams[s.team === 1 ? 2 : 1].score;
    const baseBsc = isWin ? 2500 : isDraw ? 1500 : 1000;
    const bonus = s.goals * 300 + s.assists * 200 + s.saves * 200 + (s.userId === mvpUserId ? 1000 : 0);

    const fantasyPoints = Number(
      (
        6.0 +
        s.goals * 5 +
        s.assists * 3 +
        s.saves * 2 +
        s.possessionWon * 0.5 +
        (s.userId === mvpUserId ? 4 : 0) +
        (conceded === 0 ? 3 : 0) -
        s.foulsCommitted
      ).toFixed(1),
    );

    payouts.push({
      userId: s.userId,
      username: s.username,
      bscEarned: baseBsc + bonus,
      fantasyPoints,
      questIncrements: {
        goals: s.goals,
        assists: s.assists,
        saves: s.saves,
        dribbles: s.successfulDribbles,
        passes: s.passesCompleted,
        shots: s.shotsTaken,
        possession_won: s.possessionWon,
        matches: 1,
        wins: isWin ? 1 : 0,
        clean_sheets: conceded === 0 ? 1 : 0,
      },
    });
  }

  return payouts;
}
