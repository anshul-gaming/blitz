import { toGlobalScope } from './types.js';
export class SqliteCommunityStore {
    db;
    constructor(db) {
        this.db = db;
    }
    async createPrediction(guildId, title, questions, createdBy) {
        const scope = toGlobalScope(guildId);
        const row = this.db.prepare('SELECT COALESCE(MAX(id), 0) as maxId FROM predictions WHERE guild_id = ?').get(scope);
        const id = Number(row?.maxId ?? 0) + 1;
        const now = Date.now();
        this.db.prepare('INSERT INTO predictions (id, guild_id, title, status, questions_json, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, scope, title, 'OPEN', JSON.stringify(questions), createdBy, now);
        return { id, guildId: scope, title, status: 'OPEN', questions, correctAnswers: null, createdBy, createdAt: now };
    }
    async listPredictions(guildId) {
        const rows = this.db.prepare('SELECT * FROM predictions WHERE guild_id = ? ORDER BY id DESC LIMIT 20').all(toGlobalScope(guildId));
        return rows.map((r) => ({
            id: Number(r.id),
            guildId: String(r.guild_id),
            title: String(r.title),
            status: r.status,
            questions: JSON.parse(String(r.questions_json)),
            correctAnswers: r.correct_answers_json ? JSON.parse(String(r.correct_answers_json)) : null,
            createdBy: String(r.created_by),
            createdAt: Number(r.created_at),
        }));
    }
    async submitPrediction(guildId, predictionId, userId, answers) {
        const scope = toGlobalScope(guildId);
        const pred = this.db.prepare('SELECT * FROM predictions WHERE guild_id = ? AND id = ?').get(scope, predictionId);
        if (!pred)
            return { ok: false, error: 'Prediction match not found.' };
        if (pred.status !== 'OPEN')
            return { ok: false, error: 'Submissions for this match are closed.' };
        const questions = JSON.parse(String(pred.questions_json));
        if (answers.length !== questions.length) {
            return { ok: false, error: `Provide ${questions.length} comma-separated answer(s).` };
        }
        this.db.prepare(`
      INSERT INTO prediction_entries (prediction_id, guild_id, user_id, answers_json, points_awarded, submitted_at)
      VALUES (?, ?, ?, ?, 0, ?)
      ON CONFLICT(guild_id, prediction_id, user_id) DO UPDATE SET answers_json = excluded.answers_json, submitted_at = excluded.submitted_at
    `).run(predictionId, scope, userId, JSON.stringify(answers), Date.now());
        return { ok: true };
    }
    async resolvePrediction(guildId, predictionId, correctAnswers) {
        const scope = toGlobalScope(guildId);
        const pred = this.db.prepare('SELECT * FROM predictions WHERE guild_id = ? AND id = ?').get(scope, predictionId);
        if (!pred)
            return { ok: false, participants: 0, error: 'Prediction match not found.' };
        const questions = JSON.parse(String(pred.questions_json));
        if (correctAnswers.length !== questions.length) {
            return { ok: false, participants: 0, error: `Need ${questions.length} comma-separated answer(s).` };
        }
        const entries = this.db.prepare('SELECT user_id, answers_json FROM prediction_entries WHERE guild_id = ? AND prediction_id = ?').all(scope, predictionId);
        const updEntry = this.db.prepare('UPDATE prediction_entries SET points_awarded = ? WHERE guild_id = ? AND prediction_id = ? AND user_id = ?');
        for (const e of entries) {
            const userAns = JSON.parse(e.answers_json);
            let pts = 0;
            correctAnswers.forEach((ans, idx) => {
                if ((userAns[idx] ?? '').trim().toLowerCase() === ans.trim().toLowerCase())
                    pts += 6;
            });
            updEntry.run(pts, scope, predictionId, e.user_id);
            if (pts > 0) {
                this.db.prepare('UPDATE user_economy SET tokens = tokens + ? WHERE guild_id = ? AND user_id = ?').run(pts, scope, e.user_id);
            }
        }
        this.db.prepare("UPDATE predictions SET status = 'RESOLVED', correct_answers_json = ? WHERE guild_id = ? AND id = ?").run(JSON.stringify(correctAnswers), scope, predictionId);
        return { ok: true, participants: entries.length };
    }
    async getPredictionLeaderboard(guildId, limit = 15) {
        const rows = this.db.prepare(`
      SELECT guild_id as guildId, user_id as userId, SUM(points_awarded) as points, COUNT(*) as entriesCount
      FROM prediction_entries WHERE guild_id = ? GROUP BY guild_id, user_id ORDER BY points DESC LIMIT ?
    `).all(toGlobalScope(guildId), limit);
        return rows.map((r) => ({
            guildId: String(r.guildId),
            userId: String(r.userId),
            points: Number(r.points ?? 0),
            entriesCount: Number(r.entriesCount ?? 0),
        }));
    }
    async getFantasySettings(guildId) {
        const scope = toGlobalScope(guildId);
        const r = this.db.prepare('SELECT * FROM fantasy_settings WHERE guild_id = ?').get(scope);
        return { guildId: scope, enabled: Boolean(r?.enabled), maxPlayers: Number(r?.max_players ?? 3) };
    }
    async setFantasyEnabled(guildId, enabled) {
        this.db.prepare(`
      INSERT INTO fantasy_settings (guild_id, enabled, max_players) VALUES (?, ?, 3)
      ON CONFLICT(guild_id) DO UPDATE SET enabled = excluded.enabled
    `).run(toGlobalScope(guildId), enabled ? 1 : 0);
    }
    async saveFantasyTeam(guildId, userId, teamName, rosterIds) {
        const scope = toGlobalScope(guildId);
        const now = Date.now();
        this.db.prepare(`
      INSERT INTO fantasy_teams (guild_id, user_id, team_name, roster_json, total_points, updated_at)
      VALUES (?, ?, ?, ?, 0, ?)
      ON CONFLICT(guild_id, user_id) DO UPDATE SET team_name = excluded.team_name, roster_json = excluded.roster_json, updated_at = excluded.updated_at
    `).run(scope, userId, teamName, JSON.stringify(rosterIds), now);
        const saved = await this.getFantasyTeam(scope, userId);
        return saved;
    }
    async getFantasyTeam(guildId, userId) {
        const r = this.db.prepare('SELECT * FROM fantasy_teams WHERE guild_id = ? AND user_id = ?').get(toGlobalScope(guildId), userId);
        if (!r)
            return null;
        return {
            guildId: String(r.guild_id),
            userId: String(r.user_id),
            teamName: String(r.team_name),
            rosterIds: JSON.parse(String(r.roster_json)),
            totalPoints: Number(r.total_points ?? 0),
            updatedAt: Number(r.updated_at ?? 0),
        };
    }
    async applyFantasyMatchPoints(guildId, pointsByPlayerId) {
        const scope = toGlobalScope(guildId);
        const teams = this.db.prepare('SELECT user_id, roster_json FROM fantasy_teams WHERE guild_id = ?').all(scope);
        const upd = this.db.prepare('UPDATE fantasy_teams SET total_points = total_points + ?, updated_at = ? WHERE guild_id = ? AND user_id = ?');
        const now = Date.now();
        for (const t of teams) {
            const ids = JSON.parse(t.roster_json);
            let delta = 0;
            for (const pid of ids)
                delta += pointsByPlayerId[pid] ?? 0;
            if (delta !== 0)
                upd.run(Number(delta.toFixed(1)), now, scope, t.user_id);
        }
    }
    async getFantasyLeaderboard(guildId, limit = 15) {
        const rows = this.db.prepare('SELECT * FROM fantasy_teams WHERE guild_id = ? ORDER BY total_points DESC LIMIT ?').all(toGlobalScope(guildId), limit);
        return rows.map((r) => ({
            guildId: String(r.guild_id),
            userId: String(r.user_id),
            teamName: String(r.team_name),
            rosterIds: JSON.parse(String(r.roster_json)),
            totalPoints: Number(r.total_points ?? 0),
            updatedAt: Number(r.updated_at ?? 0),
        }));
    }
}
