import { Pool } from 'pg';
import type { Logger } from 'pino';
import { calculateImpactPoints, getMatchWinnerTeam, getParticipatingPlayerStats } from '../engine/matchStats.js';
import { isCasualBotLobbyMatch, isOfficialTournamentMatch } from '../engine/matchVisibility.js';
import { computeMatchRankDelta } from '../engine/rankSystem.js';
import type { BotImageKey, GifEventKey, MatchState } from '../types/match.js';
import { PostgresAdminStore } from './postgresAdminStore.js';
import { PostgresEconomyStore } from './postgresEconomyStore.js';
import { PostgresProfileStore } from './postgresProfileStore.js';
import { installPgPoolRetry, isTransientPgError } from './pgRetry.js';
import { buildPgPoolConfig, initPostgresSchema } from './postgresSchema.js';
import {
  GLOBAL_SCOPE_ID,
  METRIC_COLUMNS,
  computeMvpUserId,
  toGlobalScope,
  type BotPermission,
  type BotPermissionRecord,
  type CareerStatsRow,
  type IMatchStore,
  type LeaderboardMetric,
  type ProfileField,
  type ProfilePresetKind,
  type TournamentStatsUpdate,
} from './types.js';

export { buildPgPoolConfig } from './postgresSchema.js';

const STATS_SELECT = `
  user_id as "userId", guild_id as "guildId", username,
  matches_played as "matchesPlayed", wins, draws, losses, goals, assists,
  shots_taken as "shotsTaken", successful_dribbles as "successfulDribbles",
  passes_completed as "passesCompleted", possession_won as "possessionWon",
  possession_lost as "possessionLost", saves, interceptions,
  tackles_won as "tacklesWon", fouls_committed as "foulsCommitted",
  fouls_earned as "foulsEarned", impact_points as "impactPoints",
  rank_points as "rankPoints", tournament_rank_points as "tournamentRankPoints", mvps,
  penalties_won as "penaltiesWon", penalties_lost as "penaltiesLost",
  penalty_goals as "penaltyGoals", penalty_saves as "penaltySaves",
  tournament_matches as "tournamentMatches", tournament_goals as "tournamentGoals",
  tournament_assists as "tournamentAssists", tournament_saves as "tournamentSaves"
`;

export class PostgresMatchStore implements IMatchStore {
  private readonly pool: Pool;
  private readonly adminStore: PostgresAdminStore;
  private readonly profileStore: PostgresProfileStore;
  readonly economy: PostgresEconomyStore;

  constructor(databaseUrlOrPool: string | Pool, sslRejectUnauthorized = false, logger?: Logger) {
    this.pool = installPgPoolRetry(
      typeof databaseUrlOrPool === 'string'
        ? new Pool(buildPgPoolConfig(databaseUrlOrPool, sslRejectUnauthorized))
        : databaseUrlOrPool,
    );

    if (typeof (this.pool as unknown as { on?: unknown }).on === 'function') {
      this.pool.on('error', (err) => {
        if (isTransientPgError(err)) {
          logger?.debug({ code: (err as { code?: string }).code }, 'Idle PostgreSQL socket recycled');
          return;
        }
        if (logger) logger.warn({ err }, 'Idle PostgreSQL pool client error');
        else console.warn('Idle PostgreSQL pool client error:', err.message);
      });
    }

    this.adminStore = new PostgresAdminStore(this.pool);
    this.profileStore = new PostgresProfileStore(this.pool);
    this.economy = new PostgresEconomyStore(this.pool);
  }

  async init(): Promise<void> {
    await initPostgresSchema(this.pool);
    // Warm in-memory governance caches so hot paths (blacklist / LFM settings) don't block slash command ACKs.
    await Promise.allSettled([
      this.economy.isBlacklisted(GLOBAL_SCOPE_ID, '__warmup__'),
      this.economy.getGuildSettings(GLOBAL_SCOPE_ID),
      this.economy.getTopggSettings(GLOBAL_SCOPE_ID),
    ]);
  }

  async saveActiveMatch(match: MatchState): Promise<void> {
    await this.pool.query(
      `INSERT INTO active_matches (channel_id, match_id, guild_id, state_json, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, $5)
       ON CONFLICT (channel_id) DO UPDATE SET
         match_id = EXCLUDED.match_id, guild_id = EXCLUDED.guild_id,
         state_json = EXCLUDED.state_json, updated_at = EXCLUDED.updated_at`,
      [match.channelId, match.id, match.guildId, JSON.stringify(match), Date.now()],
    );
  }

