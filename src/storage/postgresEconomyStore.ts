import type { Pool, PoolClient } from 'pg';
import { evaluatePeriodClaim } from './economyLogic.js';
import type { CelebField, CelebrationUrls, IEconomyStore, PurchaseResult } from './economyTypes.js';
import { PostgresCommunityStore } from './postgresCommunityStore.js';
import {
  applyQuestIncrementsPg,
  clearDailyQuestOverridesPg,
  getOrInitDailyQuestsPg,
  getUserQuestsPg,
  setDailyQuestsPg,
  withPgTransaction,
} from './postgresQuestHelper.js';
import { claimTopggVoteRewardPg, getTopggSettingsPg, getTopggVotePg, setTopggReminderPg, updateTopggSettingsPg } from './topggStore.js';
import {
  addBlacklistPg, addEconomyAdminPg, applyCappedDailyMatchBscPg, claimDueRemindersPg, claimRankRewardsPg, getClaimedRankRewardsPg, getGuildSettingsPg,
  getReminderEnabledPg, getVisitedStadiumsPg, isBlacklistedPg, isEconomyAdminPg, listBlacklistPg, listEconomyAdminsPg,
  recordVisitedStadiumPg, removeBlacklistPg, removeEconomyAdminPg, resetGuildDataPg, scheduleReminderPg, setReminderEnabledPg, transferCashPg, updateGuildSettingsPg,
} from './governancePg.js';
import {
  clearCustomShopItemsPg, deleteCustomShopItemPg, listCustomShopItemsPg, upsertCustomShopItemPg,
} from './customShopStore.js';
import { tryTriggerLfmPingPg } from './lfmStore.js';
import { escrowMinigameWagerPg, getMinigameStatsPg, recordMinigameOutcomesPg, settleMinigameWagerPg } from './minigameStorePg.js';
import { toGlobalScope } from './types.js';
import type { MinigameOutcomeUpdate } from '../types/minigame.js';
import type { DailyQuestDef, GuildFeatureSettings, InventoryItemRecord, QuestStatType, ReminderKind, ShopCatalogItem, ShopItemKind, TopggSettings, UserEconomy, UserQuestView } from '../types/economy.js';

export class PostgresEconomyStore extends PostgresCommunityStore implements IEconomyStore {
  private readonly celebCache = new Map<string, CelebrationUrls>();

  constructor(private readonly pgPool: Pool) {
    super(pgPool);
  }

  private mapEconRow(r: Record<string, unknown>, guildId: string, userId: string): UserEconomy {
    return {
      guildId,
      userId,
      cash: Number(r.cash ?? 5000),
      tokens: Number(r.tokens ?? 0),
      dailyStreak: Number(r.daily_streak ?? 0),
      lastDailyAt: Number(r.last_daily_at ?? 0),
      lastWeeklyAt: Number(r.last_weekly_at ?? 0),
      lastMonthlyAt: Number(r.last_monthly_at ?? 0),
      lastGiveAt: Number(r.last_give_at ?? 0),
      goalCelebUrl: (r.goal_celeb_url as string | null) ?? null,
      hattrickCelebUrl: (r.hattrick_celeb_url as string | null) ?? null,
      saveCelebUrl: (r.save_celeb_url as string | null) ?? null,
    };
  }

  private async withLockedEconomy<T>(
    guildId: string,
    userId: string,
    now: number,
    fn: (client: PoolClient, row: Record<string, unknown>) => Promise<T>,
  ): Promise<T> {
    const scope = toGlobalScope(guildId);
    return withPgTransaction(this.pgPool, async (client) => {
      await client.query(
        'INSERT INTO user_economy (guild_id, user_id, cash, tokens, stamina, stamina_updated_at) VALUES ($1, $2, 5000, 0, 5, $3) ON CONFLICT (guild_id, user_id) DO NOTHING',
        [scope, userId, now],
      );
      const sel = await client.query('SELECT * FROM user_economy WHERE guild_id = $1 AND user_id = $2 FOR UPDATE', [scope, userId]);
      return fn(client, sel.rows[0]!);
    });
  }

