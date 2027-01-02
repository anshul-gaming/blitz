import type { DatabaseSync } from 'node:sqlite';
import { DEFAULT_GIVE_LIMIT_BSC, evaluateGiveTransfer, GIVE_COOLDOWN_MS } from './economyLogic.js';
import type { BlacklistEntry, DueReminderRow, GuildFeatureSettings, ReminderKind, TransferCashResult } from '../types/economy.js';
import { GLOBAL_SCOPE_ID, toGlobalScope } from './types.js';

export function isEconomyAdminSqlite(db: DatabaseSync, guildId: string, userId: string): boolean {
  return Boolean(db.prepare('SELECT 1 FROM economy_admins WHERE guild_id = ? AND user_id = ?').get(toGlobalScope(guildId), userId));
}

export function addEconomyAdminSqlite(db: DatabaseSync, guildId: string, userId: string, addedBy: string): void {
  db.prepare('INSERT OR IGNORE INTO economy_admins (guild_id, user_id, added_by, added_at) VALUES (?, ?, ?, ?)').run(toGlobalScope(guildId), userId, addedBy, Date.now());
}

export function removeEconomyAdminSqlite(db: DatabaseSync, guildId: string, userId: string): boolean {
  const info = db.prepare('DELETE FROM economy_admins WHERE guild_id = ? AND user_id = ?').run(toGlobalScope(guildId), userId);
  return Number(info.changes ?? 0) > 0;
}

export function listEconomyAdminsSqlite(db: DatabaseSync, guildId: string): string[] {
  return (db.prepare('SELECT user_id FROM economy_admins WHERE guild_id = ?').all(toGlobalScope(guildId)) as Array<{ user_id: string }>).map((r) => r.user_id);
}

export function isBlacklistedSqlite(db: DatabaseSync, guildId: string, userId: string): boolean {
  return Boolean(db.prepare('SELECT 1 FROM blacklisted_users WHERE guild_id = ? AND user_id = ?').get(toGlobalScope(guildId), userId));
}

export function addBlacklistSqlite(db: DatabaseSync, guildId: string, userId: string, reason: string | null, addedBy: string): void {
  db.prepare(
    `INSERT INTO blacklisted_users (guild_id, user_id, reason, added_by, added_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(guild_id, user_id) DO UPDATE SET reason = excluded.reason, added_by = excluded.added_by, added_at = excluded.added_at`,
  ).run(toGlobalScope(guildId), userId, reason, addedBy, Date.now());
}

export function removeBlacklistSqlite(db: DatabaseSync, guildId: string, userId: string): boolean {
  const info = db.prepare('DELETE FROM blacklisted_users WHERE guild_id = ? AND user_id = ?').run(toGlobalScope(guildId), userId);
  return Number(info.changes ?? 0) > 0;
}

export function listBlacklistSqlite(db: DatabaseSync, guildId: string): BlacklistEntry[] {
  const rows = db.prepare('SELECT * FROM blacklisted_users WHERE guild_id = ? ORDER BY added_at DESC').all(toGlobalScope(guildId)) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    guildId: String(r.guild_id), userId: String(r.user_id),
    reason: (r.reason as string | null) ?? null, addedBy: String(r.added_by), addedAt: Number(r.added_at),
  }));
}

export function getGuildSettingsSqlite(db: DatabaseSync, guildId: string): GuildFeatureSettings {
  const g = db.prepare('SELECT * FROM guild_feature_settings WHERE guild_id = ?').get(GLOBAL_SCOPE_ID) as Record<string, unknown> | undefined;
  const l = guildId === GLOBAL_SCOPE_ID
    ? g
    : (db.prepare('SELECT * FROM guild_feature_settings WHERE guild_id = ?').get(guildId) as Record<string, unknown> | undefined);
  return {
    guildId,
    fiveVFiveEnabled: Boolean(g?.five_v_five_enabled),
    earnLimitEnabled: Boolean(g?.earn_limit_enabled),
    dailyEarnCapBsc: Number(g?.daily_earn_cap_bfc ?? 25000),
    giveLimitEnabled: g?.give_limit_enabled === undefined ? true : Boolean(g.give_limit_enabled),
    giveLimitAmount: Number(g?.give_limit_amount ?? DEFAULT_GIVE_LIMIT_BSC),
    lfmRoleId: l?.lfm_role_id ? String(l.lfm_role_id) : null,
    lastLfmAt: Number(l?.last_lfm_at ?? 0),
    hallOfFameChannelId: l?.hall_of_fame_channel_id ? String(l.hall_of_fame_channel_id) : null,
  };
}

