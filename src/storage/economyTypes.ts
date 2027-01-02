import type {
  BlacklistEntry,
  DailyQuestDef,
  DueReminderRow,
  FantasySettings,
  FantasyTeamRecord,
  GuildFeatureSettings,
  InventoryItemRecord,
  LfmTriggerResult,
  PredictionLeaderboardRow,
  PredictionMatchRecord,
  PredictionQuestion,
  QuestStatType,
  ReminderKind,
  ShopCatalogItem,
  ShopItemKind,
  TopggSettings,
  TopggVoteRecord,
  TransferCashResult,
  UserEconomy,
  UserQuestView,
} from '../types/economy.js';
import type { MinigameOutcomeUpdate, MinigameStatsRow, MinigameWagerEscrowResult } from '../types/minigame.js';

export type CelebField = 'goal_celeb_url' | 'hattrick_celeb_url' | 'save_celeb_url';

export interface CelebrationUrls {
  goalCelebUrl: string | null;
  hattrickCelebUrl: string | null;
  saveCelebUrl: string | null;
}

export interface PurchaseResult {
  ok: boolean;
  alreadyOwned?: boolean;
  cash?: number;
  error?: string;
}

export interface IEconomyStore {
  getEconomy(guildId: string, userId: string, now?: number): Promise<UserEconomy>;
  transferCash(guildId: string, fromUserId: string, toUserId: string, amount: number, now?: number, ignoreLimit?: boolean): Promise<TransferCashResult>;
  getCelebrationUrls(guildId: string, userId: string): Promise<CelebrationUrls>;
  addCash(guildId: string, userId: string, deltaCash: number, deltaTokens?: number): Promise<UserEconomy>;
  purchaseShopItem(guildId: string, userId: string, kind: ShopItemKind, key: string, priceBsc: number, now?: number): Promise<PurchaseResult>;
  claimPeriodReward(
    guildId: string,
    userId: string,
    kind: 'daily' | 'weekly' | 'monthly',
    now?: number,
  ): Promise<{ ok: boolean; amount?: number; streak?: number; nextAt?: number; error?: string; econ: UserEconomy }>;
  setCelebUrl(guildId: string, userId: string, field: CelebField, url: string | null): Promise<void>;
  grantInventoryItem(guildId: string, userId: string, kind: ShopItemKind, key: string): Promise<void>;
  hasInventoryItem(guildId: string, userId: string, kind: ShopItemKind, key: string): Promise<boolean>;
  listInventory(guildId: string, userId: string): Promise<InventoryItemRecord[]>;
  getBadges(guildId: string, userId: string): Promise<string[]>;
  addBadge(guildId: string, userId: string, badgeId: string, awardedBy: string): Promise<void>;
  removeBadge(guildId: string, userId: string, badgeId: string): Promise<boolean>;
  getOrInitDailyQuests(guildId: string, questDate: string, userId?: string): Promise<DailyQuestDef[]>;
  setDailyQuests(quests: DailyQuestDef[]): Promise<void>;
  clearDailyQuestOverrides(guildId: string, questDate: string, slotIndex?: number): Promise<void>;
  getUserQuests(guildId: string, userId: string, questDate: string): Promise<UserQuestView[]>;
  applyQuestIncrements(
    guildId: string,
    userId: string,
    questDate: string,
    incs: Partial<Record<QuestStatType, number>>,
  ): Promise<DailyQuestDef[]>;
  createPrediction(
    guildId: string,
    title: string,
    questions: PredictionQuestion[],
    createdBy: string,
  ): Promise<PredictionMatchRecord>;
  listPredictions(guildId: string): Promise<PredictionMatchRecord[]>;
  submitPrediction(guildId: string, predictionId: number, userId: string, answers: string[]): Promise<{ ok: boolean; error?: string }>;
  resolvePrediction(
    guildId: string,
    predictionId: number,
    correctAnswers: string[],
  ): Promise<{ ok: boolean; participants: number; error?: string }>;
  getPredictionLeaderboard(guildId: string, limit?: number): Promise<PredictionLeaderboardRow[]>;
  getFantasySettings(guildId: string): Promise<FantasySettings>;
  setFantasyEnabled(guildId: string, enabled: boolean): Promise<void>;
  saveFantasyTeam(guildId: string, userId: string, teamName: string, rosterIds: string[]): Promise<FantasyTeamRecord>;
  getFantasyTeam(guildId: string, userId: string): Promise<FantasyTeamRecord | null>;
  applyFantasyMatchPoints(guildId: string, pointsByPlayerId: Record<string, number>): Promise<void>;
  getFantasyLeaderboard(guildId: string, limit?: number): Promise<FantasyTeamRecord[]>;
  getTopggSettings(guildId: string): Promise<TopggSettings>;
  updateTopggSettings(guildId: string, patch: Partial<Omit<TopggSettings, 'guildId'>>): Promise<TopggSettings>;
  getTopggVote(guildId: string, userId: string): Promise<TopggVoteRecord>;
  setTopggReminder(guildId: string, userId: string, optIn: boolean): Promise<TopggVoteRecord>;
  claimTopggVoteReward(
    guildId: string,
    userId: string,
    now?: number,
  ): Promise<{ ok: boolean; amount?: number; isWeekend?: boolean; nextAt?: number; error?: string; record: TopggVoteRecord }>;
  isEconomyAdmin(guildId: string, userId: string): Promise<boolean>;
  addEconomyAdmin(guildId: string, userId: string, addedBy: string): Promise<void>;
  removeEconomyAdmin(guildId: string, userId: string): Promise<boolean>;
  listEconomyAdmins(guildId: string): Promise<string[]>;
  isBlacklisted(guildId: string, userId: string): Promise<boolean>;
  addBlacklist(guildId: string, userId: string, reason: string | null, addedBy: string): Promise<void>;
  removeBlacklist(guildId: string, userId: string): Promise<boolean>;
  listBlacklist(guildId: string): Promise<BlacklistEntry[]>;
  getGuildSettings(guildId: string): Promise<GuildFeatureSettings>;
  updateGuildSettings(guildId: string, patch: Partial<Omit<GuildFeatureSettings, 'guildId'>>): Promise<GuildFeatureSettings>;
  tryTriggerLfmPing(guildId: string, now?: number): Promise<LfmTriggerResult>;
  applyCappedDailyMatchBsc(guildId: string, userId: string, dateKey: string, amount: number, dailyCap: number): Promise<number>;
  setEconomyBalance(
    guildId: string,
    userId: string,
    patch: { cash?: number; tokens?: number },
  ): Promise<UserEconomy>;
  resetGuildData(guildId: string, scope: 'economy' | 'stats' | 'all'): Promise<void>;
  getReminderEnabled(guildId: string, userId: string): Promise<boolean>;
  setReminderEnabled(guildId: string, userId: string, enabled: boolean): Promise<boolean>;
  scheduleReminder(guildId: string, userId: string, kind: ReminderKind, notifyAt: number): Promise<void>;
  claimDueReminders(now?: number, limit?: number): Promise<DueReminderRow[]>;
  listCustomShopItems(guildId: string): Promise<ShopCatalogItem[]>;
  upsertCustomShopItem(guildId: string, item: ShopCatalogItem, createdBy: string): Promise<void>;
  deleteCustomShopItem(guildId: string, key: string): Promise<boolean>;
  clearCustomShopItems(guildId: string, scope: 'avatar' | 'banner' | 'all'): Promise<number>;
  recordVisitedStadium(guildId: string, userId: string, stadiumName: string): Promise<string[]>;
  getVisitedStadiums(guildId: string, userId: string): Promise<string[]>;
  getClaimedRankRewards(guildId: string, userId: string): Promise<Array<{ track: string; tierId: string }>>;
  claimRankRewards(
    guildId: string,
    userId: string,
    grants: Array<{ track: string; tierId: string; rewardBsc: number }>,
    now?: number,
  ): Promise<{ claimed: Array<{ track: string; tierId: string; rewardBsc: number }>; totalBsc: number; cash: number }>;
  escrowMinigameWager(
    guildId: string,
    userA: string,
    userB: string,
    betPerPlayer: number,
    now?: number,
  ): Promise<MinigameWagerEscrowResult>;
  settleMinigameWager(
    guildId: string,
    payouts: Array<{ userId: string; amount: number }>,
    now?: number,
  ): Promise<void>;
  getMinigameStats(guildId: string, userId: string): Promise<MinigameStatsRow | null>;
  recordMinigameOutcomes(guildId: string, updates: MinigameOutcomeUpdate[], now?: number): Promise<void>;
}
