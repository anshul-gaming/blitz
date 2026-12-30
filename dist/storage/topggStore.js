import { DEFAULT_VOTE_REWARD_BSC, evaluateVoteClaim } from './economyLogic.js';
import { withPgTransaction } from './postgresQuestHelper.js';
import { toGlobalScope } from './types.js';
const settingsCachePg = new Map();
function mapSettings(guildId, r) {
    return {
        guildId,
        unlocked: r ? Boolean(r.unlocked) : process.env.TOPGG_ENABLED === 'true',
        rewardBsc: Number(r?.reward_bfc ?? DEFAULT_VOTE_REWARD_BSC),
        weekendBonus: r?.weekend_bonus === undefined ? true : Boolean(r.weekend_bonus),
        voteUrl: r?.vote_url ?? null,
    };
}
function mapVote(guildId, userId, r) {
    return {
        guildId,
        userId,
        totalVotes: Number(r?.total_votes ?? 0),
        voteStreak: Number(r?.vote_streak ?? 0),
        lastVoteAt: Number(r?.last_vote_at ?? 0),
        reminderOptIn: Boolean(r?.reminder_opt_in),
    };
}
export async function getTopggSettingsPg(pool, guildId) {
    const scope = toGlobalScope(guildId);
    const cached = settingsCachePg.get(scope);
    if (cached)
        return cached;
    const res = await pool.query('SELECT * FROM topgg_settings WHERE guild_id = $1', [scope]);
    const s = mapSettings(scope, res.rows[0]);
    settingsCachePg.set(scope, s);
    return s;
}
export async function updateTopggSettingsPg(pool, guildId, patch) {
    const scope = toGlobalScope(guildId);
    const cur = await getTopggSettingsPg(pool, scope);
    const next = { ...cur, ...patch, guildId: scope };
    await pool.query(`INSERT INTO topgg_settings (guild_id, unlocked, reward_bfc, weekend_bonus, vote_url)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (guild_id) DO UPDATE SET
       unlocked = EXCLUDED.unlocked, reward_bfc = EXCLUDED.reward_bfc,
       weekend_bonus = EXCLUDED.weekend_bonus, vote_url = EXCLUDED.vote_url`, [scope, next.unlocked ? 1 : 0, next.rewardBsc, next.weekendBonus ? 1 : 0, next.voteUrl]);
    settingsCachePg.set(scope, next);
    return next;
}
export async function getTopggVotePg(pool, guildId, userId) {
    const scope = toGlobalScope(guildId);
    const res = await pool.query('SELECT * FROM topgg_votes WHERE guild_id = $1 AND user_id = $2', [scope, userId]);
    return mapVote(scope, userId, res.rows[0]);
}
export async function setTopggReminderPg(pool, guildId, userId, optIn) {
    const scope = toGlobalScope(guildId);
    const res = await pool.query(`INSERT INTO topgg_votes (guild_id, user_id, reminder_opt_in) VALUES ($1, $2, $3)
     ON CONFLICT (guild_id, user_id) DO UPDATE SET reminder_opt_in = EXCLUDED.reminder_opt_in
     RETURNING *`, [scope, userId, optIn ? 1 : 0]);
    return mapVote(scope, userId, res.rows[0]);
}
export async function claimTopggVoteRewardPg(pool, guildId, userId, now = Date.now()) {
    const scope = toGlobalScope(guildId);
    const settings = await getTopggSettingsPg(pool, scope);
    if (!settings.unlocked) {
        const rec = await getTopggVotePg(pool, scope, userId);
        return { ok: false, error: 'Top.gg voting is currently locked until bot verification completes.', record: rec };
    }
    return withPgTransaction(pool, async (client) => {
        await client.query('INSERT INTO topgg_votes (guild_id, user_id) VALUES ($1, $2) ON CONFLICT (guild_id, user_id) DO NOTHING', [scope, userId]);
        const sel = await client.query('SELECT * FROM topgg_votes WHERE guild_id = $1 AND user_id = $2 FOR UPDATE', [scope, userId]);
        const rec = mapVote(scope, userId, sel.rows[0]);
        const ev = evaluateVoteClaim(rec.lastVoteAt, rec.voteStreak, settings.rewardBsc, settings.weekendBonus, now);
        if (!ev.ok)
            return { ok: false, nextAt: ev.nextAt, error: ev.error, record: rec };
        const upd = await client.query(`UPDATE topgg_votes SET total_votes = total_votes + 1, vote_streak = $1, last_vote_at = $2
       WHERE guild_id = $3 AND user_id = $4 RETURNING *`, [ev.nextStreak, now, scope, userId]);
        await client.query(`INSERT INTO user_economy (guild_id, user_id, cash, tokens, stamina, stamina_updated_at)
       VALUES ($1, $2, 5000::bigint + $3::bigint, 0, 5, $4::bigint)
       ON CONFLICT (guild_id, user_id) DO UPDATE SET cash = user_economy.cash + $3::bigint`, [scope, userId, ev.amount, now]);
        return { ok: true, amount: ev.amount, isWeekend: ev.isWeekend, record: mapVote(scope, userId, upd.rows[0]) };
    });
}
export function getTopggSettingsSqlite(db, guildId) {
    const scope = toGlobalScope(guildId);
    const row = db.prepare('SELECT * FROM topgg_settings WHERE guild_id = ?').get(scope);
    return mapSettings(scope, row);
}
export function updateTopggSettingsSqlite(db, guildId, patch) {
    const scope = toGlobalScope(guildId);
    const next = { ...getTopggSettingsSqlite(db, scope), ...patch, guildId: scope };
    db.prepare(`INSERT INTO topgg_settings (guild_id, unlocked, reward_bfc, weekend_bonus, vote_url) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(guild_id) DO UPDATE SET
       unlocked = excluded.unlocked, reward_bfc = excluded.reward_bfc,
       weekend_bonus = excluded.weekend_bonus, vote_url = excluded.vote_url`).run(scope, next.unlocked ? 1 : 0, next.rewardBsc, next.weekendBonus ? 1 : 0, next.voteUrl);
    return next;
}
export function getTopggVoteSqlite(db, guildId, userId) {
    const scope = toGlobalScope(guildId);
    const row = db.prepare('SELECT * FROM topgg_votes WHERE guild_id = ? AND user_id = ?').get(scope, userId);
    return mapVote(scope, userId, row);
}
export function setTopggReminderSqlite(db, guildId, userId, optIn) {
    const scope = toGlobalScope(guildId);
    db.prepare(`INSERT INTO topgg_votes (guild_id, user_id, reminder_opt_in) VALUES (?, ?, ?)
     ON CONFLICT(guild_id, user_id) DO UPDATE SET reminder_opt_in = excluded.reminder_opt_in`).run(scope, userId, optIn ? 1 : 0);
    return getTopggVoteSqlite(db, scope, userId);
}
export function claimTopggVoteRewardSqlite(db, guildId, userId, now = Date.now()) {
    const scope = toGlobalScope(guildId);
    const settings = getTopggSettingsSqlite(db, scope);
    if (!settings.unlocked) {
        return { ok: false, error: 'Top.gg voting is currently locked until bot verification completes.', record: getTopggVoteSqlite(db, scope, userId) };
    }
    db.prepare('INSERT OR IGNORE INTO topgg_votes (guild_id, user_id) VALUES (?, ?)').run(scope, userId);
    db.prepare('INSERT OR IGNORE INTO user_economy (guild_id, user_id, cash, tokens, stamina, stamina_updated_at) VALUES (?, ?, 5000, 0, 5, ?)').run(scope, userId, now);
    db.exec('BEGIN');
    try {
        const rec = getTopggVoteSqlite(db, scope, userId);
        const ev = evaluateVoteClaim(rec.lastVoteAt, rec.voteStreak, settings.rewardBsc, settings.weekendBonus, now);
        if (!ev.ok) {
            db.exec('COMMIT');
            return { ok: false, nextAt: ev.nextAt, error: ev.error, record: rec };
        }
        db.prepare('UPDATE topgg_votes SET total_votes = total_votes + 1, vote_streak = ?, last_vote_at = ? WHERE guild_id = ? AND user_id = ?').run(ev.nextStreak, now, scope, userId);
        db.prepare('UPDATE user_economy SET cash = cash + ? WHERE guild_id = ? AND user_id = ?').run(ev.amount, scope, userId);
        db.exec('COMMIT');
        return { ok: true, amount: ev.amount, isWeekend: ev.isWeekend, record: getTopggVoteSqlite(db, scope, userId) };
    }
    catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }
}
