import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { calculateImpactPoints, getMatchWinnerTeam, getParticipatingPlayerStats } from '../engine/matchStats.js';
import { isCasualBotLobbyMatch, isOfficialTournamentMatch } from '../engine/matchVisibility.js';
import { computeMatchRankDelta } from '../engine/rankSystem.js';
import type { BotImageKey, GifEventKey, MatchState } from '../types/match.js';
import { ECONOMY_TABLES_DDL } from './economySchema.js';
import { migrateSqliteToGlobal } from './globalMigration.js';
import { SqliteAdminStore } from './sqliteAdminStore.js';
import { SqliteEconomyStore } from './sqliteEconomyStore.js';
import { SqliteProfileStore } from './sqliteProfileStore.js';
import type { BotPermission, BotPermissionRecord, CareerStatsRow, IMatchStore, LeaderboardMetric, ProfileField, ProfilePresetKind, TournamentStatsUpdate } from './types.js';
import {
  GLOBAL_SCOPE_ID,
  METRIC_COLUMNS,
  computeMvpUserId,
  toGlobalScope,
} from './types.js';

const STATS_SELECT = `
  user_id as userId, guild_id as guildId, username,
  matches_played as matchesPlayed, wins, draws, losses, goals, assists,
  shots_taken as shotsTaken, successful_dribbles as successfulDribbles,
  passes_completed as passesCompleted, possession_won as possessionWon,
  possession_lost as possessionLost, saves, interceptions,
  tackles_won as tacklesWon, fouls_committed as foulsCommitted,
  fouls_earned as foulsEarned, impact_points as impactPoints,
  rank_points as rankPoints, tournament_rank_points as tournamentRankPoints, mvps,
  penalties_won as penaltiesWon, penalties_lost as penaltiesLost,
  penalty_goals as penaltyGoals, penalty_saves as penaltySaves,
  tournament_matches as tournamentMatches, tournament_goals as tournamentGoals,
  tournament_assists as tournamentAssists, tournament_saves as tournamentSaves
`;

