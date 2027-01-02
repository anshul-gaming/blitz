import type { Pool } from 'pg';
import { DEFAULT_GIVE_LIMIT_BSC, evaluateGiveTransfer } from './economyLogic.js';
import type { BlacklistEntry, DueReminderRow, GuildFeatureSettings, ReminderKind, TransferCashResult } from '../types/economy.js';
import { withPgTransaction } from './postgresQuestHelper.js';
import { GLOBAL_SCOPE_ID, toGlobalScope } from './types.js';

const econAdminCache = new Map<string, Set<string>>();
const blacklistCache = new Map<string, Set<string>>();
const guildSettingsCache = new Map<string, GuildFeatureSettings>();
const reminderPrefCache = new Map<string, boolean>();

export async function isEconomyAdminPg(pool: Pool, guildId: string, userId: string): Promise<boolean> {
  return (await listEconomyAdminsPg(pool, guildId)).includes(userId);
}

export async function listEconomyAdminsPg(pool: Pool, guildId: string): Promise<string[]> {
  const g = toGlobalScope(guildId);
  let set = econAdminCache.get(g);
  if (!set) {
    const res = await pool.query<{ user_id: string }>('SELECT user_id FROM economy_admins WHERE guild_id = $1', [g]);
    set = new Set(res.rows.map((r) => r.user_id));
    econAdminCache.set(g, set);
  }
  return [...set];
}