  async deleteActiveMatch(channelId: string): Promise<void> {
    await this.pool.query('DELETE FROM active_matches WHERE channel_id = $1', [channelId]);
  }

  async loadAllActiveMatches(): Promise<MatchState[]> {
    const res = await this.pool.query<{ state_json: MatchState | string }>('SELECT state_json FROM active_matches');
    return res.rows.map((r) => (typeof r.state_json === 'string' ? (JSON.parse(r.state_json) as MatchState) : r.state_json));
  }

  async getMatchHistoryById(guildId: string, matchId: string) {
    const res = await this.pool.query(
      `SELECT id, guild_id as "guildId", channel_id as "channelId", team1_name as "team1Name", team2_name as "team2Name",
              team1_score as "team1Score", team2_score as "team2Score", winner_team as "winnerTeam", finished_at as "finishedAt"
       FROM match_history WHERE LOWER(id) = LOWER($1) ORDER BY (guild_id = $2) DESC, finished_at DESC LIMIT 1`,
      [matchId.trim(), guildId],
    );
    const r = res.rows[0];
    return r ? { ...r, finishedAt: Number(r.finishedAt) } : null;
  }

  async getMatchStatsById(guildId: string, matchId: string) {
    const res = await this.pool.query<{ summary_json: string | Record<string, import('../types/match.js').PlayerMatchStats> }>(
      'SELECT summary_json FROM match_history WHERE LOWER(id) = LOWER($1) ORDER BY (guild_id = $2) DESC, finished_at DESC LIMIT 1',
      [matchId.trim(), guildId],
    );
    const raw = res.rows[0]?.summary_json;
    if (!raw) return null;
    return typeof raw === 'string'
      ? (JSON.parse(raw) as Record<string, import('../types/match.js').PlayerMatchStats>)
      : raw;
  }

  async listRecentMatches(_guildId: string, limit = 25) {
    const res = await this.pool.query(
      `SELECT id, guild_id as "guildId", channel_id as "channelId", team1_name as "team1Name", team2_name as "team2Name",
              team1_score as "team1Score", team2_score as "team2Score", winner_team as "winnerTeam", finished_at as "finishedAt"
       FROM match_history ORDER BY finished_at DESC LIMIT $1`,
      [limit],
    );
    return res.rows.map((r) => ({ ...r, finishedAt: Number(r.finishedAt) }));
  }