export class SqliteMatchStore implements IMatchStore {
  private readonly db: DatabaseSync;
  private readonly adminStore: SqliteAdminStore;
  private readonly profileStore: SqliteProfileStore;
  readonly economy: SqliteEconomyStore;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.adminStore = new SqliteAdminStore(this.db);
    this.profileStore = new SqliteProfileStore(this.db);
    this.economy = new SqliteEconomyStore(this.db);
  }

  async init(): Promise<void> {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS active_matches (
        channel_id TEXT PRIMARY KEY, match_id TEXT NOT NULL, guild_id TEXT NOT NULL,
        state_json TEXT NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS match_history (
        id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL,
        team1_name TEXT NOT NULL, team2_name TEXT NOT NULL, team1_score INTEGER NOT NULL,
        team2_score INTEGER NOT NULL, winner_team INTEGER, turns_played INTEGER NOT NULL,
        started_at INTEGER, finished_at INTEGER NOT NULL, summary_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS player_career_stats (
        user_id TEXT NOT NULL, guild_id TEXT NOT NULL, username TEXT NOT NULL,
        matches_played INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0,
        draws INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0,
        goals INTEGER NOT NULL DEFAULT 0, assists INTEGER NOT NULL DEFAULT 0,
        shots_taken INTEGER NOT NULL DEFAULT 0, successful_dribbles INTEGER NOT NULL DEFAULT 0,
        passes_completed INTEGER NOT NULL DEFAULT 0, possession_won INTEGER NOT NULL DEFAULT 0,
        possession_lost INTEGER NOT NULL DEFAULT 0, saves INTEGER NOT NULL DEFAULT 0,
        interceptions INTEGER NOT NULL DEFAULT 0, tackles_won INTEGER NOT NULL DEFAULT 0,
        fouls_committed INTEGER NOT NULL DEFAULT 0, fouls_earned INTEGER NOT NULL DEFAULT 0,
        impact_points REAL NOT NULL DEFAULT 0, rank_points INTEGER NOT NULL DEFAULT 0,
        tournament_rank_points INTEGER NOT NULL DEFAULT 0, mvps INTEGER NOT NULL DEFAULT 0,
        penalties_won INTEGER NOT NULL DEFAULT 0, penalties_lost INTEGER NOT NULL DEFAULT 0,
        penalty_goals INTEGER NOT NULL DEFAULT 0, penalty_saves INTEGER NOT NULL DEFAULT 0,
        tournament_matches INTEGER NOT NULL DEFAULT 0, tournament_goals INTEGER NOT NULL DEFAULT 0,
        tournament_assists INTEGER NOT NULL DEFAULT 0, tournament_saves INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, guild_id)
      );
      CREATE TABLE IF NOT EXISTS bot_gifs (
        guild_id TEXT NOT NULL, event_key TEXT NOT NULL, url TEXT NOT NULL,
        updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (guild_id, event_key)
      );
      CREATE TABLE IF NOT EXISTS bot_admins (
        guild_id TEXT NOT NULL, user_id TEXT NOT NULL, added_by TEXT NOT NULL,
        added_at INTEGER NOT NULL, PRIMARY KEY (guild_id, user_id)
      );
      CREATE TABLE IF NOT EXISTS bot_permissions (
        guild_id TEXT NOT NULL, user_id TEXT NOT NULL, permissions_json TEXT NOT NULL,
        updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (guild_id, user_id)
      );
      CREATE TABLE IF NOT EXISTS server_tournaments (
        guild_id TEXT NOT NULL, name_key TEXT NOT NULL, name TEXT NOT NULL,
        created_by TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (guild_id, name_key)
      );
      CREATE TABLE IF NOT EXISTS player_profiles (
        user_id TEXT NOT NULL, guild_id TEXT NOT NULL, bio TEXT, avatar_url TEXT,
        banner_url TEXT, profile_design TEXT NOT NULL DEFAULT 'legacy',
        match_design TEXT NOT NULL DEFAULT 'legacy',
        view_mode TEXT NOT NULL DEFAULT 'pc',
        badge_limit INTEGER NOT NULL DEFAULT 5,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, guild_id)
      );
      CREATE TABLE IF NOT EXISTS profile_presets (
        guild_id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, url TEXT NOT NULL,
        added_by TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (guild_id, kind, name)
      );
    `);

    const cols = new Set((this.db.prepare('PRAGMA table_info(player_career_stats)').all() as Array<{ name: string }>).map((c) => c.name));
    for (const c of [
      'successful_dribbles', 'passes_completed', 'possession_won', 'possession_lost',
      'fouls_earned', 'mvps', 'penalties_won', 'penalties_lost', 'penalty_goals', 'penalty_saves',
      'tournament_matches', 'tournament_goals', 'tournament_assists', 'tournament_saves',
    ]) {
      if (!cols.has(c)) this.db.exec(`ALTER TABLE player_career_stats ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 0`);
    }
    if (!cols.has('impact_points')) this.db.exec('ALTER TABLE player_career_stats ADD COLUMN impact_points REAL NOT NULL DEFAULT 0');
    if (!cols.has('rank_points')) {
      this.db.exec('ALTER TABLE player_career_stats ADD COLUMN rank_points INTEGER NOT NULL DEFAULT 0');
      this.db.exec('UPDATE player_career_stats SET rank_points = MAX(0, CAST(ROUND(impact_points / 10.0) AS INTEGER)) WHERE impact_points > 0');
    }
    if (!cols.has('tournament_rank_points')) this.db.exec('ALTER TABLE player_career_stats ADD COLUMN tournament_rank_points INTEGER NOT NULL DEFAULT 0');

    const pCols = new Set((this.db.prepare('PRAGMA table_info(player_profiles)').all() as Array<{ name: string }>).map((c) => c.name));
    if (!pCols.has('profile_design')) this.db.exec("ALTER TABLE player_profiles ADD COLUMN profile_design TEXT NOT NULL DEFAULT 'legacy'");
    if (!pCols.has('match_design')) this.db.exec("ALTER TABLE player_profiles ADD COLUMN match_design TEXT NOT NULL DEFAULT 'legacy'");
    if (!pCols.has('view_mode')) this.db.exec("ALTER TABLE player_profiles ADD COLUMN view_mode TEXT NOT NULL DEFAULT 'pc'");
    if (!pCols.has('badge_limit')) this.db.exec('ALTER TABLE player_profiles ADD COLUMN badge_limit INTEGER NOT NULL DEFAULT 5');
    this.db.exec(ECONOMY_TABLES_DDL);
    const ueCols = new Set((this.db.prepare('PRAGMA table_info(user_economy)').all() as Array<{ name: string }>).map((c) => c.name));
    if (!ueCols.has('last_give_at')) this.db.exec('ALTER TABLE user_economy ADD COLUMN last_give_at INTEGER NOT NULL DEFAULT 0');
    const gsCols = new Set((this.db.prepare('PRAGMA table_info(guild_feature_settings)').all() as Array<{ name: string }>).map((c) => c.name));
    if (!gsCols.has('give_limit_enabled')) this.db.exec('ALTER TABLE guild_feature_settings ADD COLUMN give_limit_enabled INTEGER NOT NULL DEFAULT 1');
    if (!gsCols.has('give_limit_amount')) this.db.exec('ALTER TABLE guild_feature_settings ADD COLUMN give_limit_amount INTEGER NOT NULL DEFAULT 30000');
    if (!gsCols.has('lfm_role_id')) this.db.exec('ALTER TABLE guild_feature_settings ADD COLUMN lfm_role_id TEXT');
    if (!gsCols.has('last_lfm_at')) this.db.exec('ALTER TABLE guild_feature_settings ADD COLUMN last_lfm_at INTEGER NOT NULL DEFAULT 0');
    if (!gsCols.has('hall_of_fame_channel_id')) this.db.exec('ALTER TABLE guild_feature_settings ADD COLUMN hall_of_fame_channel_id TEXT');
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_player_career_stats_guild ON player_career_stats (guild_id);
      CREATE INDEX IF NOT EXISTS idx_match_history_guild_fin ON match_history (guild_id, finished_at DESC);
    `);
    await migrateSqliteToGlobal(this.db);
  }

  async saveActiveMatch(match: MatchState): Promise<void> {
    this.db
      .prepare(`INSERT INTO active_matches (channel_id, match_id, guild_id, state_json, updated_at) VALUES (?,?,?,?,?)
        ON CONFLICT(channel_id) DO UPDATE SET match_id=excluded.match_id, guild_id=excluded.guild_id, state_json=excluded.state_json, updated_at=excluded.updated_at`)
      .run(match.channelId, match.id, match.guildId, JSON.stringify(match), Date.now());
  }

  async deleteActiveMatch(channelId: string): Promise<void> {
    this.db.prepare('DELETE FROM active_matches WHERE channel_id = ?').run(channelId);
  }

  async loadAllActiveMatches(): Promise<MatchState[]> {
    const rows = this.db.prepare('SELECT state_json FROM active_matches').all() as Array<{ state_json: string }>;
    return rows.map((r) => JSON.parse(r.state_json) as MatchState);
  }

  async getMatchHistoryById(guildId: string, matchId: string) {
    const row = this.db
      .prepare(
        `SELECT id, guild_id as guildId, channel_id as channelId, team1_name as team1Name, team2_name as team2Name,
                team1_score as team1Score, team2_score as team2Score, winner_team as winnerTeam, finished_at as finishedAt
         FROM match_history WHERE LOWER(id) = LOWER(?) ORDER BY (guild_id = ?) DESC, finished_at DESC LIMIT 1`,
      )
      .get(matchId.trim(), guildId) as import('../types/twoLeg.js').MatchHistoryRecord | undefined;
    return row ?? null;
  }

  async getMatchStatsById(guildId: string, matchId: string) {
    const row = this.db
      .prepare('SELECT summary_json FROM match_history WHERE LOWER(id) = LOWER(?) ORDER BY (guild_id = ?) DESC, finished_at DESC LIMIT 1')
      .get(matchId.trim(), guildId) as { summary_json: string } | undefined;
    return row?.summary_json ? (JSON.parse(row.summary_json) as Record<string, import('../types/match.js').PlayerMatchStats>) : null;
  }

  async listRecentMatches(_guildId: string, limit = 25) {
    return this.db
      .prepare(
        `SELECT id, guild_id as guildId, channel_id as channelId, team1_name as team1Name, team2_name as team2Name,
                team1_score as team1Score, team2_score as team2Score, winner_team as winnerTeam, finished_at as finishedAt
         FROM match_history ORDER BY finished_at DESC LIMIT ?`,
      )
      .all(limit) as unknown as import('../types/twoLeg.js').MatchHistoryRecord[];
  }

  async recordCompletedMatch(match: MatchState): Promise<void> {
    const s1 = match.teams[1].score;
    const s2 = match.teams[2].score;
    const winnerTeam: number | null = getMatchWinnerTeam(match);
    const mvpId = computeMvpUserId(match, winnerTeam);
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(`INSERT OR REPLACE INTO match_history (id, guild_id, channel_id, team1_name, team2_name, team1_score, team2_score, winner_team, turns_played, started_at, finished_at, summary_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(match.id, match.guildId, match.channelId, match.teams[1].name, match.teams[2].name, s1, s2, winnerTeam, match.turn, match.startedAt, match.finishedAt ?? Date.now(), JSON.stringify(match.stats));

      if (!isCasualBotLobbyMatch(match) && !match.solo1v1) {
        const ensure = this.db.prepare('INSERT OR IGNORE INTO player_career_stats (user_id, guild_id, username) VALUES (?,?,?)');
        const update = this.db.prepare(`
          UPDATE player_career_stats SET
            username=?, matches_played=matches_played+1, wins=wins+?, draws=draws+?, losses=losses+?,
            goals=goals+?, assists=assists+?, shots_taken=shots_taken+?,
            successful_dribbles=successful_dribbles+?, passes_completed=passes_completed+?,
            possession_won=possession_won+?, possession_lost=possession_lost+?,
            saves=saves+?, interceptions=interceptions+?, tackles_won=tackles_won+?,
            fouls_committed=fouls_committed+?, fouls_earned=fouls_earned+?, impact_points=impact_points+?, mvps=mvps+?,
            penalties_won=penalties_won+?, penalties_lost=penalties_lost+?,
            penalty_goals=penalty_goals+?, penalty_saves=penalty_saves+?,
            tournament_matches=tournament_matches+?, tournament_goals=tournament_goals+?,
            tournament_assists=tournament_assists+?, tournament_saves=tournament_saves+?,
            rank_points=MAX(0, rank_points+?), tournament_rank_points=MAX(0, tournament_rank_points+?)
          WHERE user_id=? AND guild_id=?
        `);
        const isTourney = isOfficialTournamentMatch(match);
        for (const s of getParticipatingPlayerStats(match)) {
          if (s.userId.startsWith('bot_')) continue;
          const impact = calculateImpactPoints(s);
          const delta = computeMatchRankDelta(impact);
          ensure.run(s.userId, GLOBAL_SCOPE_ID, s.username);
          update.run(
            s.username, winnerTeam === s.team ? 1 : 0, winnerTeam === null ? 1 : 0, winnerTeam !== null && winnerTeam !== s.team ? 1 : 0,
            s.goals, s.assists, s.shotsTaken, s.successfulDribbles, s.passesCompleted,
            s.possessionWon, s.possessionLost, s.saves, s.interceptions, s.tacklesWon,
            s.foulsCommitted, s.foulsEarned, impact, s.userId === mvpId ? 1 : 0,
            s.penaltiesWon, s.penaltiesLost, s.penaltyGoals, s.penaltySaves,
            isTourney ? 1 : 0, isTourney ? s.goals : 0, isTourney ? s.assists : 0, isTourney ? s.saves : 0,
            delta, isTourney ? delta : 0,
            s.userId, GLOBAL_SCOPE_ID,
          );
        }
      }
      this.db.prepare('DELETE FROM active_matches WHERE channel_id = ?').run(match.channelId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  async getPlayerStats(guildId: string, userId: string): Promise<CareerStatsRow | null> {
    return (this.db.prepare(`SELECT ${STATS_SELECT} FROM player_career_stats WHERE guild_id=? AND user_id=?`).get(toGlobalScope(guildId), userId) as CareerStatsRow | undefined) ?? null;
  }

  async getLeaderboard(guildId: string, metric: LeaderboardMetric = 'goals', limit = 10): Promise<CareerStatsRow[]> {
    const col = METRIC_COLUMNS[metric];
    return this.db.prepare(`SELECT ${STATS_SELECT} FROM player_career_stats WHERE guild_id=? ORDER BY ${col} DESC, wins DESC, goals DESC LIMIT ?`).all(toGlobalScope(guildId), limit) as unknown as CareerStatsRow[];
  }

  async setGif(g: string, k: GifEventKey, u: string, by: string) { this.adminStore.setGif(g, k, u, by); }
  async deleteGif(g: string, k: GifEventKey) { return this.adminStore.deleteGif(g, k); }
  async getGif(g: string, k: GifEventKey) { return this.adminStore.getGif(g, k); }
  async listGifs(g: string) { return this.adminStore.listGifs(g); }
  async setImage(g: string, k: BotImageKey, u: string, by: string) { this.adminStore.setImage(g, k, u, by); }
  async deleteImage(g: string, k: BotImageKey) { return this.adminStore.deleteImage(g, k); }
  async getImage(g: string, k: BotImageKey) { return this.adminStore.getImage(g, k); }
  async listImages(g: string) { return this.adminStore.listImages(g); }
  async getBotSetting(k: string) { return this.adminStore.getBotSetting(k); }
  async setBotSetting(k: string, v: string | null, by: string) { this.adminStore.setBotSetting(k, v, by); }
  async getStorageSummary() { return this.adminStore.getStorageSummary(); }
  async addBotAdmin(g: string, u: string, by: string) { this.adminStore.addBotAdmin(g, u, by); }
  async removeBotAdmin(g: string, u: string) { return this.adminStore.removeBotAdmin(g, u); }
  async listBotAdmins(g: string) { return this.adminStore.listBotAdmins(g); }
  async isBotAdmin(g: string, u: string) { return this.adminStore.isBotAdmin(g, u); }
  async getUserPermissions(g: string, u: string): Promise<BotPermission[]> { return this.adminStore.getUserPermissions(g, u); }
  async setUserPermissions(g: string, u: string, p: BotPermission[], by: string) { this.adminStore.setUserPermissions(g, u, p, by); }
  async listUserPermissions(g: string): Promise<BotPermissionRecord[]> { return this.adminStore.listUserPermissions(g); }
  async clearAllUserPermissions(g: string): Promise<number> { return this.adminStore.clearAllUserPermissions(g); }
  async listTournaments(g: string): Promise<string[]> { return this.adminStore.listTournaments(g); }
  async addTournament(g: string, n: string, by: string) { return this.adminStore.addTournament(g, n, by); }
  async removeTournament(g: string, n: string) { return this.adminStore.removeTournament(g, n); }
  async getProfile(g: string, u: string) { return this.profileStore.getProfile(g, u); }
  async setProfileField(g: string, u: string, f: ProfileField, v: string | null) { this.profileStore.setProfileField(g, u, f, v); }
  async addProfilePreset(g: string, k: ProfilePresetKind, n: string, u: string, by: string) { this.profileStore.addProfilePreset(g, k, n, u, by); }
  async removeProfilePreset(g: string, k: ProfilePresetKind, n: string) { return this.profileStore.removeProfilePreset(g, k, n); }
  async listProfilePresets(g: string, k?: ProfilePresetKind) { return this.profileStore.listProfilePresets(g, k); }
  async getProfilePreset(g: string, k: ProfilePresetKind, n: string) { return this.profileStore.getProfilePreset(g, k, n); }
  async adjustTournamentStats(guildId: string, userId: string, username: string, u: TournamentStatsUpdate) {
    const m = u.matches ?? 0;
    const setSql = u.overwrite
      ? 'tournament_goals=excluded.tournament_goals, tournament_assists=excluded.tournament_assists, tournament_saves=excluded.tournament_saves, tournament_matches=excluded.tournament_matches'
      : 'tournament_goals=MAX(0,tournament_goals+excluded.tournament_goals), tournament_assists=MAX(0,tournament_assists+excluded.tournament_assists), tournament_saves=MAX(0,tournament_saves+excluded.tournament_saves), tournament_matches=MAX(0,tournament_matches+excluded.tournament_matches)';
    this.db
      .prepare(`INSERT INTO player_career_stats (user_id, guild_id, username, tournament_matches, tournament_goals, tournament_assists, tournament_saves) VALUES (?,?,?,?,?,?,?) ON CONFLICT(user_id, guild_id) DO UPDATE SET username=excluded.username, ${setSql}`)
      .run(userId, toGlobalScope(guildId), username, Math.max(0, m), Math.max(0, u.goals), Math.max(0, u.assists), Math.max(0, u.saves));
  }
  async close(): Promise<void> { this.db.close(); }
}