  async getCelebrationUrls(guildId: string, userId: string): Promise<CelebrationUrls> {
    const scope = toGlobalScope(guildId);
    const cacheKey = `${scope}:${userId}`;
    const cached = this.celebCache.get(cacheKey);
    if (cached) return cached;
    const res = await this.pgPool.query<{ goal_celeb_url: string | null; hattrick_celeb_url: string | null; save_celeb_url: string | null }>(
      'SELECT goal_celeb_url, hattrick_celeb_url, save_celeb_url FROM user_economy WHERE guild_id = $1 AND user_id = $2',
      [scope, userId],
    );
    const r = res.rows[0];
    const urls: CelebrationUrls = {
      goalCelebUrl: r?.goal_celeb_url ?? null,
      hattrickCelebUrl: r?.hattrick_celeb_url ?? null,
      saveCelebUrl: r?.save_celeb_url ?? null,
    };
    if (this.celebCache.size > 2000) this.celebCache.clear();
    this.celebCache.set(cacheKey, urls);
    return urls;
  }

  async getEconomy(guildId: string, userId: string, now = Date.now()): Promise<UserEconomy> {
    const scope = toGlobalScope(guildId);
    const res = await this.pgPool.query(
      `WITH ins AS (
        INSERT INTO user_economy (guild_id, user_id, cash, tokens, stamina, stamina_updated_at)
        VALUES ($1, $2, 5000, 0, 5, $3) ON CONFLICT (guild_id, user_id) DO NOTHING RETURNING *
      )
      SELECT * FROM ins UNION ALL SELECT * FROM user_economy WHERE guild_id = $1 AND user_id = $2 LIMIT 1`,
      [scope, userId, now],
    );
    return this.mapEconRow(res.rows[0]!, scope, userId);
  }

  transferCash(g: string, fromId: string, toId: string, amount: number, now = Date.now(), ignoreLimit = false) {
    return transferCashPg(this.pgPool, g, fromId, toId, amount, now, ignoreLimit);
  }

  async addCash(guildId: string, userId: string, deltaCash: number, deltaTokens = 0): Promise<UserEconomy> {
    const scope = toGlobalScope(guildId);
    const cleanCash = Math.max(-1_000_000_000_000_000, Math.min(1_000_000_000_000_000, Math.trunc(deltaCash)));
    const cleanTokens = Math.max(-2_000_000_000, Math.min(2_000_000_000, Math.trunc(deltaTokens)));
    const res = await this.pgPool.query(
      `INSERT INTO user_economy (guild_id, user_id, cash, tokens, stamina, stamina_updated_at)
       VALUES ($1, $2, GREATEST(0::bigint, 5000::bigint + $3::bigint), GREATEST(0, $4::int), 5, $5::bigint)
       ON CONFLICT (guild_id, user_id) DO UPDATE SET
         cash = GREATEST(0::bigint, user_economy.cash + $3::bigint),
         tokens = GREATEST(0, user_economy.tokens + $4::int)
       RETURNING *`,
      [scope, userId, cleanCash, cleanTokens, Date.now()],
    );
    return this.mapEconRow(res.rows[0]!, scope, userId);
  }

