import { computeMatchMvp } from '../engine/matchStats.js';
import type { BotImageKey, DesignTheme, GifEventKey, MatchState, ViewMode } from '../types/match.js';
import type { MatchHistoryRecord } from '../types/twoLeg.js';
export type { MatchHistoryRecord };
import type { IEconomyStore } from './economyTypes.js';

export const GLOBAL_SCOPE_ID = '__global__';
export function toGlobalScope(_guildId?: string): string {
  return GLOBAL_SCOPE_ID;
}

export type LeaderboardMetric =
  | 'impact'
  | 'rank_points'
  | 'tournament_rank_points'
  | 'matches_played'
  | 'goals'
  | 'assists'
  | 'saves'
  | 'wins'
  | 'interceptions'
  | 'tackles_won'
  | 'mvps'
  | 'tournament_goals'
  | 'tournament_assists'
  | 'tournament_saves';

export interface CareerStatsRow {
  userId: string;
  guildId: string;
  username: string;
  matchesPlayed: number;
  wins: number;
  draws: number;
  losses: number;
  goals: number;
  assists: number;
  shotsTaken: number;
  successfulDribbles: number;
  passesCompleted: number;
  possessionWon: number;
  possessionLost: number;
  saves: number;
  interceptions: number;
  tacklesWon: number;
  foulsCommitted: number;
  foulsEarned: number;
  impactPoints: number;
  rankPoints?: number;
  tournamentRankPoints?: number;
  mvps: number;
  penaltiesWon: number;
  penaltiesLost: number;
  penaltyGoals: number;
  penaltySaves: number;
  tournamentMatches: number;
  tournamentGoals: number;
  tournamentAssists: number;
  tournamentSaves: number;
}

export interface TournamentStatsUpdate {
  goals: number;
  assists: number;
  saves: number;
  matches?: number;
  overwrite?: boolean;
}

export type ProfileField =
  | 'bio'
  | 'avatar'
  | 'banner'
  | 'profile_design'
  | 'match_design'
  | 'view_mode'
  | 'badge_limit';

export interface PlayerProfileData {
  userId: string;
  guildId: string;
  bio: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
  profileDesign: DesignTheme;
  matchDesign: DesignTheme;
  viewMode: ViewMode;
  badgeLimit: number;
}

export type ProfilePresetKind = 'avatar' | 'banner';

export function normalizeTournamentName(raw: string): { key: string; name: string } {
  const name = raw.trim().replace(/\s+/g, ' ');
  return { key: name.toLowerCase(), name };
}

export type BotPermission = 'coins' | 'shop' | 'gifs' | 'images' | 'blacklist' | 'community' | 'moderation' | 'fillbots' | 'limit' | 'gift';

export const ALL_BOT_PERMISSIONS: readonly BotPermission[] = [
  'coins',
  'shop',
  'gifs',
  'images',
  'blacklist',
  'community',
  'moderation',
  'fillbots',
  'limit',
  'gift',
];

export function normalizeBotPermissions(raw: unknown): BotPermission[] {
  let arr: unknown[] = [];
  if (Array.isArray(raw)) arr = raw;
  else if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) arr = parsed;
    } catch { /* ignore invalid json */ }
  }
  const allowed = new Set<BotPermission>();
  for (const v of arr) {
    if (typeof v === 'string' && (ALL_BOT_PERMISSIONS as readonly string[]).includes(v)) {
      allowed.add(v as BotPermission);
    }
  }
  return ALL_BOT_PERMISSIONS.filter((p) => allowed.has(p));
}

export interface BotPermissionRecord {
  guildId: string;
  userId: string;
  permissions: BotPermission[];
  updatedBy: string;
  updatedAt: number;
}

export interface ProfilePreset {
  guildId: string;
  kind: ProfilePresetKind;
  name: string;
  url: string;
}

export const METRIC_COLUMNS: Record<LeaderboardMetric, string> = {
  impact: 'impact_points',
  rank_points: 'rank_points',
  tournament_rank_points: 'tournament_rank_points',
  matches_played: 'matches_played',
  goals: 'goals',
  assists: 'assists',
  saves: 'saves',
  wins: 'wins',
  interceptions: 'interceptions',
  tackles_won: 'tackles_won',
  mvps: 'mvps',
  tournament_goals: 'tournament_goals',
  tournament_assists: 'tournament_assists',
  tournament_saves: 'tournament_saves',
};

