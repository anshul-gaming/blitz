export interface UserEconomy {
  guildId: string;
  userId: string;
  cash: number;
  tokens: number;
  dailyStreak: number;
  lastDailyAt: number;
  lastWeeklyAt: number;
  lastMonthlyAt: number;
  lastGiveAt?: number;
  goalCelebUrl: string | null;
  hattrickCelebUrl: string | null;
  saveCelebUrl: string | null;
}

export type ShopItemKind = 'avatar' | 'banner' | 'celeb' | 'hattrick_celeb' | 'save_celeb';

export interface ShopCatalogItem {
  kind: ShopItemKind;
  key: string;
  name: string;
  priceBsc: number;
  priceTokens?: number;
  description: string;
  assetPath?: string;
}

export interface InventoryItemRecord {
  guildId: string;
  userId: string;
  itemKind: ShopItemKind;
  itemKey: string;
  acquiredAt: number;
}

export type QuestStatType =
  | 'goals'
  | 'assists'
  | 'saves'
  | 'dribbles'
  | 'passes'
  | 'shots'
  | 'possession_won'
  | 'matches'
  | 'wins'
  | 'clean_sheets';

export type QuestCadence = 'daily' | 'weekly';

export interface DailyQuestDef {
  guildId: string;
  questDate: string;
  slotIndex: 1 | 2 | 3 | 4 | 5;
  title: string;
  description: string;
  statType: QuestStatType;
  targetValue: number;
  rewardBsc: number;
}

export interface UserQuestView extends DailyQuestDef {
  progress: number;
  claimed: boolean;
}

export interface PredictionQuestion {
  prompt: string;
  options: string[];
}

export interface PredictionMatchRecord {
  id: number;
  guildId: string;
  title: string;
  status: 'OPEN' | 'CLOSED' | 'RESOLVED';
  questions: PredictionQuestion[];
  correctAnswers: string[] | null;
  createdBy: string;
  createdAt: number;
}

export interface PredictionLeaderboardRow {
  guildId: string;
  userId: string;
  points: number;
  entriesCount: number;
}

export interface FantasySettings {
  guildId: string;
  enabled: boolean;
  maxPlayers: number;
}

export interface FantasyTeamRecord {
  guildId: string;
  userId: string;
  teamName: string;
  rosterIds: string[];
  totalPoints: number;
  updatedAt: number;
}

export interface TopggSettings {
  guildId: string;
  unlocked: boolean;
  rewardBsc: number;
  weekendBonus: boolean;
  voteUrl: string | null;
}

export interface TopggVoteRecord {
  guildId: string;
  userId: string;
  totalVotes: number;
  voteStreak: number;
  lastVoteAt: number;
  reminderOptIn: boolean;
}

export interface GuildFeatureSettings {
  guildId: string;
  fiveVFiveEnabled: boolean;
  earnLimitEnabled: boolean;
  dailyEarnCapBsc: number;
  giveLimitEnabled?: boolean;
  giveLimitAmount?: number;
  lfmRoleId?: string | null;
  lastLfmAt?: number;
  hallOfFameChannelId?: string | null;
}

export interface LfmTriggerResult {
  ok: boolean;
  roleId?: string | null;
  missingRole?: boolean;
  nextAt?: number;
  error?: string;
}

export interface TransferCashResult {
  ok: boolean;
  error?: string;
  nextAt?: number;
  limitBsc?: number;
  senderCash?: number;
  recipientCash?: number;
}

export interface BlacklistEntry {
  guildId: string;
  userId: string;
  reason: string | null;
  addedBy: string;
  addedAt: number;
}

export type ReminderKind = 'daily' | 'weekly' | 'monthly' | 'vote';

export interface DueReminderRow {
  guildId: string;
  userId: string;
  kind: ReminderKind;
}