  async recordCompletedMatch(match: MatchState): Promise<void> {
    const s1 = match.teams[1].score;
    const s2 = match.teams[2].score;
    const winnerTeam: number | null = getMatchWinnerTeam(match);
    const mvpId = computeMvpUserId(match, winnerTeam);
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO match_history (
          id, guild_id, channel_id, team1_name, team2_name,
          team1_score, team2_score, winner_team, turns_played, started_at, finished_at, summary_json
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)
        ON CONFLICT (id) DO UPDATE SET
          team1_score = EXCLUDED.team1_score, team2_score = EXCLUDED.team2_score,
          winner_team = EXCLUDED.winner_team, turns_played = EXCLUDED.turns_played,
          finished_at = EXCLUDED.finished_at, summary_json = EXCLUDED.summary_json`,
        [
          match.id, match.guildId, match.channelId, match.teams[1].name, match.teams[2].name,
          s1, s2, winnerTeam, match.turn, match.startedAt, match.finishedAt ?? Date.now(), JSON.stringify(match.stats),
        ],
      );

      const isTourney = isOfficialTournamentMatch(match);
      const rows = isCasualBotLobbyMatch(match) || Boolean(match.solo1v1)
        ? []
        : getParticipatingPlayerStats(match).filter((s) => !s.userId.startsWith('bot_'));
      if (rows.length > 0) {
        await client.query(
          `INSERT INTO player_career_stats (user_id, guild_id, username)
           SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[])
           ON CONFLICT (user_id, guild_id) DO NOTHING`,
          [rows.map((s) => s.userId), rows.map(() => GLOBAL_SCOPE_ID), rows.map((s) => s.username)],
        );
        const impacts = rows.map((s) => calculateImpactPoints(s));
        const rankDeltas = impacts.map((imp) => computeMatchRankDelta(imp));
        await client.query(
          `UPDATE player_career_stats AS p SET
             username = u.username,
             matches_played = p.matches_played + 1,
             wins = p.wins + u.wins, draws = p.draws + u.draws, losses = p.losses + u.losses,
             goals = p.goals + u.goals, assists = p.assists + u.assists, shots_taken = p.shots_taken + u.shots_taken,
             successful_dribbles = p.successful_dribbles + u.sd, passes_completed = p.passes_completed + u.passes,
             possession_won = p.possession_won + u.pw, possession_lost = p.possession_lost + u.pl,
             saves = p.saves + u.saves, interceptions = p.interceptions + u.ints, tackles_won = p.tackles_won + u.tackles,
             fouls_committed = p.fouls_committed + u.fc, fouls_earned = p.fouls_earned + u.fe,
             impact_points = p.impact_points + u.imp, mvps = p.mvps + u.mvp,
             penalties_won = p.penalties_won + u.pen_w, penalties_lost = p.penalties_lost + u.pen_l,
             penalty_goals = p.penalty_goals + u.pen_g, penalty_saves = p.penalty_saves + u.pen_s,
             tournament_matches = p.tournament_matches + u.t_m, tournament_goals = p.tournament_goals + u.t_g,
             tournament_assists = p.tournament_assists + u.t_a, tournament_saves = p.tournament_saves + u.t_s,
             rank_points = GREATEST(0, p.rank_points + u.r_delta),
             tournament_rank_points = GREATEST(0, p.tournament_rank_points + u.tr_delta)
           FROM UNNEST(
             $1::text[], $2::text[], $3::text[],
             $4::int[], $5::int[], $6::int[], $7::int[], $8::int[], $9::int[],
             $10::int[], $11::int[], $12::int[], $13::int[],
             $14::int[], $15::int[], $16::int[], $17::int[], $18::int[],
             $19::double precision[], $20::int[],
             $21::int[], $22::int[], $23::int[], $24::int[],
             $25::int[], $26::int[], $27::int[], $28::int[],
             $29::int[], $30::int[]
           ) AS u(
             user_id, guild_id, username, wins, draws, losses, goals, assists, shots_taken,
             sd, passes, pw, pl, saves, ints, tackles, fc, fe, imp, mvp,
             pen_w, pen_l, pen_g, pen_s, t_m, t_g, t_a, t_s, r_delta, tr_delta
           )
           WHERE p.user_id = u.user_id AND p.guild_id = u.guild_id`,
          [
            rows.map((s) => s.userId), rows.map(() => GLOBAL_SCOPE_ID), rows.map((s) => s.username),
            rows.map((s) => (winnerTeam === s.team ? 1 : 0)),
            rows.map(() => (winnerTeam === null ? 1 : 0)),
            rows.map((s) => (winnerTeam !== null && winnerTeam !== s.team ? 1 : 0)),
            rows.map((s) => s.goals), rows.map((s) => s.assists), rows.map((s) => s.shotsTaken),
            rows.map((s) => s.successfulDribbles), rows.map((s) => s.passesCompleted),
            rows.map((s) => s.possessionWon), rows.map((s) => s.possessionLost),
            rows.map((s) => s.saves), rows.map((s) => s.interceptions), rows.map((s) => s.tacklesWon),
            rows.map((s) => s.foulsCommitted), rows.map((s) => s.foulsEarned),
            impacts, rows.map((s) => (s.userId === mvpId ? 1 : 0)),
            rows.map((s) => s.penaltiesWon), rows.map((s) => s.penaltiesLost),
            rows.map((s) => s.penaltyGoals), rows.map((s) => s.penaltySaves),
            rows.map(() => (isTourney ? 1 : 0)), rows.map((s) => (isTourney ? s.goals : 0)),
            rows.map((s) => (isTourney ? s.assists : 0)), rows.map((s) => (isTourney ? s.saves : 0)),
            rankDeltas, rankDeltas.map((d) => (isTourney ? d : 0)),
          ],
        );
      }

      await client.query('DELETE FROM active_matches WHERE channel_id = $1', [match.channelId]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async getPlayerStats(guildId: string, userId: string): Promise<CareerStatsRow | null> {
    const res = await this.pool.query<CareerStatsRow>(
      `SELECT ${STATS_SELECT} FROM player_career_stats WHERE guild_id = $1 AND user_id = $2`,
      [toGlobalScope(guildId), userId],
    );
    return res.rows[0] ?? null;
  }

  async getLeaderboard(guildId: string, metric: LeaderboardMetric = 'goals', limit = 10): Promise<CareerStatsRow[]> {
    const col = METRIC_COLUMNS[metric];
    const res = await this.pool.query<CareerStatsRow>(
      `SELECT ${STATS_SELECT} FROM player_career_stats WHERE guild_id = $1 ORDER BY ${col} DESC, wins DESC, goals DESC LIMIT $2`,
      [toGlobalScope(guildId), limit],
    );
    return res.rows;
  }

  setGif(g: string, k: GifEventKey, u: string, by: string) { return this.adminStore.setGif(g, k, u, by); }
  deleteGif(g: string, k: GifEventKey) { return this.adminStore.deleteGif(g, k); }
  getGif(g: string, k: GifEventKey) { return this.adminStore.getGif(g, k); }
  listGifs(g: string) { return this.adminStore.listGifs(g); }
  setImage(g: string, k: BotImageKey, u: string, by: string) { return this.adminStore.setImage(g, k, u, by); }
  deleteImage(g: string, k: BotImageKey) { return this.adminStore.deleteImage(g, k); }
  getImage(g: string, k: BotImageKey) { return this.adminStore.getImage(g, k); }
  listImages(g: string) { return this.adminStore.listImages(g); }
  getBotSetting(k: string) { return this.adminStore.getBotSetting(k); }
  setBotSetting(k: string, v: string | null, by: string) { return this.adminStore.setBotSetting(k, v, by); }
  getStorageSummary() { return this.adminStore.getStorageSummary(); }
  addBotAdmin(g: string, u: string, by: string) { return this.adminStore.addBotAdmin(g, u, by); }
  removeBotAdmin(g: string, u: string) { return this.adminStore.removeBotAdmin(g, u); }
  listBotAdmins(g: string) { return this.adminStore.listBotAdmins(g); }
  isBotAdmin(g: string, u: string) { return this.adminStore.isBotAdmin(g, u); }
  getUserPermissions(g: string, u: string): Promise<BotPermission[]> { return this.adminStore.getUserPermissions(g, u); }
  setUserPermissions(g: string, u: string, p: BotPermission[], by: string) { return this.adminStore.setUserPermissions(g, u, p, by); }
  listUserPermissions(g: string): Promise<BotPermissionRecord[]> { return this.adminStore.listUserPermissions(g); }
  clearAllUserPermissions(g: string): Promise<number> { return this.adminStore.clearAllUserPermissions(g); }
  listTournaments(g: string): Promise<string[]> { return this.adminStore.listTournaments(g); }
  addTournament(g: string, n: string, by: string) { return this.adminStore.addTournament(g, n, by); }
  removeTournament(g: string, n: string) { return this.adminStore.removeTournament(g, n); }
  getProfile(g: string, u: string) { return this.profileStore.getProfile(g, u); }
  setProfileField(g: string, u: string, f: ProfileField, v: string | null) { return this.profileStore.setProfileField(g, u, f, v); }
  addProfilePreset(g: string, k: ProfilePresetKind, n: string, u: string, by: string) { return this.profileStore.addProfilePreset(g, k, n, u, by); }
  removeProfilePreset(g: string, k: ProfilePresetKind, n: string) { return this.profileStore.removeProfilePreset(g, k, n); }
  listProfilePresets(g: string, k?: ProfilePresetKind) { return this.profileStore.listProfilePresets(g, k); }
  getProfilePreset(g: string, k: ProfilePresetKind, n: string) { return this.profileStore.getProfilePreset(g, k, n); }
  async adjustTournamentStats(
    guildId: string,
    userId: string,
    username: string,
    u: TournamentStatsUpdate,
  ): Promise<void> {
    const m = u.matches ?? 0;
    const setSql = u.overwrite
      ? 'tournament_goals = EXCLUDED.tournament_goals, tournament_assists = EXCLUDED.tournament_assists, tournament_saves = EXCLUDED.tournament_saves, tournament_matches = EXCLUDED.tournament_matches'
      : 'tournament_goals = GREATEST(0, player_career_stats.tournament_goals + EXCLUDED.tournament_goals), tournament_assists = GREATEST(0, player_career_stats.tournament_assists + EXCLUDED.tournament_assists), tournament_saves = GREATEST(0, player_career_stats.tournament_saves + EXCLUDED.tournament_saves), tournament_matches = GREATEST(0, player_career_stats.tournament_matches + EXCLUDED.tournament_matches)';
    await this.pool.query(
      `INSERT INTO player_career_stats (user_id, guild_id, username, tournament_matches, tournament_goals, tournament_assists, tournament_saves)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (user_id, guild_id) DO UPDATE SET username = EXCLUDED.username, ${setSql}`,
      [userId, toGlobalScope(guildId), username, Math.max(0, m), Math.max(0, u.goals), Math.max(0, u.assists), Math.max(0, u.saves)],
    );
  }
  async close(): Promise<void> { await this.pool.end(); }
}