export function computeMvpUserId(match: MatchState, _winnerTeam: number | null): string | null {
  return computeMatchMvp(match)?.stats.userId ?? null;
}

export interface StorageSummary {
  backend: 'postgres' | 'sqlite';
  players: number;
  economyAccounts: number;
  matchesRecorded: number;
  activeMatches: number;
  tournaments: number;
}

export interface IMatchStore {
  readonly economy: IEconomyStore;
  init(): Promise<void>;
  saveActiveMatch(match: MatchState): Promise<void>;
  deleteActiveMatch(channelId: string): Promise<void>;
  loadAllActiveMatches(): Promise<MatchState[]>;
  getMatchHistoryById(guildId: string, matchId: string): Promise<MatchHistoryRecord | null>;
  getMatchStatsById?(guildId: string, matchId: string): Promise<Record<string, import('../types/match.js').PlayerMatchStats> | null>;
  listRecentMatches(guildId: string, limit?: number): Promise<MatchHistoryRecord[]>;
  recordCompletedMatch(match: MatchState): Promise<void>;
  getPlayerStats(guildId: string, userId: string): Promise<CareerStatsRow | null>;
  getLeaderboard(guildId: string, metric?: LeaderboardMetric, limit?: number): Promise<CareerStatsRow[]>;
  setGif(guildId: string, eventKey: GifEventKey, url: string, updatedBy: string): Promise<void>;
  deleteGif(guildId: string, eventKey: GifEventKey): Promise<boolean>;
  getGif(guildId: string, eventKey: GifEventKey): Promise<string | null>;
  listGifs(guildId: string): Promise<Record<string, string>>;
  setImage(guildId: string, imageKey: BotImageKey, url: string, updatedBy: string): Promise<void>;
  deleteImage(guildId: string, imageKey: BotImageKey): Promise<boolean>;
  getImage(guildId: string, imageKey: BotImageKey): Promise<string | null>;
  listImages(guildId: string): Promise<Record<string, string>>;
  getBotSetting?(key: string): Promise<string | null>;
  setBotSetting?(key: string, value: string | null, updatedBy: string): Promise<void>;
  getStorageSummary?(): Promise<StorageSummary>;
  addBotAdmin(guildId: string, userId: string, addedBy: string): Promise<void>;
  removeBotAdmin(guildId: string, userId: string): Promise<boolean>;
  listBotAdmins(guildId: string): Promise<string[]>;
  isBotAdmin(guildId: string, userId: string): Promise<boolean>;
  getUserPermissions(guildId: string, userId: string): Promise<BotPermission[]>;
  setUserPermissions(guildId: string, userId: string, permissions: BotPermission[], updatedBy: string): Promise<void>;
  listUserPermissions(guildId: string): Promise<BotPermissionRecord[]>;
  clearAllUserPermissions(guildId: string): Promise<number>;
  listTournaments(guildId: string): Promise<string[]>;
  addTournament(guildId: string, name: string, addedBy: string): Promise<{ ok: boolean; name: string; error?: string }>;
  removeTournament(guildId: string, name: string): Promise<boolean>;
  getProfile(guildId: string, userId: string): Promise<PlayerProfileData>;
  setProfileField(guildId: string, userId: string, field: ProfileField, value: string | null): Promise<void>;
  addProfilePreset(guildId: string, kind: ProfilePresetKind, name: string, url: string, addedBy: string): Promise<void>;
  removeProfilePreset(guildId: string, kind: ProfilePresetKind, name: string): Promise<boolean>;
  listProfilePresets(guildId: string, kind?: ProfilePresetKind): Promise<ProfilePreset[]>;
  getProfilePreset(guildId: string, kind: ProfilePresetKind, name: string): Promise<ProfilePreset | null>;
  adjustTournamentStats(guildId: string, userId: string, username: string, update: TournamentStatsUpdate): Promise<void>;
  close(): Promise<void>;
}