  async purchaseShopItem(
    guildId: string,
    userId: string,
    kind: ShopItemKind,
    key: string,
    priceBsc: number,
    now = Date.now(),
  ): Promise<PurchaseResult> {
    const scope = toGlobalScope(guildId);
    const normKey = key.toLowerCase();
    return this.withLockedEconomy(scope, userId, now, async (client, row) => {
      const inv = await client.query(
        'SELECT 1 FROM user_inventory WHERE guild_id = $1 AND user_id = $2 AND item_kind = $3 AND item_key = $4',
        [scope, userId, kind, normKey],
      );
      if ((inv.rowCount ?? 0) > 0) return { ok: false, alreadyOwned: true };
      const cash = Number(row.cash ?? 0);
      if (cash < priceBsc) return { ok: false, cash };
      const upd = await client.query('UPDATE user_economy SET cash = GREATEST(0::bigint, cash - $1::bigint) WHERE guild_id = $2 AND user_id = $3 RETURNING cash', [priceBsc, scope, userId]);
      await client.query(
        'INSERT INTO user_inventory (guild_id, user_id, item_kind, item_key, acquired_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING',
        [scope, userId, kind, normKey, now],
      );
      return { ok: true, cash: Number(upd.rows[0]?.cash ?? cash - priceBsc) };
    });
  }

  async claimPeriodReward(guildId: string, userId: string, kind: 'daily' | 'weekly' | 'monthly', now = Date.now()) {
    const scope = toGlobalScope(guildId);
    return this.withLockedEconomy(scope, userId, now, async (client, row) => {
      const econ = this.mapEconRow(row, scope, userId);
      const ev = evaluatePeriodClaim(econ, kind, now);
      if (!ev.ok) return { ok: false, nextAt: ev.nextAt, error: ev.error, econ };
      const col = kind === 'daily' ? 'last_daily_at' : kind === 'weekly' ? 'last_weekly_at' : 'last_monthly_at';
      const upd = await client.query(
        `UPDATE user_economy SET cash = cash + $1::bigint, daily_streak = $2, ${col} = $3::bigint WHERE guild_id = $4 AND user_id = $5 RETURNING *`,
        [ev.amount, ev.nextStreak, ev.nextClaimedAt, scope, userId],
      );
      return { ok: true, amount: ev.amount, streak: ev.nextStreak, econ: this.mapEconRow(upd.rows[0]!, scope, userId) };
    });
  }

  async setCelebUrl(guildId: string, userId: string, field: CelebField, url: string | null): Promise<void> {
    const scope = toGlobalScope(guildId);
    await this.pgPool.query(
      `INSERT INTO user_economy (guild_id, user_id, cash, tokens, stamina, stamina_updated_at, ${field})
       VALUES ($1, $2, 5000, 0, 5, $3, $4)
       ON CONFLICT (guild_id, user_id) DO UPDATE SET ${field} = EXCLUDED.${field}`,
      [scope, userId, Date.now(), url],
    );
    this.celebCache.delete(`${scope}:${userId}`);
  }

  async grantInventoryItem(guildId: string, userId: string, kind: ShopItemKind, key: string): Promise<void> {
    await this.pgPool.query(
      'INSERT INTO user_inventory (guild_id, user_id, item_kind, item_key, acquired_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING',
      [toGlobalScope(guildId), userId, kind, key.toLowerCase(), Date.now()],
    );
  }