export async function addEconomyAdminPg(pool: Pool, guildId: string, userId: string, addedBy: string): Promise<void> {
  const g = toGlobalScope(guildId);
  await pool.query('INSERT INTO economy_admins (guild_id, user_id, added_by, added_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [g, userId, addedBy, Date.now()]);
  await listEconomyAdminsPg(pool, g);
  econAdminCache.get(g)?.add(userId);
}

export async function removeEconomyAdminPg(pool: Pool, guildId: string, userId: string): Promise<boolean> {
  const g = toGlobalScope(guildId);
  const res = await pool.query('DELETE FROM economy_admins WHERE guild_id = $1 AND user_id = $2 RETURNING user_id', [g, userId]);
  econAdminCache.get(g)?.delete(userId);
  return res.rows.length > 0;
}

export async function isBlacklistedPg(pool: Pool, guildId: string, userId: string): Promise<boolean> {
  const g = toGlobalScope(guildId);
  let set = blacklistCache.get(g);
  if (!set) {
    const res = await pool.query<{ user_id: string }>('SELECT user_id FROM blacklisted_users WHERE guild_id = $1', [g]);
    set = new Set(res.rows.map((r) => r.user_id));
    blacklistCache.set(g, set);
  }
  return set.has(userId);
}

export async function addBlacklistPg(pool: Pool, guildId: string, userId: string, reason: string | null, addedBy: string): Promise<void> {
  const g = toGlobalScope(guildId);
  await pool.query(
    `INSERT INTO blacklisted_users (guild_id, user_id, reason, added_by, added_at) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (guild_id, user_id) DO UPDATE SET reason = EXCLUDED.reason, added_by = EXCLUDED.added_by, added_at = EXCLUDED.added_at`,
    [g, userId, reason, addedBy, Date.now()],
  );
  await isBlacklistedPg(pool, g, userId);
  blacklistCache.get(g)?.add(userId);
}

export async function removeBlacklistPg(pool: Pool, guildId: string, userId: string): Promise<boolean> {
  const g = toGlobalScope(guildId);
  const res = await pool.query('DELETE FROM blacklisted_users WHERE guild_id = $1 AND user_id = $2 RETURNING user_id', [g, userId]);
  blacklistCache.get(g)?.delete(userId);
  return res.rows.length > 0;
}

export async function listBlacklistPg(pool: Pool, guildId: string): Promise<BlacklistEntry[]> {
  const res = await pool.query('SELECT * FROM blacklisted_users WHERE guild_id = $1 ORDER BY added_at DESC', [toGlobalScope(guildId)]);
  return res.rows.map((r) => ({
    guildId: String(r.guild_id), userId: String(r.user_id),
    reason: (r.reason as string | null) ?? null, addedBy: String(r.added_by), addedAt: Number(r.added_at),
  }));
}

export function invalidateGuildSettingsCachePg(guildId: string): void {
  guildSettingsCache.delete(guildId);
}

export async function getGuildSettingsPg(pool: Pool, guildId: string): Promise<GuildFeatureSettings> {
  const cached = guildSettingsCache.get(guildId);
  if (cached) return cached;
  const res = await pool.query('SELECT * FROM guild_feature_settings WHERE guild_id IN ($1, $2)', [GLOBAL_SCOPE_ID, guildId]);
  const g = res.rows.find((r) => r.guild_id === GLOBAL_SCOPE_ID);
  const l = res.rows.find((r) => r.guild_id === guildId);
  const s: GuildFeatureSettings = {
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
  guildSettingsCache.set(guildId, s);
  return s;
}

export async function updateGuildSettingsPg(
  pool: Pool,
  guildId: string,
  patch: Partial<Omit<GuildFeatureSettings, 'guildId'>>,
): Promise<GuildFeatureSettings> {
  const next: GuildFeatureSettings = { ...(await getGuildSettingsPg(pool, guildId)), ...patch, guildId };
  const hasGlobal = patch.fiveVFiveEnabled !== undefined || patch.earnLimitEnabled !== undefined || patch.dailyEarnCapBsc !== undefined || patch.giveLimitEnabled !== undefined || patch.giveLimitAmount !== undefined;
  const hasLocal = patch.lfmRoleId !== undefined || patch.lastLfmAt !== undefined || patch.hallOfFameChannelId !== undefined;
  if (hasGlobal || guildId === GLOBAL_SCOPE_ID) {
    await pool.query(
      `INSERT INTO guild_feature_settings (guild_id, five_v_five_enabled, earn_limit_enabled, daily_earn_cap_bfc, give_limit_enabled, give_limit_amount)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (guild_id) DO UPDATE SET five_v_five_enabled = EXCLUDED.five_v_five_enabled, earn_limit_enabled = EXCLUDED.earn_limit_enabled,
         daily_earn_cap_bfc = EXCLUDED.daily_earn_cap_bfc, give_limit_enabled = EXCLUDED.give_limit_enabled, give_limit_amount = EXCLUDED.give_limit_amount`,
      [GLOBAL_SCOPE_ID, next.fiveVFiveEnabled ? 1 : 0, next.earnLimitEnabled ? 1 : 0, next.dailyEarnCapBsc, next.giveLimitEnabled === false ? 0 : 1, next.giveLimitAmount ?? DEFAULT_GIVE_LIMIT_BSC],
    );
    guildSettingsCache.clear();
  }
  if (hasLocal && guildId !== GLOBAL_SCOPE_ID) {
    await pool.query(
      `INSERT INTO guild_feature_settings (guild_id, lfm_role_id, last_lfm_at, hall_of_fame_channel_id) VALUES ($1, $2, $3, $4)
       ON CONFLICT (guild_id) DO UPDATE SET lfm_role_id = EXCLUDED.lfm_role_id, last_lfm_at = EXCLUDED.last_lfm_at, hall_of_fame_channel_id = EXCLUDED.hall_of_fame_channel_id`,
      [guildId, next.lfmRoleId ?? null, next.lastLfmAt ?? 0, next.hallOfFameChannelId ?? null],
    );
  }
  guildSettingsCache.set(guildId, next);
  return next;
}

export async function applyCappedDailyMatchBscPg(
  pool: Pool,
  guildId: string,
  userId: string,
  dateKey: string,
  amount: number,
  dailyCap: number,
): Promise<number> {
  const g = toGlobalScope(guildId);
  return withPgTransaction(pool, async (client) => {
    await client.query('INSERT INTO user_daily_earn (guild_id, user_id, earn_date, earned_bfc) VALUES ($1, $2, $3, 0) ON CONFLICT DO NOTHING', [g, userId, dateKey]);
    const sel = await client.query('SELECT earned_bfc FROM user_daily_earn WHERE guild_id = $1 AND user_id = $2 AND earn_date = $3 FOR UPDATE', [g, userId, dateKey]);
    const earned = Number(sel.rows[0]?.earned_bfc ?? 0);
    const allowed = Math.max(0, Math.min(amount, dailyCap - earned));
    if (allowed > 0) {
      await client.query('UPDATE user_daily_earn SET earned_bfc = earned_bfc + $1 WHERE guild_id = $2 AND user_id = $3 AND earn_date = $4', [allowed, g, userId, dateKey]);
    }
    return allowed;
  });
}

export async function resetGuildDataPg(pool: Pool, guildId: string, scope: 'economy' | 'stats' | 'all'): Promise<void> {
  const g = toGlobalScope(guildId);
  await withPgTransaction(pool, async (client) => {
    if (scope === 'economy' || scope === 'all') {
      for (const tbl of ['user_economy', 'user_inventory', 'user_quest_progress', 'user_daily_earn', 'topgg_votes', 'fantasy_teams', 'prediction_entries', 'predictions', 'cooldown_reminders', 'rank_reward_claims']) {
        await client.query(`DELETE FROM ${tbl} WHERE guild_id = $1`, [g]);
      }
    }
    if (scope === 'stats' || scope === 'all') {
      await client.query('DELETE FROM player_career_stats WHERE guild_id = $1', [g]);
      await client.query('DELETE FROM match_history');
      await client.query('DELETE FROM user_stadiums WHERE guild_id = $1', [g]);
    }
  });
}

export async function getReminderEnabledPg(pool: Pool, guildId: string, userId: string): Promise<boolean> {
  const g = toGlobalScope(guildId);
  const key = `${g}:${userId}`;
  const cached = reminderPrefCache.get(key);
  if (cached !== undefined) return cached;
  const res = await pool.query('SELECT enabled FROM user_reminder_prefs WHERE guild_id = $1 AND user_id = $2', [g, userId]);
  const val = Boolean(res.rows[0]?.enabled);
  if (reminderPrefCache.size > 2000) reminderPrefCache.clear();
  reminderPrefCache.set(key, val);
  return val;
}

export async function setReminderEnabledPg(pool: Pool, guildId: string, userId: string, enabled: boolean): Promise<boolean> {
  const g = toGlobalScope(guildId);
  await pool.query(
    'INSERT INTO user_reminder_prefs (guild_id, user_id, enabled) VALUES ($1, $2, $3) ON CONFLICT (guild_id, user_id) DO UPDATE SET enabled = EXCLUDED.enabled',
    [g, userId, enabled ? 1 : 0],
  );
  reminderPrefCache.set(`${g}:${userId}`, enabled);
  return enabled;
}

export async function scheduleReminderPg(pool: Pool, guildId: string, userId: string, kind: ReminderKind, notifyAt: number): Promise<void> {
  const g = toGlobalScope(guildId);
  if (!(await getReminderEnabledPg(pool, g, userId))) return;
  await pool.query(
    `INSERT INTO cooldown_reminders (guild_id, user_id, kind, notify_at, sent) VALUES ($1, $2, $3, $4, 0)
     ON CONFLICT (guild_id, user_id, kind) DO UPDATE SET notify_at = EXCLUDED.notify_at, sent = 0`,
    [g, userId, kind, notifyAt],
  );
}

export async function claimDueRemindersPg(pool: Pool, now = Date.now(), limit = 25): Promise<DueReminderRow[]> {
  const res = await pool.query<{ guild_id: string; user_id: string; kind: string }>(
    `UPDATE cooldown_reminders SET sent = 1
     WHERE ctid IN (SELECT ctid FROM cooldown_reminders WHERE sent = 0 AND notify_at <= $1 ORDER BY notify_at ASC LIMIT $2 FOR UPDATE SKIP LOCKED)
     RETURNING guild_id, user_id, kind`,
    [now, limit],
  );
  return res.rows.map((r) => ({ guildId: r.guild_id, userId: r.user_id, kind: r.kind as ReminderKind }));
}

export async function recordVisitedStadiumPg(pool: Pool, guildId: string, userId: string, stadiumName: string): Promise<string[]> {
  const g = toGlobalScope(guildId);
  await pool.query(
    `INSERT INTO user_stadiums (guild_id, user_id, stadium_name, matches_played, last_played_at) VALUES ($1, $2, $3, 1, $4)
     ON CONFLICT (guild_id, user_id, stadium_name) DO UPDATE SET matches_played = user_stadiums.matches_played + 1, last_played_at = EXCLUDED.last_played_at`,
    [g, userId, stadiumName, Date.now()],
  );
  return getVisitedStadiumsPg(pool, g, userId);
}

export async function getVisitedStadiumsPg(pool: Pool, guildId: string, userId: string): Promise<string[]> {
  const res = await pool.query<{ stadium_name: string }>(
    'SELECT stadium_name FROM user_stadiums WHERE guild_id = $1 AND user_id = $2 ORDER BY stadium_name ASC',
    [toGlobalScope(guildId), userId],
  );
  return res.rows.map((r) => r.stadium_name);
}

export async function getClaimedRankRewardsPg(pool: Pool, guildId: string, userId: string): Promise<Array<{ track: string; tierId: string }>> {
  const res = await pool.query<{ track: string; tier_id: string }>(
    'SELECT track, tier_id FROM rank_reward_claims WHERE guild_id = $1 AND user_id = $2',
    [toGlobalScope(guildId), userId],
  );
  return res.rows.map((r) => ({ track: r.track, tierId: r.tier_id }));
}

export async function claimRankRewardsPg(
  pool: Pool,
  guildId: string,
  userId: string,
  grants: Array<{ track: string; tierId: string; rewardBsc: number }>,
  now = Date.now(),
): Promise<{ claimed: Array<{ track: string; tierId: string; rewardBsc: number }>; totalBsc: number; cash: number }> {
  const scope = toGlobalScope(guildId);
  return withPgTransaction(pool, async (client) => {
    await client.query('INSERT INTO user_economy (guild_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [scope, userId]);
    const claimed: Array<{ track: string; tierId: string; rewardBsc: number }> = [];
    let totalBsc = 0;
    for (const g of grants) {
      if (g.rewardBsc <= 0) continue;
      const ins = await client.query(
        'INSERT INTO rank_reward_claims (guild_id, user_id, track, tier_id, claimed_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING tier_id',
        [scope, userId, g.track, g.tierId, now],
      );
      if (ins.rows.length > 0) {
        claimed.push(g);
        totalBsc += g.rewardBsc;
      }
    }
    if (totalBsc > 0) {
      await client.query('UPDATE user_economy SET cash = cash + $1::bigint WHERE guild_id = $2 AND user_id = $3', [totalBsc, scope, userId]);
    }
    const bal = await client.query<{ cash: string }>('SELECT cash FROM user_economy WHERE guild_id = $1 AND user_id = $2', [scope, userId]);
    return { claimed, totalBsc, cash: Number(bal.rows[0]?.cash ?? 5000) };
  });
}

export async function transferCashPg(
  pool: Pool, guildId: string, fromId: string, toId: string, amount: number, now = Date.now(), ignoreLimit = false,
): Promise<TransferCashResult> {
  if (fromId === toId) return { ok: false, error: 'You cannot give BFC to yourself.' };
  const scope = toGlobalScope(guildId);
  const gs = await getGuildSettingsPg(pool, scope);
  return withPgTransaction(pool, async (client) => {
    for (const uid of [fromId, toId].sort()) {
      await client.query('INSERT INTO user_economy (guild_id, user_id, stamina_updated_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [scope, uid, now]);
    }
    const sel = await client.query<{ user_id: string; cash: string; last_give_at: string }>(
      'SELECT user_id, cash, last_give_at FROM user_economy WHERE guild_id = $1 AND user_id = ANY($2::text[]) ORDER BY user_id ASC FOR UPDATE',
      [scope, [fromId, toId]],
    );
    const sRow = sel.rows.find((r) => r.user_id === fromId);
    const rRow = sel.rows.find((r) => r.user_id === toId);
    const senderCash = Number(sRow?.cash ?? 5000);
    const recipCash = Number(rRow?.cash ?? 5000);
    const ev = evaluateGiveTransfer({
      senderCash, lastGiveAt: Number(sRow?.last_give_at ?? 0), amount,
      giveLimitEnabled: !ignoreLimit && gs.giveLimitEnabled !== false, giveLimitAmount: gs.giveLimitAmount ?? DEFAULT_GIVE_LIMIT_BSC, now,
    });
    if (!ev.ok) return ev;
    await client.query('UPDATE user_economy SET cash = cash - $1::bigint, last_give_at = $2::bigint WHERE guild_id = $3 AND user_id = $4', [ev.cleanAmount, now, scope, fromId]);
    await client.query('UPDATE user_economy SET cash = cash + $1::bigint WHERE guild_id = $2 AND user_id = $3', [ev.cleanAmount, scope, toId]);
    return { ok: true, senderCash: senderCash - ev.cleanAmount, recipientCash: recipCash + ev.cleanAmount, nextAt: now + 600_000 };
  });
}
