import type { DatabaseSync } from 'node:sqlite';
import { resolvePlayerQuestsForPeriod } from '../engine/matchRewards.js';
import { evaluatePeriodClaim } from './economyLogic.js';
import type { CelebField, CelebrationUrls, IEconomyStore, PurchaseResult } from './economyTypes.js';
import { SqliteCommunityStore } from './sqliteCommunityStore.js';
import { claimTopggVoteRewardSqlite, getTopggSettingsSqlite, getTopggVoteSqlite, setTopggReminderSqlite, updateTopggSettingsSqlite } from './topggStore.js';
import {
  addBlacklistSqlite, addEconomyAdminSqlite, applyCappedDailyMatchBscSqlite, claimDueRemindersSqlite, claimRankRewardsSqlite, getClaimedRankRewardsSqlite, getGuildSettingsSqlite,
  getReminderEnabledSqlite, getVisitedStadiumsSqlite, isBlacklistedSqlite, isEconomyAdminSqlite, listBlacklistSqlite, listEconomyAdminsSqlite,
  recordVisitedStadiumSqlite, removeBlacklistSqlite, removeEconomyAdminSqlite, resetGuildDataSqlite, scheduleReminderSqlite, setReminderEnabledSqlite, transferCashSqlite, updateGuildSettingsSqlite,
} from './governanceSqlite.js';
import {
  clearCustomShopItemsSqlite, deleteCustomShopItemSqlite, listCustomShopItemsSqlite, upsertCustomShopItemSqlite,
} from './customShopStore.js';
import { tryTriggerLfmPingSqlite } from './lfmStore.js';
import { escrowMinigameWagerSqlite, getMinigameStatsSqlite, recordMinigameOutcomesSqlite, settleMinigameWagerSqlite } from './minigameStoreSqlite.js';
import { GLOBAL_SCOPE_ID, toGlobalScope } from './types.js';
import type { MinigameOutcomeUpdate } from '../types/minigame.js';
import type {
  DailyQuestDef,
  GuildFeatureSettings,
  InventoryItemRecord,
  QuestStatType,
  ReminderKind,
  ShopCatalogItem,
  ShopItemKind,
  TopggSettings,
  UserEconomy,
  UserQuestView,
} from '../types/economy.js';