export function updateGuildSettingsSqlite(
  db: DatabaseSync,
  guildId: string,
  patch: Partial<Omit<GuildFeatureSettings, 'guildId'>>,
): GuildFeatureSettings {
  const next: GuildFeatureSettings = { ...getGuildSettingsSqlite(db, guildId), ...patch, guildId };
  const hasGlobal = patch.fiveVFiveEnabled !== undefined || patch.earnLimitEnabled !== undefined || patch.dailyEarnCapBsc !== undefined || patch.giveLimitEnabled !== undefined || patch.giveLimitAmount !== undefined;
  const hasLocal = patch.lfmRoleId !== undefined || patch.lastLfmAt !== undefined || patch.hallOfFameChannelId !== undefined;
  if (hasGlobal || guildId === GLOBAL_SCOPE_ID) {
    db.prepare(
      `INSERT INTO guild_feature_settings (guild_id, five_v_five_enabled, earn_limit_enabled, daily_earn_cap_bfc, give_limit_enabled, give_limit_amount) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(guild_id) DO UPDATE SET five_v_five_enabled = excluded.five_v_five_enabled, earn_limit_enabled = excluded.earn_limit_enabled,
         daily_earn_cap_bfc = excluded.daily_earn_cap_bfc, give_limit_enabled = excluded.give_limit_enabled, give_limit_amount = excluded.give_limit_amount`,
    ).run(GLOBAL_SCOPE_ID, next.fiveVFiveEnabled ? 1 : 0, next.earnLimitEnabled ? 1 : 0, next.dailyEarnCapBsc, next.giveLimitEnabled === false ? 0 : 1, next.giveLimitAmount ?? DEFAULT_GIVE_LIMIT_BSC);
  }
  if (hasLocal && guildId !== GLOBAL_SCOPE_ID) {
    db.prepare(
      `INSERT INTO guild_feature_settings (guild_id, lfm_role_id, last_lfm_at, hall_of_fame_channel_id) VALUES (?, ?, ?, ?)
       ON CONFLICT(guild_id) DO UPDATE SET lfm_role_id = excluded.lfm_role_id, last_lfm_at = excluded.last_lfm_at, hall_of_fame_channel_id = excluded.hall_of_fame_channel_id`,
    ).run(guildId, next.lfmRoleId ?? null, next.lastLfmAt ?? 0, next.hallOfFameChannelId ?? null);
  }
  return next;
}

