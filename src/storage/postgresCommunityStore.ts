import type { Pool } from 'pg';
import type {
  FantasySettings,
  FantasyTeamRecord,
  PredictionLeaderboardRow,
  PredictionMatchRecord,
  PredictionQuestion,
} from '../types/economy.js';
import { toGlobalScope } from './types.js';

export class PostgresCommunityStore {
  private readonly fantasySettingsCache = new Map<string, FantasySettings>();

  constructor(private readonly pool: Pool) {}

  async createPrediction(
    guildId: string,
    title: string,
    questions: PredictionQuestion[],
    createdBy: string,
  ): Promise<PredictionMatchRecord> {
    const scope = toGlobalScope(guildId);
    const now = Date.now();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [scope]);
      const res = await client.query('SELECT COALESCE(MAX(id), 0) AS max_id FROM predictions WHERE guild_id = $1', [scope]);
      const id = Number(res.rows[0]?.max_id ?? 0) + 1;
      await client.query(
        'INSERT INTO predictions (id, guild_id, title, status, questions_json, created_by, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [id, scope, title, 'OPEN', JSON.stringify(questions), createdBy, now],
      );
      await client.query('COMMIT');
      return { id, guildId: scope, title, status: 'OPEN', questions, correctAnswers: null, createdBy, createdAt: now };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async listPredictions(guildId: string): Promise<PredictionMatchRecord[]> {
    const res = await this.pool.query('SELECT * FROM predictions WHERE guild_id = $1 ORDER BY id DESC LIMIT 20', [toGlobalScope(guildId)]);
    return res.rows.map((r) => ({
      id: Number(r.id),
      guildId: String(r.guild_id),
      title: String(r.title),
      status: r.status as PredictionMatchRecord['status'],
      questions: JSON.parse(String(r.questions_json)) as PredictionQuestion[],
      correctAnswers: r.correct_answers_json ? (JSON.parse(String(r.correct_answers_json)) as string[]) : null,
      createdBy: String(r.created_by),
      createdAt: Number(r.created_at),
    }));
  }

  async submitPrediction(guildId: string, predictionId: number, userId: string, answers: string[]): Promise<{ ok: boolean; error?: string }> {
    const scope = toGlobalScope(guildId);
    const res = await this.pool.query('SELECT status, questions_json FROM predictions WHERE guild_id = $1 AND id = $2', [scope, predictionId]);
    const pred = res.rows[0];
    if (!pred) return { ok: false, error: 'Prediction match not found.' };
    if (pred.status !== 'OPEN') return { ok: false, error: 'Submissions for this match are closed.' };
    const questions = JSON.parse(String(pred.questions_json)) as PredictionQuestion[];
    if (answers.length !== questions.length) return { ok: false, error: `Provide ${questions.length} comma-separated answer(s).` };
    await this.pool.query(
      `INSERT INTO prediction_entries (prediction_id, guild_id, user_id, answers_json, points_awarded, submitted_at)
       VALUES ($1, $2, $3, $4, 0, $5)
       ON CONFLICT (guild_id, prediction_id, user_id) DO UPDATE SET answers_json = EXCLUDED.answers_json, submitted_at = EXCLUDED.submitted_at`,
      [predictionId, scope, userId, JSON.stringify(answers), Date.now()],
    );
    return { ok: true };
  }