  async hasInventoryItem(guildId: string, userId: string, kind: ShopItemKind, key: string): Promise<boolean> {
    const res = await this.pgPool.query(
      'SELECT 1 FROM user_inventory WHERE guild_id = $1 AND user_id = $2 AND item_kind = $3 AND item_key = $4',
      [toGlobalScope(guildId), userId, kind, key.toLowerCase()],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async listInventory(guildId: string, userId: string): Promise<InventoryItemRecord[]> {
    const res = await this.pgPool.query('SELECT * FROM user_inventory WHERE guild_id = $1 AND user_id = $2 ORDER BY acquired_at DESC', [toGlobalScope(guildId), userId]);
    return res.rows.map((r) => ({
      guildId: String(r.guild_id), userId: String(r.user_id),
      itemKind: r.item_kind as ShopItemKind, itemKey: String(r.item_key), acquiredAt: Number(r.acquired_at),
    }));
  }

  async getBadges(guildId: string, userId: string): Promise<string[]> {
    const res = await this.pgPool.query('SELECT badge_id FROM user_badges WHERE guild_id = $1 AND user_id = $2', [toGlobalScope(guildId), userId]);
    return res.rows.map((r) => String(r.badge_id));
  }

  async addBadge(guildId: string, userId: string, badgeId: string, awardedBy: string): Promise<void> {
    await this.pgPool.query(
      'INSERT INTO user_badges (guild_id, user_id, badge_id, awarded_by, awarded_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING',
      [toGlobalScope(guildId), userId, badgeId.toLowerCase(), awardedBy, Date.now()],
    );
  }

  async removeBadge(guildId: string, userId: string, badgeId: string): Promise<boolean> {
    const res = await this.pgPool.query('DELETE FROM user_badges WHERE guild_id = $1 AND user_id = $2 AND badge_id = $3', [toGlobalScope(guildId), userId, badgeId.toLowerCase()]);
    return (res.rowCount ?? 0) > 0;
  }

  async getOrInitDailyQuests(guildId: string, questDate: string, userId?: string): Promise<DailyQuestDef[]> {
    return getOrInitDailyQuestsPg(this.pgPool, guildId, questDate, userId);
  }

  async setDailyQuests(quests: DailyQuestDef[]): Promise<void> {
    return setDailyQuestsPg(this.pgPool, quests);
  }

  async clearDailyQuestOverrides(guildId: string, questDate: string, slotIndex?: number): Promise<void> {
    return clearDailyQuestOverridesPg(this.pgPool, guildId, questDate, slotIndex);
  }

  async getUserQuests(guildId: string, userId: string, questDate: string): Promise<UserQuestView[]> {
    return getUserQuestsPg(this.pgPool, guildId, userId, questDate);
  }

  async applyQuestIncrements(guildId: string, userId: string, questDate: string, incs: Partial<Record<QuestStatType, number>>): Promise<DailyQuestDef[]> {
    return applyQuestIncrementsPg(this.pgPool, guildId, userId, questDate, incs);
  }

  getTopggSettings(guildId: string) { return getTopggSettingsPg(this.pgPool, guildId); }
  updateTopggSettings(guildId: string, patch: Partial<Omit<TopggSettings, 'guildId'>>) { return updateTopggSettingsPg(this.pgPool, guildId, patch); }
  getTopggVote(guildId: string, userId: string) { return getTopggVotePg(this.pgPool, guildId, userId); }
  setTopggReminder(guildId: string, userId: string, optIn: boolean) { return setTopggReminderPg(this.pgPool, guildId, userId, optIn); }
  claimTopggVoteReward(guildId: string, userId: string, now = Date.now()) { return claimTopggVoteRewardPg(this.pgPool, guildId, userId, now); }
  isEconomyAdmin(g: string, u: string) { return isEconomyAdminPg(this.pgPool, g, u); }
  addEconomyAdmin(g: string, u: string, by: string) { return addEconomyAdminPg(this.pgPool, g, u, by); }
  removeEconomyAdmin(g: string, u: string) { return removeEconomyAdminPg(this.pgPool, g, u); }
  listEconomyAdmins(g: string) { return listEconomyAdminsPg(this.pgPool, g); }
  isBlacklisted(g: string, u: string) { return isBlacklistedPg(this.pgPool, g, u); }
  addBlacklist(g: string, u: string, r: string | null, by: string) { return addBlacklistPg(this.pgPool, g, u, r, by); }
  removeBlacklist(g: string, u: string) { return removeBlacklistPg(this.pgPool, g, u); }
  listBlacklist(g: string) { return listBlacklistPg(this.pgPool, g); }
  getGuildSettings(g: string) { return getGuildSettingsPg(this.pgPool, g); }
  updateGuildSettings(g: string, p: Partial<Omit<GuildFeatureSettings, 'guildId'>>) { return updateGuildSettingsPg(this.pgPool, g, p); }
  tryTriggerLfmPing(g: string, now = Date.now()) { return tryTriggerLfmPingPg(this.pgPool, g, now); }
  applyCappedDailyMatchBsc(g: string, u: string, dk: string, amt: number, cap: number) { return applyCappedDailyMatchBscPg(this.pgPool, g, u, dk, amt, cap); }
  async setEconomyBalance(guildId: string, userId: string, p: { cash?: number; tokens?: number }): Promise<UserEconomy> {
    const scope = toGlobalScope(guildId);
    await this.getEconomy(scope, userId);
    const sets: string[] = [];
    const args: Array<string | number> = [];
    if (p.cash !== undefined) {
      args.push(Math.max(0, Math.min(1_000_000_000_000_000, Math.trunc(p.cash))));
      sets.push(`cash = $${args.length}::bigint`);
    }
    if (p.tokens !== undefined) {
      args.push(Math.max(0, Math.min(2_000_000_000, Math.trunc(p.tokens))));
      sets.push(`tokens = $${args.length}::int`);
    }
    if (sets.length === 0) return this.getEconomy(scope, userId);
    args.push(scope, userId);
    const res = await this.pgPool.query(`UPDATE user_economy SET ${sets.join(', ')} WHERE guild_id = $${args.length - 1} AND user_id = $${args.length} RETURNING *`, args);
    return this.mapEconRow(res.rows[0]!, scope, userId);
  }
  resetGuildData(g: string, scope: 'economy' | 'stats' | 'all') { return resetGuildDataPg(this.pgPool, g, scope); }
  getReminderEnabled(g: string, u: string) { return getReminderEnabledPg(this.pgPool, g, u); }
  setReminderEnabled(g: string, u: string, e: boolean) { return setReminderEnabledPg(this.pgPool, g, u, e); }
  scheduleReminder(g: string, u: string, k: ReminderKind, at: number) { return scheduleReminderPg(this.pgPool, g, u, k, at); }
  claimDueReminders(now = Date.now(), limit = 25) { return claimDueRemindersPg(this.pgPool, now, limit); }
  listCustomShopItems(g: string) { return listCustomShopItemsPg(this.pgPool, g); }
  upsertCustomShopItem(g: string, item: ShopCatalogItem, by: string) { return upsertCustomShopItemPg(this.pgPool, g, item, by); }
  deleteCustomShopItem(g: string, k: string) { return deleteCustomShopItemPg(this.pgPool, g, k); }
  clearCustomShopItems(g: string, scope: 'avatar' | 'banner' | 'all') { return clearCustomShopItemsPg(this.pgPool, g, scope); }
  recordVisitedStadium(g: string, u: string, s: string) { return recordVisitedStadiumPg(this.pgPool, g, u, s); }
  getVisitedStadiums(g: string, u: string) { return getVisitedStadiumsPg(this.pgPool, g, u); }
  getClaimedRankRewards(g: string, u: string) { return getClaimedRankRewardsPg(this.pgPool, g, u); }
  claimRankRewards(g: string, u: string, grants: Array<{ track: string; tierId: string; rewardBsc: number }>, now = Date.now()) {
    return claimRankRewardsPg(this.pgPool, g, u, grants, now);
  }
  escrowMinigameWager(g: string, a: string, b: string, bet: number, now = Date.now()) { return escrowMinigameWagerPg(this.pgPool, g, a, b, bet, now); }
  settleMinigameWager(g: string, payouts: Array<{ userId: string; amount: number }>, now = Date.now()) { return settleMinigameWagerPg(this.pgPool, g, payouts, now); }
  getMinigameStats(g: string, u: string) { return getMinigameStatsPg(this.pgPool, g, u); }
  recordMinigameOutcomes(g: string, ups: MinigameOutcomeUpdate[], now = Date.now()) { return recordMinigameOutcomesPg(this.pgPool, g, ups, now); }
}
