import { DEFAULT_VOTE_REWARD_BSC, evaluateVoteClaim } from './economyLogic.js';
import { withPgTransaction } from './postgresQuestHelper.js';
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
    const cached = settingsCachePg.get(guildId);
    if (cached)
        return cached;
    const res = await pool.query('SELECT * FROM topgg_settings WHERE guild_id = $1', [guildId]);
    const s = mapSettings(guildId, res.rows[0]);
    settingsCachePg.set(guildId, s);
    return s;
}
export async function updateTopggSettingsPg(pool, guildId, patch) {
    const cur = await getTopggSettingsPg(pool, guildId);
    const next = { ...cur, ...patch, guildId };
    await pool.query(`INSERT INTO topgg_settings (guild_id, unlocked, reward_bfc, weekend_bonus, vote_url)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (guild_id) DO UPDATE SET
       unlocked = EXCLUDED.unlocked, reward_bfc = EXCLUDED.reward_bfc,
       weekend_bonus = EXCLUDED.weekend_bonus, vote_url = EXCLUDED.vote_url`, [guildId, next.unlocked ? 1 : 0, next.rewardBsc, next.weekendBonus ? 1 : 0, next.voteUrl]);
    settingsCachePg.set(guildId, next);
    return next;
}
export async function getTopggVotePg(pool, guildId, userId) {
    const res = await pool.query('SELECT * FROM topgg_votes WHERE guild_id = $1 AND user_id = $2', [guildId, userId]);
    return mapVote(guildId, userId, res.rows[0]);
}
export async function setTopggReminderPg(pool, guildId, userId, optIn) {
    const res = await pool.query(`INSERT INTO topgg_votes (guild_id, user_id, reminder_opt_in) VALUES ($1, $2, $3)
     ON CONFLICT (guild_id, user_id) DO UPDATE SET reminder_opt_in = EXCLUDED.reminder_opt_in
     RETURNING *`, [guildId, userId, optIn ? 1 : 0]);
    return mapVote(guildId, userId, res.rows[0]);
}
export async function claimTopggVoteRewardPg(pool, guildId, userId, now = Date.now()) {
    const settings = await getTopggSettingsPg(pool, guildId);
    if (!settings.unlocked) {
        const rec = await getTopggVotePg(pool, guildId, userId);
        return { ok: false, error: 'Top.gg voting is currently locked until bot verification completes.', record: rec };
    }
    return withPgTransaction(pool, async (client) => {
        await client.query('INSERT INTO topgg_votes (guild_id, user_id) VALUES ($1, $2) ON CONFLICT (guild_id, user_id) DO NOTHING', [guildId, userId]);
        const sel = await client.query('SELECT * FROM topgg_votes WHERE guild_id = $1 AND user_id = $2 FOR UPDATE', [guildId, userId]);
        const rec = mapVote(guildId, userId, sel.rows[0]);
        const ev = evaluateVoteClaim(rec.lastVoteAt, rec.voteStreak, settings.rewardBsc, settings.weekendBonus, now);
        if (!ev.ok)
            return { ok: false, nextAt: ev.nextAt, error: ev.error, record: rec };
        const upd = await client.query(`UPDATE topgg_votes SET total_votes = total_votes + 1, vote_streak = $1, last_vote_at = $2
       WHERE guild_id = $3 AND user_id = $4 RETURNING *`, [ev.nextStreak, now, guildId, userId]);
        await client.query(`INSERT INTO user_economy (guild_id, user_id, cash, tokens, stamina, stamina_updated_at)
       VALUES ($1, $2, 5000 + $3, 0, 5, $4)
       ON CONFLICT (guild_id, user_id) DO UPDATE SET cash = user_economy.cash + $3`, [guildId, userId, ev.amount, now]);
        return { ok: true, amount: ev.amount, isWeekend: ev.isWeekend, record: mapVote(guildId, userId, upd.rows[0]) };
    });
}
export function getTopggSettingsSqlite(db, guildId) {
    const row = db.prepare('SELECT * FROM topgg_settings WHERE guild_id = ?').get(guildId);
    return mapSettings(guildId, row);
}
export function updateTopggSettingsSqlite(db, guildId, patch) {
    const next = { ...getTopggSettingsSqlite(db, guildId), ...patch, guildId };
    db.prepare(`INSERT INTO topgg_settings (guild_id, unlocked, reward_bfc, weekend_bonus, vote_url) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(guild_id) DO UPDATE SET
       unlocked = excluded.unlocked, reward_bfc = excluded.reward_bfc,
       weekend_bonus = excluded.weekend_bonus, vote_url = excluded.vote_url`).run(guildId, next.unlocked ? 1 : 0, next.rewardBsc, next.weekendBonus ? 1 : 0, next.voteUrl);
    return next;
}
export function getTopggVoteSqlite(db, guildId, userId) {
    const row = db.prepare('SELECT * FROM topgg_votes WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
    return mapVote(guildId, userId, row);
}
export function setTopggReminderSqlite(db, guildId, userId, optIn) {
    db.prepare(`INSERT INTO topgg_votes (guild_id, user_id, reminder_opt_in) VALUES (?, ?, ?)
     ON CONFLICT(guild_id, user_id) DO UPDATE SET reminder_opt_in = excluded.reminder_opt_in`).run(guildId, userId, optIn ? 1 : 0);
    return getTopggVoteSqlite(db, guildId, userId);
}
export function claimTopggVoteRewardSqlite(db, guildId, userId, now = Date.now()) {
    const settings = getTopggSettingsSqlite(db, guildId);
    if (!settings.unlocked) {
        return { ok: false, error: 'Top.gg voting is currently locked until bot verification completes.', record: getTopggVoteSqlite(db, guildId, userId) };
    }
    db.prepare('INSERT OR IGNORE INTO topgg_votes (guild_id, user_id) VALUES (?, ?)').run(guildId, userId);
    db.prepare('INSERT OR IGNORE INTO user_economy (guild_id, user_id, cash, tokens, stamina, stamina_updated_at) VALUES (?, ?, 5000, 0, 5, ?)').run(guildId, userId, now);
    db.exec('BEGIN');
    try {
        const rec = getTopggVoteSqlite(db, guildId, userId);
        const ev = evaluateVoteClaim(rec.lastVoteAt, rec.voteStreak, settings.rewardBsc, settings.weekendBonus, now);
        if (!ev.ok) {
            db.exec('COMMIT');
            return { ok: false, nextAt: ev.nextAt, error: ev.error, record: rec };
        }
        db.prepare('UPDATE topgg_votes SET total_votes = total_votes + 1, vote_streak = ?, last_vote_at = ? WHERE guild_id = ? AND user_id = ?').run(ev.nextStreak, now, guildId, userId);
        db.prepare('UPDATE user_economy SET cash = cash + ? WHERE guild_id = ? AND user_id = ?').run(ev.amount, guildId, userId);
        db.exec('COMMIT');
        return { ok: true, amount: ev.amount, isWeekend: ev.isWeekend, record: getTopggVoteSqlite(db, guildId, userId) };
    }
    catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }
}