  async resolvePrediction(guildId: string, predictionId: number, correctAnswers: string[]): Promise<{ ok: boolean; participants: number; error?: string }> {
    const scope = toGlobalScope(guildId);
    const predRes = await this.pool.query('SELECT questions_json FROM predictions WHERE guild_id = $1 AND id = $2', [scope, predictionId]);
    const pred = predRes.rows[0];
    if (!pred) return { ok: false, participants: 0, error: 'Prediction match not found.' };
    const questions = JSON.parse(String(pred.questions_json)) as PredictionQuestion[];
    if (correctAnswers.length !== questions.length) return { ok: false, participants: 0, error: `Need ${questions.length} comma-separated answer(s).` };

    const entriesRes = await this.pool.query('SELECT user_id, answers_json FROM prediction_entries WHERE guild_id = $1 AND prediction_id = $2', [scope, predictionId]);
    const userIds: string[] = [];
    const ptsArr: number[] = [];
    for (const e of entriesRes.rows) {
      const userAns = JSON.parse(String(e.answers_json)) as string[];
      let pts = 0;
      correctAnswers.forEach((ans, idx) => {
        if ((userAns[idx] ?? '').trim().toLowerCase() === ans.trim().toLowerCase()) pts += 6;
      });
      userIds.push(String(e.user_id));
      ptsArr.push(pts);
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      if (userIds.length > 0) {
        await client.query(
          `UPDATE prediction_entries AS p SET points_awarded = v.pts
           FROM (SELECT unnest($1::text[]) AS uid, unnest($2::int[]) AS pts) AS v
           WHERE p.guild_id = $3 AND p.prediction_id = $4 AND p.user_id = v.uid`,
          [userIds, ptsArr, scope, predictionId],
        );
        const winners = userIds.map((uid, i) => ({ uid, pts: ptsArr[i]! })).filter((w) => w.pts > 0);
        if (winners.length > 0) {
          await client.query(
            `UPDATE user_economy AS e SET tokens = e.tokens + v.pts
             FROM (SELECT unnest($1::text[]) AS uid, unnest($2::int[]) AS pts) AS v
             WHERE e.guild_id = $3 AND e.user_id = v.uid`,
            [winners.map((w) => w.uid), winners.map((w) => w.pts), scope],
          );
        }
      }
      await client.query("UPDATE predictions SET status = 'RESOLVED', correct_answers_json = $1 WHERE guild_id = $2 AND id = $3", [JSON.stringify(correctAnswers), scope, predictionId]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    return { ok: true, participants: entriesRes.rows.length };
  }

  async getPredictionLeaderboard(guildId: string, limit = 15): Promise<PredictionLeaderboardRow[]> {
    const res = await this.pool.query(
      `SELECT guild_id AS "guildId", user_id AS "userId", SUM(points_awarded) AS points, COUNT(*) AS "entriesCount"
       FROM prediction_entries WHERE guild_id = $1 GROUP BY guild_id, user_id ORDER BY points DESC LIMIT $2`,
      [toGlobalScope(guildId), limit],
    );
    return res.rows.map((r) => ({
      guildId: String(r.guildId),
      userId: String(r.userId),
      points: Number(r.points ?? 0),
      entriesCount: Number(r.entriesCount ?? 0),
    }));
  }

  async getFantasySettings(guildId: string): Promise<FantasySettings> {
    const scope = toGlobalScope(guildId);
    const cached = this.fantasySettingsCache.get(scope);
    if (cached) return cached;
    const res = await this.pool.query('SELECT * FROM fantasy_settings WHERE guild_id = $1', [scope]);
    const r = res.rows[0];
    const settings: FantasySettings = { guildId: scope, enabled: Boolean(r?.enabled), maxPlayers: Number(r?.max_players ?? 3) };
    this.fantasySettingsCache.set(scope, settings);
    return settings;
  }

  async setFantasyEnabled(guildId: string, enabled: boolean): Promise<void> {
    const scope = toGlobalScope(guildId);
    await this.pool.query(
      `INSERT INTO fantasy_settings (guild_id, enabled, max_players) VALUES ($1, $2, 3)
       ON CONFLICT (guild_id) DO UPDATE SET enabled = EXCLUDED.enabled`,
      [scope, enabled ? 1 : 0],
    );
    this.fantasySettingsCache.set(scope, { guildId: scope, enabled, maxPlayers: 3 });
  }

  async saveFantasyTeam(guildId: string, userId: string, teamName: string, rosterIds: string[]): Promise<FantasyTeamRecord> {
    const scope = toGlobalScope(guildId);
    const now = Date.now();
    await this.pool.query(
      `INSERT INTO fantasy_teams (guild_id, user_id, team_name, roster_json, total_points, updated_at)
       VALUES ($1, $2, $3, $4, 0, $5)
       ON CONFLICT (guild_id, user_id) DO UPDATE SET team_name = EXCLUDED.team_name, roster_json = EXCLUDED.roster_json, updated_at = EXCLUDED.updated_at`,
      [scope, userId, teamName, JSON.stringify(rosterIds), now],
    );
    return (await this.getFantasyTeam(scope, userId))!;
  }

  async getFantasyTeam(guildId: string, userId: string): Promise<FantasyTeamRecord | null> {
    const res = await this.pool.query('SELECT * FROM fantasy_teams WHERE guild_id = $1 AND user_id = $2', [toGlobalScope(guildId), userId]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      guildId: String(r.guild_id),
      userId: String(r.user_id),
      teamName: String(r.team_name),
      rosterIds: JSON.parse(String(r.roster_json)) as string[],
      totalPoints: Number(r.total_points ?? 0),
      updatedAt: Number(r.updated_at ?? 0),
    };
  }

  async applyFantasyMatchPoints(guildId: string, pointsByPlayerId: Record<string, number>): Promise<void> {
    const scope = toGlobalScope(guildId);
    const res = await this.pool.query('SELECT user_id, roster_json FROM fantasy_teams WHERE guild_id = $1', [scope]);
    const now = Date.now();
    const uids: string[] = [];
    const deltas: number[] = [];
    for (const t of res.rows) {
      const ids = JSON.parse(String(t.roster_json)) as string[];
      let delta = 0;
      for (const pid of ids) delta += pointsByPlayerId[pid] ?? 0;
      if (delta !== 0) {
        uids.push(String(t.user_id));
        deltas.push(Number(delta.toFixed(1)));
      }
    }
    if (uids.length === 0) return;
    await this.pool.query(
      `UPDATE fantasy_teams AS f SET total_points = f.total_points + v.delta, updated_at = $2
       FROM (SELECT unnest($3::text[]) AS uid, unnest($4::double precision[]) AS delta) AS v
       WHERE f.guild_id = $1 AND f.user_id = v.uid`,
      [scope, now, uids, deltas],
    );
  }

  async getFantasyLeaderboard(guildId: string, limit = 15): Promise<FantasyTeamRecord[]> {
    const res = await this.pool.query('SELECT * FROM fantasy_teams WHERE guild_id = $1 ORDER BY total_points DESC LIMIT $2', [toGlobalScope(guildId), limit]);
    return res.rows.map((r) => ({
      guildId: String(r.guild_id),
      userId: String(r.user_id),
      teamName: String(r.team_name),
      rosterIds: JSON.parse(String(r.roster_json)) as string[],
      totalPoints: Number(r.total_points ?? 0),
      updatedAt: Number(r.updated_at ?? 0),
    }));
  }
}
