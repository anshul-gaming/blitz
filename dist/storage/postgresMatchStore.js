import { Pool } from 'pg';
import { calculateImpactPoints, getMatchWinnerTeam, getParticipatingPlayerStats } from '../engine/matchStats.js';
import { isOfficialTournamentMatch } from '../engine/matchVisibility.js';
import { PostgresAdminStore } from './postgresAdminStore.js';
import { PostgresEconomyStore } from './postgresEconomyStore.js';
import { PostgresProfileStore } from './postgresProfileStore.js';
import { buildPgPoolConfig, initPostgresSchema } from './postgresSchema.js';
import { METRIC_COLUMNS, computeMvpUserId, } from './types.js';
export { buildPgPoolConfig } from './postgresSchema.js';
const STATS_SELECT = `
  user_id as "userId", guild_id as "guildId", username,
  matches_played as "matchesPlayed", wins, draws, losses, goals, assists,
  shots_taken as "shotsTaken", successful_dribbles as "successfulDribbles",
  passes_completed as "passesCompleted", possession_won as "possessionWon",
  possession_lost as "possessionLost", saves, interceptions,
  tackles_won as "tacklesWon", fouls_committed as "foulsCommitted",
  fouls_earned as "foulsEarned", impact_points as "impactPoints", mvps,
  penalties_won as "penaltiesWon", penalties_lost as "penaltiesLost",
  penalty_goals as "penaltyGoals", penalty_saves as "penaltySaves",
  tournament_matches as "tournamentMatches", tournament_goals as "tournamentGoals",
  tournament_assists as "tournamentAssists", tournament_saves as "tournamentSaves"
`;
export class PostgresMatchStore {
    pool;
    adminStore;
    profileStore;
    economy;
    constructor(databaseUrlOrPool, sslRejectUnauthorized = false, logger) {
        this.pool =
            typeof databaseUrlOrPool === 'string'
                ? new Pool(buildPgPoolConfig(databaseUrlOrPool, sslRejectUnauthorized))
                : databaseUrlOrPool;
        if (typeof this.pool.on === 'function') {
            this.pool.on('error', (err) => {
                if (logger)
                    logger.warn({ err }, 'Idle PostgreSQL pool client error');
                else
                    console.warn('Idle PostgreSQL pool client error:', err.message);
            });
        }
        this.adminStore = new PostgresAdminStore(this.pool);
        this.profileStore = new PostgresProfileStore(this.pool);
        this.economy = new PostgresEconomyStore(this.pool);
    }
    async init() {
        await initPostgresSchema(this.pool);
    }
    async saveActiveMatch(match) {
        await this.pool.query(`INSERT INTO active_matches (channel_id, match_id, guild_id, state_json, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, $5)
       ON CONFLICT (channel_id) DO UPDATE SET
         match_id = EXCLUDED.match_id, guild_id = EXCLUDED.guild_id,
         state_json = EXCLUDED.state_json, updated_at = EXCLUDED.updated_at`, [match.channelId, match.id, match.guildId, JSON.stringify(match), Date.now()]);
    }
    async deleteActiveMatch(channelId) {
        await this.pool.query('DELETE FROM active_matches WHERE channel_id = $1', [channelId]);
    }
    async loadAllActiveMatches() {
        const res = await this.pool.query('SELECT state_json FROM active_matches');
        return res.rows.map((r) => (typeof r.state_json === 'string' ? JSON.parse(r.state_json) : r.state_json));
    }
    async recordCompletedMatch(match) {
        const s1 = match.teams[1].score;
        const s2 = match.teams[2].score;
        const winnerTeam = getMatchWinnerTeam(match);
        const mvpId = computeMvpUserId(match, winnerTeam);
        const client = await this.pool.connect();
        try {
            await client.query('BEGIN');
            await client.query(`INSERT INTO match_history (
          id, guild_id, channel_id, team1_name, team2_name,
          team1_score, team2_score, winner_team, turns_played, started_at, finished_at, summary_json
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)
        ON CONFLICT (id) DO UPDATE SET
          team1_score = EXCLUDED.team1_score, team2_score = EXCLUDED.team2_score,
          winner_team = EXCLUDED.winner_team, turns_played = EXCLUDED.turns_played,
          finished_at = EXCLUDED.finished_at, summary_json = EXCLUDED.summary_json`, [
                match.id, match.guildId, match.channelId, match.teams[1].name, match.teams[2].name,
                s1, s2, winnerTeam, match.turn, match.startedAt, match.finishedAt ?? Date.now(), JSON.stringify(match.stats),
            ]);
            const isTourney = isOfficialTournamentMatch(match);
            const rows = getParticipatingPlayerStats(match).filter((s) => !s.userId.startsWith('bot_'));
            if (rows.length > 0) {
                await client.query(`INSERT INTO player_career_stats (
            user_id, guild_id, username, matches_played, wins, draws, losses,
            goals, assists, shots_taken, successful_dribbles, passes_completed,
            possession_won, possession_lost, saves, interceptions, tackles_won,
            fouls_committed, fouls_earned, impact_points, mvps,
            penalties_won, penalties_lost, penalty_goals, penalty_saves,
            tournament_matches, tournament_goals, tournament_assists, tournament_saves
          )
          SELECT * FROM UNNEST(
            $1::text[], $2::text[], $3::text[], $4::int[], $5::int[], $6::int[], $7::int[],
            $8::int[], $9::int[], $10::int[], $11::int[], $12::int[],
            $13::int[], $14::int[], $15::int[], $16::int[], $17::int[],
            $18::int[], $19::int[], $20::double precision[], $21::int[],
            $22::int[], $23::int[], $24::int[], $25::int[],
            $26::int[], $27::int[], $28::int[], $29::int[]
          )
          ON CONFLICT (user_id, guild_id) DO UPDATE SET
            username = EXCLUDED.username,
            matches_played = player_career_stats.matches_played + 1,
            wins = player_career_stats.wins + EXCLUDED.wins,
            draws = player_career_stats.draws + EXCLUDED.draws,
            losses = player_career_stats.losses + EXCLUDED.losses,
            goals = player_career_stats.goals + EXCLUDED.goals,
            assists = player_career_stats.assists + EXCLUDED.assists,
            shots_taken = player_career_stats.shots_taken + EXCLUDED.shots_taken,
            successful_dribbles = player_career_stats.successful_dribbles + EXCLUDED.successful_dribbles,
            passes_completed = player_career_stats.passes_completed + EXCLUDED.passes_completed,
            possession_won = player_career_stats.possession_won + EXCLUDED.possession_won,
            possession_lost = player_career_stats.possession_lost + EXCLUDED.possession_lost,
            saves = player_career_stats.saves + EXCLUDED.saves,
            interceptions = player_career_stats.interceptions + EXCLUDED.interceptions,
            tackles_won = player_career_stats.tackles_won + EXCLUDED.tackles_won,
            fouls_committed = player_career_stats.fouls_committed + EXCLUDED.fouls_committed,
            fouls_earned = player_career_stats.fouls_earned + EXCLUDED.fouls_earned,
            impact_points = player_career_stats.impact_points + EXCLUDED.impact_points,
            mvps = player_career_stats.mvps + EXCLUDED.mvps,
            penalties_won = player_career_stats.penalties_won + EXCLUDED.penalties_won,
            penalties_lost = player_career_stats.penalties_lost + EXCLUDED.penalties_lost,
            penalty_goals = player_career_stats.penalty_goals + EXCLUDED.penalty_goals,
            penalty_saves = player_career_stats.penalty_saves + EXCLUDED.penalty_saves,
            tournament_matches = player_career_stats.tournament_matches + EXCLUDED.tournament_matches,
            tournament_goals = player_career_stats.tournament_goals + EXCLUDED.tournament_goals,
            tournament_assists = player_career_stats.tournament_assists + EXCLUDED.tournament_assists,
            tournament_saves = player_career_stats.tournament_saves + EXCLUDED.tournament_saves`, [
                    rows.map((s) => s.userId), rows.map(() => match.guildId), rows.map((s) => s.username),
                    rows.map(() => 1),
                    rows.map((s) => (winnerTeam === s.team ? 1 : 0)),
                    rows.map(() => (winnerTeam === null ? 1 : 0)),
                    rows.map((s) => (winnerTeam !== null && winnerTeam !== s.team ? 1 : 0)),
                    rows.map((s) => s.goals), rows.map((s) => s.assists), rows.map((s) => s.shotsTaken),
                    rows.map((s) => s.successfulDribbles), rows.map((s) => s.passesCompleted),
                    rows.map((s) => s.possessionWon), rows.map((s) => s.possessionLost),
                    rows.map((s) => s.saves), rows.map((s) => s.interceptions), rows.map((s) => s.tacklesWon),
                    rows.map((s) => s.foulsCommitted), rows.map((s) => s.foulsEarned),
                    rows.map((s) => calculateImpactPoints(s)), rows.map((s) => (s.userId === mvpId ? 1 : 0)),
                    rows.map((s) => s.penaltiesWon), rows.map((s) => s.penaltiesLost),
                    rows.map((s) => s.penaltyGoals), rows.map((s) => s.penaltySaves),
                    rows.map(() => (isTourney ? 1 : 0)), rows.map((s) => (isTourney ? s.goals : 0)),
                    rows.map((s) => (isTourney ? s.assists : 0)), rows.map((s) => (isTourney ? s.saves : 0)),
                ]);
            }
            await client.query('DELETE FROM active_matches WHERE channel_id = $1', [match.channelId]);
            await client.query('COMMIT');
        }
        catch (err) {
            await client.query('ROLLBACK').catch(() => { });
            throw err;
        }
        finally {
            client.release();
        }
    }
    async getPlayerStats(guildId, userId) {
        const res = await this.pool.query(`SELECT ${STATS_SELECT} FROM player_career_stats WHERE guild_id = $1 AND user_id = $2`, [guildId, userId]);
        return res.rows[0] ?? null;
    }
    async getLeaderboard(guildId, metric = 'goals', limit = 10) {
        const col = METRIC_COLUMNS[metric];
        const res = await this.pool.query(`SELECT ${STATS_SELECT} FROM player_career_stats WHERE guild_id = $1 ORDER BY ${col} DESC, wins DESC, goals DESC LIMIT $2`, [guildId, limit]);
        return res.rows;
    }
    setGif(g, k, u, by) { return this.adminStore.setGif(g, k, u, by); }
    deleteGif(g, k) { return this.adminStore.deleteGif(g, k); }
    getGif(g, k) { return this.adminStore.getGif(g, k); }
    listGifs(g) { return this.adminStore.listGifs(g); }
    setImage(g, k, u, by) { return this.adminStore.setImage(g, k, u, by); }
    deleteImage(g, k) { return this.adminStore.deleteImage(g, k); }
    getImage(g, k) { return this.adminStore.getImage(g, k); }
    listImages(g) { return this.adminStore.listImages(g); }
    addBotAdmin(g, u, by) { return this.adminStore.addBotAdmin(g, u, by); }
    removeBotAdmin(g, u) { return this.adminStore.removeBotAdmin(g, u); }
    listBotAdmins(g) { return this.adminStore.listBotAdmins(g); }
    isBotAdmin(g, u) { return this.adminStore.isBotAdmin(g, u); }
    getUserPermissions(g, u) { return this.adminStore.getUserPermissions(g, u); }
    setUserPermissions(g, u, p, by) { return this.adminStore.setUserPermissions(g, u, p, by); }
    listUserPermissions(g) { return this.adminStore.listUserPermissions(g); }
    clearAllUserPermissions(g) { return this.adminStore.clearAllUserPermissions(g); }
    listTournaments(g) { return this.adminStore.listTournaments(g); }
    addTournament(g, n, by) { return this.adminStore.addTournament(g, n, by); }
    removeTournament(g, n) { return this.adminStore.removeTournament(g, n); }
    getProfile(g, u) { return this.profileStore.getProfile(g, u); }
    setProfileField(g, u, f, v) { return this.profileStore.setProfileField(g, u, f, v); }
    addProfilePreset(g, k, n, u, by) { return this.profileStore.addProfilePreset(g, k, n, u, by); }
    removeProfilePreset(g, k, n) { return this.profileStore.removeProfilePreset(g, k, n); }
    listProfilePresets(g, k) { return this.profileStore.listProfilePresets(g, k); }
    getProfilePreset(g, k, n) { return this.profileStore.getProfilePreset(g, k, n); }
    async adjustTournamentStats(guildId, userId, username, u) {
        const m = u.matches ?? 0;
        const setSql = u.overwrite
            ? 'tournament_goals = EXCLUDED.tournament_goals, tournament_assists = EXCLUDED.tournament_assists, tournament_saves = EXCLUDED.tournament_saves, tournament_matches = EXCLUDED.tournament_matches'
            : 'tournament_goals = GREATEST(0, player_career_stats.tournament_goals + EXCLUDED.tournament_goals), tournament_assists = GREATEST(0, player_career_stats.tournament_assists + EXCLUDED.tournament_assists), tournament_saves = GREATEST(0, player_career_stats.tournament_saves + EXCLUDED.tournament_saves), tournament_matches = GREATEST(0, player_career_stats.tournament_matches + EXCLUDED.tournament_matches)';
        await this.pool.query(`INSERT INTO player_career_stats (user_id, guild_id, username, tournament_matches, tournament_goals, tournament_assists, tournament_saves)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (user_id, guild_id) DO UPDATE SET username = EXCLUDED.username, ${setSql}`, [userId, guildId, username, Math.max(0, m), Math.max(0, u.goals), Math.max(0, u.assists), Math.max(0, u.saves)]);
    }
    async close() { await this.pool.end(); }
}
