import {
  DAILY_REWARD_BSC,
  MONTHLY_REWARD_BSC,
  WEEKLY_REWARD_BSC,
} from '../engine/shopCatalog.js';
import type { UserEconomy } from '../types/economy.js';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const WEEK_MS = 7 * DAY_MS;
export const MONTH_MS = 30 * DAY_MS;
export const VOTE_COOLDOWN_MS = 12 * 60 * 60 * 1000;
export const GIVE_COOLDOWN_MS = 10 * 60 * 1000;
export const LFM_COOLDOWN_MS = 5 * 60 * 1000;
export const DEFAULT_GIVE_LIMIT_BSC = 30_000;
export const DEFAULT_VOTE_REWARD_BSC = 2500;

export function evaluatePeriodClaim(
  econ: UserEconomy,
  kind: 'daily' | 'weekly' | 'monthly',
  now: number,
): {
  ok: boolean;
  amount: number;
  nextStreak: number;
  nextClaimedAt: number;
  nextAt?: number;
  error?: string;
} {
  if (kind === 'daily') {
    const nextAt = econ.lastDailyAt + DAY_MS;
    if (econ.lastDailyAt > 0 && now < nextAt) {
      return { ok: false, amount: 0, nextStreak: econ.dailyStreak, nextClaimedAt: econ.lastDailyAt, nextAt, error: 'Daily reward already claimed.' };
    }
    const streakBroken = econ.lastDailyAt > 0 && now - econ.lastDailyAt > DAY_MS * 2;
    const nextStreak = streakBroken ? 1 : econ.dailyStreak + 1;
    const streakBonus = Math.min(10, nextStreak - 1) * 200;
    return { ok: true, amount: DAILY_REWARD_BSC + streakBonus, nextStreak, nextClaimedAt: now };
  }

  if (kind === 'weekly') {
    const nextAt = econ.lastWeeklyAt + WEEK_MS;
    if (econ.lastWeeklyAt > 0 && now < nextAt) {
      return { ok: false, amount: 0, nextStreak: econ.dailyStreak, nextClaimedAt: econ.lastWeeklyAt, nextAt, error: 'Weekly reward already claimed.' };
    }
    return { ok: true, amount: WEEKLY_REWARD_BSC, nextStreak: econ.dailyStreak, nextClaimedAt: now };
  }

  const nextAt = econ.lastMonthlyAt + MONTH_MS;
  if (econ.lastMonthlyAt > 0 && now < nextAt) {
    return { ok: false, amount: 0, nextStreak: econ.dailyStreak, nextClaimedAt: econ.lastMonthlyAt, nextAt, error: 'Monthly reward already claimed.' };
  }
  return { ok: true, amount: MONTHLY_REWARD_BSC, nextStreak: econ.dailyStreak, nextClaimedAt: now };
}

export function isTopggWeekendUtc(now = Date.now()): boolean {
  const day = new Date(now).getUTCDay();
  return day === 5 || day === 6 || day === 0;
}

export function evaluateVoteClaim(
  lastVoteAt: number,
  currentStreak: number,
  rewardBsc: number,
  weekendBonus: boolean,
  now = Date.now(),
): { ok: boolean; amount: number; isWeekend: boolean; nextStreak: number; nextAt?: number; error?: string } {
  const nextAt = lastVoteAt + VOTE_COOLDOWN_MS;
  if (lastVoteAt > 0 && now < nextAt) {
    return { ok: false, amount: 0, isWeekend: false, nextStreak: currentStreak, nextAt, error: 'Top.gg vote already claimed for this 12h window.' };
  }
  const streakBroken = lastVoteAt > 0 && now - lastVoteAt > DAY_MS * 2;
  const nextStreak = streakBroken ? 1 : currentStreak + 1;
  const isWeekend = weekendBonus && isTopggWeekendUtc(now);
  const amount = isWeekend ? rewardBsc * 2 : rewardBsc;
  return { ok: true, amount, isWeekend, nextStreak };
}

export function evaluateGiveTransfer(params: {
  senderCash: number;
  lastGiveAt: number;
  amount: number;
  giveLimitEnabled: boolean;
  giveLimitAmount: number;
  now?: number;
}): { ok: true; cleanAmount: number } | { ok: false; error: string; nextAt?: number; limitBsc?: number } {
  const now = params.now ?? Date.now();
  const cleanAmount = Math.trunc(params.amount);
  if (!Number.isFinite(params.amount) || cleanAmount <= 0) {
    return { ok: false, error: 'Transfer amount must be at least **1** BSC.' };
  }
  const cooldownEnd = params.lastGiveAt > 0 ? params.lastGiveAt + GIVE_COOLDOWN_MS : 0;
  if (cooldownEnd > now) {
    return { ok: false, error: 'Give cooldown active (10m between transfers).', nextAt: cooldownEnd };
  }
  if (params.giveLimitEnabled && cleanAmount > params.giveLimitAmount) {
    return {
      ok: false,
      limitBsc: params.giveLimitAmount,
      error: `Server Give Limit is **ON** — you can give at most **${params.giveLimitAmount.toLocaleString()}** BSC at once.`,
    };
  }
  if (params.senderCash < cleanAmount) {
    return {
      ok: false,
      error: `Insufficient balance! You only have **${params.senderCash.toLocaleString()}** BSC.`,
    };
  }
  return { ok: true, cleanAmount };
}