export class SqliteEconomyStore extends SqliteCommunityStore implements IEconomyStore {
  constructor(private readonly sqliteDb: DatabaseSync) {
    super(sqliteDb);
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

  async getCelebrationUrls(guildId: string, userId: string): Promise<CelebrationUrls> {
    const r = this.sqliteDb
      .prepare('SELECT goal_celeb_url, hattrick_celeb_url, save_celeb_url FROM user_economy WHERE guild_id = ? AND user_id = ?')
      .get(toGlobalScope(guildId), userId) as Record<string, unknown> | undefined;
    return {
      goalCelebUrl: (r?.goal_celeb_url as string | null) ?? null,
      hattrickCelebUrl: (r?.hattrick_celeb_url as string | null) ?? null,
      saveCelebUrl: (r?.save_celeb_url as string | null) ?? null,
    };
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
    await this.getEconomy(scope, userId, now);
    const normKey = key.toLowerCase();
    this.sqliteDb.exec('BEGIN');
    try {
      const inv = this.sqliteDb.prepare('SELECT 1 FROM user_inventory WHERE guild_id = ? AND user_id = ? AND item_kind = ? AND item_key = ?').get(scope, userId, kind, normKey);
      if (inv) { this.sqliteDb.exec('COMMIT'); return { ok: false, alreadyOwned: true }; }
      const row = this.sqliteDb.prepare('SELECT cash FROM user_economy WHERE guild_id = ? AND user_id = ?').get(scope, userId) as { cash: number };
      if (Number(row.cash ?? 0) < priceBsc) { this.sqliteDb.exec('COMMIT'); return { ok: false, cash: Number(row.cash ?? 0) }; }
      this.sqliteDb.prepare('UPDATE user_economy SET cash = cash - ? WHERE guild_id = ? AND user_id = ?').run(priceBsc, scope, userId);
      this.sqliteDb.prepare('INSERT OR IGNORE INTO user_inventory (guild_id, user_id, item_kind, item_key, acquired_at) VALUES (?, ?, ?, ?, ?)').run(scope, userId, kind, normKey, now);
      this.sqliteDb.exec('COMMIT');
      return { ok: true, cash: Number(row.cash) - priceBsc };
    } catch (err) {
      this.sqliteDb.exec('ROLLBACK');
      throw err;
    }
  }

  async getEconomy(guildId: string, userId: string, now = Date.now()): Promise<UserEconomy> {
    const scope = toGlobalScope(guildId);
    let row = this.sqliteDb.prepare('SELECT * FROM user_economy WHERE guild_id = ? AND user_id = ?').get(scope, userId) as Record<string, unknown> | undefined;
    if (!row) {
      this.sqliteDb.prepare(
        'INSERT INTO user_economy (guild_id, user_id, cash, tokens, stamina, stamina_updated_at) VALUES (?, ?, 5000, 0, 5, ?)',
      ).run(scope, userId, now);
      row = this.sqliteDb.prepare('SELECT * FROM user_economy WHERE guild_id = ? AND user_id = ?').get(scope, userId) as Record<string, unknown>;
    }
    return this.mapEconRow(row, scope, userId);
  }

  async transferCash(g: string, fromId: string, toId: string, amount: number, now = Date.now(), ignoreLimit = false) {
    return transferCashSqlite(this.sqliteDb, g, fromId, toId, amount, now, ignoreLimit);
  }

  async addCash(guildId: string, userId: string, deltaCash: number, deltaTokens = 0): Promise<UserEconomy> {
    const scope = toGlobalScope(guildId);
    await this.getEconomy(scope, userId);
    this.sqliteDb.prepare(
      'UPDATE user_economy SET cash = MAX(0, cash + ?), tokens = MAX(0, tokens + ?) WHERE guild_id = ? AND user_id = ?',
    ).run(Math.trunc(deltaCash), Math.trunc(deltaTokens), scope, userId);
    return this.getEconomy(scope, userId);
  }

  async claimPeriodReward(guildId: string, userId: string, kind: 'daily' | 'weekly' | 'monthly', now = Date.now()) {
    const scope = toGlobalScope(guildId);
    const econ = await this.getEconomy(scope, userId, now);
    const ev = evaluatePeriodClaim(econ, kind, now);
    if (!ev.ok) return { ok: false, nextAt: ev.nextAt, error: ev.error, econ };
    const col = kind === 'daily' ? 'last_daily_at' : kind === 'weekly' ? 'last_weekly_at' : 'last_monthly_at';
    this.sqliteDb.prepare(
      `UPDATE user_economy SET cash = cash + ?, daily_streak = ?, ${col} = ? WHERE guild_id = ? AND user_id = ?`,
    ).run(ev.amount, ev.nextStreak, ev.nextClaimedAt, scope, userId);
    return { ok: true, amount: ev.amount, streak: ev.nextStreak, econ: await this.getEconomy(scope, userId, now) };
  }

  async setCelebUrl(guildId: string, userId: string, field: CelebField, url: string | null): Promise<void> {
    const scope = toGlobalScope(guildId);
    await this.getEconomy(scope, userId);
    this.sqliteDb.prepare(`UPDATE user_economy SET ${field} = ? WHERE guild_id = ? AND user_id = ?`).run(url, scope, userId);
  }

  async grantInventoryItem(guildId: string, userId: string, kind: ShopItemKind, key: string): Promise<void> {
    this.sqliteDb.prepare(
      'INSERT OR IGNORE INTO user_inventory (guild_id, user_id, item_kind, item_key, acquired_at) VALUES (?, ?, ?, ?, ?)',
    ).run(toGlobalScope(guildId), userId, kind, key.toLowerCase(), Date.now());
  }

  async hasInventoryItem(guildId: string, userId: string, kind: ShopItemKind, key: string): Promise<boolean> {
    const row = this.sqliteDb.prepare(
      'SELECT 1 FROM user_inventory WHERE guild_id = ? AND user_id = ? AND item_kind = ? AND item_key = ?',
    ).get(toGlobalScope(guildId), userId, kind, key.toLowerCase());
    return Boolean(row);
  }

  async listInventory(guildId: string, userId: string): Promise<InventoryItemRecord[]> {
    const rows = this.sqliteDb.prepare('SELECT * FROM user_inventory WHERE guild_id = ? AND user_id = ? ORDER BY acquired_at DESC').all(toGlobalScope(guildId), userId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      guildId: String(r.guild_id), userId: String(r.user_id),
      itemKind: r.item_kind as ShopItemKind, itemKey: String(r.item_key), acquiredAt: Number(r.acquired_at),
    }));
  }

  async getBadges(guildId: string, userId: string): Promise<string[]> {
    const rows = this.sqliteDb.prepare('SELECT badge_id FROM user_badges WHERE guild_id = ? AND user_id = ?').all(toGlobalScope(guildId), userId) as Array<{ badge_id: string }>;
    return rows.map((r) => r.badge_id);
  }

  async addBadge(guildId: string, userId: string, badgeId: string, awardedBy: string): Promise<void> {
    this.sqliteDb.prepare(
      'INSERT OR IGNORE INTO user_badges (guild_id, user_id, badge_id, awarded_by, awarded_at) VALUES (?, ?, ?, ?, ?)',
    ).run(toGlobalScope(guildId), userId, badgeId.toLowerCase(), awardedBy, Date.now());
  }

  async removeBadge(guildId: string, userId: string, badgeId: string): Promise<boolean> {
    const res = this.sqliteDb.prepare('DELETE FROM user_badges WHERE guild_id = ? AND user_id = ? AND badge_id = ?').run(toGlobalScope(guildId), userId, badgeId.toLowerCase());
    return Number(res.changes ?? 0) > 0;
  }

  async getOrInitDailyQuests(guildId: string, questDate: string, userId = '__guild__'): Promise<DailyQuestDef[]> {
    const scope = toGlobalScope(guildId);
    const existing = this.sqliteDb.prepare('SELECT * FROM daily_quests WHERE guild_id = ? AND quest_date = ? ORDER BY slot_idx ASC').all(scope, questDate) as Array<Record<string, unknown>>;
    const overrides: DailyQuestDef[] = existing.map((r) => ({
      guildId: String(r.guild_id), questDate: String(r.quest_date), slotIndex: Number(r.slot_idx) as DailyQuestDef['slotIndex'],
      title: String(r.title), description: String(r.description), statType: r.stat_type as QuestStatType,
      targetValue: Number(r.target_value), rewardBsc: Number(r.reward_bfc),
    }));
    return resolvePlayerQuestsForPeriod(overrides, scope, userId, questDate);
  }

  async setDailyQuests(quests: DailyQuestDef[]): Promise<void> {
    const stmt = this.sqliteDb.prepare(`
      INSERT INTO daily_quests (guild_id, quest_date, slot_idx, title, description, stat_type, target_value, reward_bfc)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(guild_id, quest_date, slot_idx) DO UPDATE SET
        title = excluded.title, description = excluded.description, stat_type = excluded.stat_type,
        target_value = excluded.target_value, reward_bfc = excluded.reward_bfc
    `);
    for (const q of quests) stmt.run(GLOBAL_SCOPE_ID, q.questDate, q.slotIndex, q.title, q.description, q.statType, q.targetValue, q.rewardBsc);
  }

  async clearDailyQuestOverrides(guildId: string, questDate: string, slotIndex?: number): Promise<void> {
    const scope = toGlobalScope(guildId);
    if (slotIndex !== undefined) {
      this.sqliteDb.prepare('DELETE FROM daily_quests WHERE guild_id = ? AND quest_date = ? AND slot_idx = ?').run(scope, questDate, slotIndex);
    } else {
      this.sqliteDb.prepare('DELETE FROM daily_quests WHERE guild_id = ? AND quest_date = ?').run(scope, questDate);
    }
  }

  async getUserQuests(guildId: string, userId: string, questDate: string): Promise<UserQuestView[]> {
    const scope = toGlobalScope(guildId);
    const defs = await this.getOrInitDailyQuests(scope, questDate, userId);
    const progRows = this.sqliteDb.prepare('SELECT slot_idx, progress, claimed FROM user_quest_progress WHERE guild_id = ? AND user_id = ? AND quest_date = ?').all(scope, userId, questDate) as Array<Record<string, unknown>>;
    const bySlot = new Map(progRows.map((r) => [Number(r.slot_idx), r]));
    return defs.map((d) => {
      const p = bySlot.get(d.slotIndex);
      return { ...d, progress: Number(p?.progress ?? 0), claimed: Boolean(p?.claimed) };
    });
  }

  async applyQuestIncrements(guildId: string, userId: string, questDate: string, incs: Partial<Record<QuestStatType, number>>): Promise<DailyQuestDef[]> {
    const scope = toGlobalScope(guildId);
    const current = await this.getUserQuests(scope, userId, questDate);
    const completedNow: DailyQuestDef[] = [];
    for (const q of current) {
      const delta = incs[q.statType] ?? 0;
      if (delta <= 0 || q.claimed) continue;
      const nextProg = Math.min(q.targetValue, q.progress + delta);
      const justDone = nextProg >= q.targetValue && !q.claimed;
      this.sqliteDb.prepare(`
        INSERT INTO user_quest_progress (guild_id, user_id, quest_date, slot_idx, progress, claimed)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(guild_id, user_id, quest_date, slot_idx) DO UPDATE SET progress = excluded.progress, claimed = excluded.claimed
      `).run(scope, userId, questDate, q.slotIndex, nextProg, justDone ? 1 : 0);
      if (justDone) {
        await this.addCash(scope, userId, q.rewardBsc);
        completedNow.push(q);
      }
    }
    return completedNow;
  }

  async getTopggSettings(guildId: string) { return getTopggSettingsSqlite(this.sqliteDb, guildId); }
  async updateTopggSettings(guildId: string, patch: Partial<Omit<TopggSettings, 'guildId'>>) { return updateTopggSettingsSqlite(this.sqliteDb, guildId, patch); }
  async getTopggVote(guildId: string, userId: string) { return getTopggVoteSqlite(this.sqliteDb, guildId, userId); }
  async setTopggReminder(guildId: string, userId: string, optIn: boolean) { return setTopggReminderSqlite(this.sqliteDb, guildId, userId, optIn); }
  async claimTopggVoteReward(guildId: string, userId: string, now = Date.now()) { return claimTopggVoteRewardSqlite(this.sqliteDb, guildId, userId, now); }
  async isEconomyAdmin(g: string, u: string) { return isEconomyAdminSqlite(this.sqliteDb, g, u); }
  async addEconomyAdmin(g: string, u: string, by: string) { addEconomyAdminSqlite(this.sqliteDb, g, u, by); }
  async removeEconomyAdmin(g: string, u: string) { return removeEconomyAdminSqlite(this.sqliteDb, g, u); }
  async listEconomyAdmins(g: string) { return listEconomyAdminsSqlite(this.sqliteDb, g); }
  async isBlacklisted(g: string, u: string) { return isBlacklistedSqlite(this.sqliteDb, g, u); }
  async addBlacklist(g: string, u: string, r: string | null, by: string) { addBlacklistSqlite(this.sqliteDb, g, u, r, by); }
  async removeBlacklist(g: string, u: string) { return removeBlacklistSqlite(this.sqliteDb, g, u); }
  async listBlacklist(g: string) { return listBlacklistSqlite(this.sqliteDb, g); }
  async getGuildSettings(g: string) { return getGuildSettingsSqlite(this.sqliteDb, g); }
  async updateGuildSettings(g: string, p: Partial<Omit<GuildFeatureSettings, 'guildId'>>) { return updateGuildSettingsSqlite(this.sqliteDb, g, p); }
  async tryTriggerLfmPing(g: string, now = Date.now()) { return tryTriggerLfmPingSqlite(this.sqliteDb, g, now); }
  async applyCappedDailyMatchBsc(g: string, u: string, dk: string, amt: number, cap: number) { return applyCappedDailyMatchBscSqlite(this.sqliteDb, g, u, dk, amt, cap); }
  async setEconomyBalance(guildId: string, userId: string, p: { cash?: number; tokens?: number }): Promise<UserEconomy> {
    const scope = toGlobalScope(guildId);
    await this.getEconomy(scope, userId);
    if (p.cash !== undefined) this.sqliteDb.prepare('UPDATE user_economy SET cash = ? WHERE guild_id = ? AND user_id = ?').run(Math.max(0, Math.trunc(p.cash)), scope, userId);
    if (p.tokens !== undefined) this.sqliteDb.prepare('UPDATE user_economy SET tokens = ? WHERE guild_id = ? AND user_id = ?').run(Math.max(0, Math.trunc(p.tokens)), scope, userId);
    return this.getEconomy(scope, userId);
  }
  async resetGuildData(g: string, scope: 'economy' | 'stats' | 'all') { resetGuildDataSqlite(this.sqliteDb, g, scope); }
  async getReminderEnabled(g: string, u: string) { return getReminderEnabledSqlite(this.sqliteDb, g, u); }
  async setReminderEnabled(g: string, u: string, e: boolean) { return setReminderEnabledSqlite(this.sqliteDb, g, u, e); }
  async scheduleReminder(g: string, u: string, k: ReminderKind, at: number) { scheduleReminderSqlite(this.sqliteDb, g, u, k, at); }
  async claimDueReminders(now = Date.now(), limit = 25) { return claimDueRemindersSqlite(this.sqliteDb, now, limit); }
  async listCustomShopItems(g: string) { return listCustomShopItemsSqlite(this.sqliteDb, g); }
  async upsertCustomShopItem(g: string, item: ShopCatalogItem, by: string) { upsertCustomShopItemSqlite(this.sqliteDb, g, item, by); }
  async deleteCustomShopItem(g: string, k: string) { return deleteCustomShopItemSqlite(this.sqliteDb, g, k); }
  async clearCustomShopItems(g: string, scope: 'avatar' | 'banner' | 'all') { return clearCustomShopItemsSqlite(this.sqliteDb, g, scope); }
  async recordVisitedStadium(g: string, u: string, s: string) { return recordVisitedStadiumSqlite(this.sqliteDb, g, u, s); }
  async getVisitedStadiums(g: string, u: string) { return getVisitedStadiumsSqlite(this.sqliteDb, g, u); }
  async getClaimedRankRewards(g: string, u: string) { return getClaimedRankRewardsSqlite(this.sqliteDb, g, u); }
  async claimRankRewards(g: string, u: string, grants: Array<{ track: string; tierId: string; rewardBsc: number }>, now = Date.now()) {
    return claimRankRewardsSqlite(this.sqliteDb, g, u, grants, now);
  }
  async escrowMinigameWager(g: string, a: string, b: string, bet: number, now = Date.now()) { return escrowMinigameWagerSqlite(this.sqliteDb, g, a, b, bet, now); }
  async settleMinigameWager(g: string, payouts: Array<{ userId: string; amount: number }>, now = Date.now()) { settleMinigameWagerSqlite(this.sqliteDb, g, payouts, now); }
  async getMinigameStats(g: string, u: string) { return getMinigameStatsSqlite(this.sqliteDb, g, u); }
  async recordMinigameOutcomes(g: string, ups: MinigameOutcomeUpdate[], now = Date.now()) { recordMinigameOutcomesSqlite(this.sqliteDb, g, ups, now); }
}