export function applyCappedDailyMatchBscSqlite(
  db: DatabaseSync,
  guildId: string,
  userId: string,
  dateKey: string,
  amount: number,
  dailyCap: number,
): number {
  const g = toGlobalScope(guildId);
  db.exec('BEGIN');
  try {
    db.prepare('INSERT OR IGNORE INTO user_daily_earn (guild_id, user_id, earn_date, earned_bfc) VALUES (?, ?, ?, 0)').run(g, userId, dateKey);
    const row = db.prepare('SELECT earned_bfc FROM user_daily_earn WHERE guild_id = ? AND user_id = ? AND earn_date = ?').get(g, userId, dateKey) as { earned_bfc: number };
    const allowed = Math.max(0, Math.min(amount, dailyCap - Number(row.earned_bfc ?? 0)));
    if (allowed > 0) {
      db.prepare('UPDATE user_daily_earn SET earned_bfc = earned_bfc + ? WHERE guild_id = ? AND user_id = ? AND earn_date = ?').run(allowed, g, userId, dateKey);
    }
    db.exec('COMMIT');
    return allowed;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function resetGuildDataSqlite(db: DatabaseSync, guildId: string, scope: 'economy' | 'stats' | 'all'): void {
  const g = toGlobalScope(guildId);
  db.exec('BEGIN');
  try {
    if (scope === 'economy' || scope === 'all') {
      for (const tbl of ['user_economy', 'user_inventory', 'user_quest_progress', 'user_daily_earn', 'topgg_votes', 'fantasy_teams', 'prediction_entries', 'predictions', 'cooldown_reminders', 'rank_reward_claims']) {
        db.prepare(`DELETE FROM ${tbl} WHERE guild_id = ?`).run(g);
      }
    }
    if (scope === 'stats' || scope === 'all') {
      db.prepare('DELETE FROM player_career_stats WHERE guild_id = ?').run(g);
      db.prepare('DELETE FROM match_history').run();
      db.prepare('DELETE FROM user_stadiums WHERE guild_id = ?').run(g);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function getReminderEnabledSqlite(db: DatabaseSync, guildId: string, userId: string): boolean {
  const row = db.prepare('SELECT enabled FROM user_reminder_prefs WHERE guild_id = ? AND user_id = ?').get(toGlobalScope(guildId), userId) as { enabled: number } | undefined;
  return Boolean(row?.enabled);
}

export function setReminderEnabledSqlite(db: DatabaseSync, guildId: string, userId: string, enabled: boolean): boolean {
  db.prepare(
    'INSERT INTO user_reminder_prefs (guild_id, user_id, enabled) VALUES (?, ?, ?) ON CONFLICT(guild_id, user_id) DO UPDATE SET enabled = excluded.enabled',
  ).run(toGlobalScope(guildId), userId, enabled ? 1 : 0);
  return enabled;
}

export function scheduleReminderSqlite(db: DatabaseSync, guildId: string, userId: string, kind: ReminderKind, notifyAt: number): void {
  const g = toGlobalScope(guildId);
  if (!getReminderEnabledSqlite(db, g, userId)) return;
  db.prepare(
    `INSERT INTO cooldown_reminders (guild_id, user_id, kind, notify_at, sent) VALUES (?, ?, ?, ?, 0)
     ON CONFLICT(guild_id, user_id, kind) DO UPDATE SET notify_at = excluded.notify_at, sent = 0`,
  ).run(g, userId, kind, notifyAt);
}

export function claimDueRemindersSqlite(db: DatabaseSync, now = Date.now(), limit = 25): DueReminderRow[] {
  db.exec('BEGIN');
  try {
    const rows = db.prepare('SELECT guild_id, user_id, kind FROM cooldown_reminders WHERE sent = 0 AND notify_at <= ? ORDER BY notify_at ASC LIMIT ?').all(now, limit) as Array<{ guild_id: string; user_id: string; kind: string }>;
    const upd = db.prepare('UPDATE cooldown_reminders SET sent = 1 WHERE guild_id = ? AND user_id = ? AND kind = ?');
    for (const r of rows) upd.run(r.guild_id, r.user_id, r.kind);
    db.exec('COMMIT');
    return rows.map((r) => ({ guildId: r.guild_id, userId: r.user_id, kind: r.kind as ReminderKind }));
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function recordVisitedStadiumSqlite(db: DatabaseSync, guildId: string, userId: string, stadiumName: string): string[] {
  const g = toGlobalScope(guildId);
  db.prepare(
    `INSERT INTO user_stadiums (guild_id, user_id, stadium_name, matches_played, last_played_at) VALUES (?, ?, ?, 1, ?)
     ON CONFLICT(guild_id, user_id, stadium_name) DO UPDATE SET matches_played = user_stadiums.matches_played + 1, last_played_at = excluded.last_played_at`,
  ).run(g, userId, stadiumName, Date.now());
  return getVisitedStadiumsSqlite(db, g, userId);
}

export function getVisitedStadiumsSqlite(db: DatabaseSync, guildId: string, userId: string): string[] {
  const rows = db.prepare('SELECT stadium_name FROM user_stadiums WHERE guild_id = ? AND user_id = ? ORDER BY stadium_name ASC').all(toGlobalScope(guildId), userId) as Array<{ stadium_name: string }>;
  return rows.map((r) => r.stadium_name);
}

export function getClaimedRankRewardsSqlite(db: DatabaseSync, guildId: string, userId: string): Array<{ track: string; tierId: string }> {
  const rows = db.prepare('SELECT track, tier_id FROM rank_reward_claims WHERE guild_id = ? AND user_id = ?').all(toGlobalScope(guildId), userId) as Array<{ track: string; tier_id: string }>;
  return rows.map((r) => ({ track: r.track, tierId: r.tier_id }));
}

export function claimRankRewardsSqlite(
  db: DatabaseSync,
  guildId: string,
  userId: string,
  grants: Array<{ track: string; tierId: string; rewardBsc: number }>,
  now = Date.now(),
): { claimed: Array<{ track: string; tierId: string; rewardBsc: number }>; totalBsc: number; cash: number } {
  const scope = toGlobalScope(guildId);
  db.exec('BEGIN');
  try {
    db.prepare('INSERT OR IGNORE INTO user_economy (guild_id, user_id) VALUES (?, ?)').run(scope, userId);
    const ins = db.prepare('INSERT OR IGNORE INTO rank_reward_claims (guild_id, user_id, track, tier_id, claimed_at) VALUES (?, ?, ?, ?, ?)');
    const claimed: Array<{ track: string; tierId: string; rewardBsc: number }> = [];
    let totalBsc = 0;
    for (const g of grants) {
      if (g.rewardBsc <= 0) continue;
      const info = ins.run(scope, userId, g.track, g.tierId, now);
      if (Number(info.changes ?? 0) > 0) {
        claimed.push(g);
        totalBsc += g.rewardBsc;
      }
    }
    if (totalBsc > 0) {
      db.prepare('UPDATE user_economy SET cash = cash + ? WHERE guild_id = ? AND user_id = ?').run(totalBsc, scope, userId);
    }
    const bal = db.prepare('SELECT cash FROM user_economy WHERE guild_id = ? AND user_id = ?').get(scope, userId) as { cash: number } | undefined;
    db.exec('COMMIT');
    return { claimed, totalBsc, cash: Number(bal?.cash ?? 5000) };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function transferCashSqlite(
  db: DatabaseSync, guildId: string, fromId: string, toId: string, amount: number, now = Date.now(), ignoreLimit = false,
): TransferCashResult {
  if (fromId === toId) return { ok: false, error: 'You cannot give BFC to yourself.' };
  const scope = toGlobalScope(guildId);
  const gs = getGuildSettingsSqlite(db, scope);
  db.exec('BEGIN');
  try {
    const ins = db.prepare('INSERT OR IGNORE INTO user_economy (guild_id, user_id, stamina_updated_at) VALUES (?, ?, ?)');
    ins.run(scope, fromId, now);
    ins.run(scope, toId, now);
    const sRow = db.prepare('SELECT cash, last_give_at FROM user_economy WHERE guild_id = ? AND user_id = ?').get(scope, fromId) as { cash: number; last_give_at?: number };
    const rRow = db.prepare('SELECT cash FROM user_economy WHERE guild_id = ? AND user_id = ?').get(scope, toId) as { cash: number };
    const senderCash = Number(sRow.cash ?? 5000);
    const recipCash = Number(rRow.cash ?? 5000);
    const ev = evaluateGiveTransfer({
      senderCash, lastGiveAt: Number(sRow.last_give_at ?? 0), amount,
      giveLimitEnabled: !ignoreLimit && gs.giveLimitEnabled !== false, giveLimitAmount: gs.giveLimitAmount ?? DEFAULT_GIVE_LIMIT_BSC, now,
    });
    if (!ev.ok) { db.exec('COMMIT'); return ev; }
    db.prepare('UPDATE user_economy SET cash = cash - ?, last_give_at = ? WHERE guild_id = ? AND user_id = ?').run(ev.cleanAmount, now, scope, fromId);
    db.prepare('UPDATE user_economy SET cash = cash + ? WHERE guild_id = ? AND user_id = ?').run(ev.cleanAmount, scope, toId);
    db.exec('COMMIT');
    return { ok: true, senderCash: senderCash - ev.cleanAmount, recipientCash: recipCash + ev.cleanAmount, nextAt: now + GIVE_COOLDOWN_MS };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
