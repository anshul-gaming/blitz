import { LFM_COOLDOWN_MS } from './economyLogic.js';
import { invalidateGuildSettingsCachePg } from './governancePg.js';
import { withPgTransaction } from './postgresQuestHelper.js';
export function evaluateLfmPing(roleId, lastLfmAt, now) {
    if (!roleId) {
        return { ok: false, missingRole: true, error: 'No LFM ping role is set yet. A mod can configure it with `/lfmadmin set_role`.' };
    }
    const nextAt = lastLfmAt + LFM_COOLDOWN_MS;
    if (lastLfmAt > 0 && now < nextAt) {
        return { ok: false, roleId, nextAt, error: 'LFM is on 5-minute cooldown.' };
    }
    return { ok: true, roleId, nextAt: now + LFM_COOLDOWN_MS };
}
/** Atomically check LFM role + 5-minute server cooldown in PostgreSQL. */
export async function tryTriggerLfmPingPg(pool, guildId, now = Date.now()) {
    return withPgTransaction(pool, async (client) => {
        const sel = await client.query('SELECT lfm_role_id, last_lfm_at FROM guild_feature_settings WHERE guild_id = $1 FOR UPDATE', [guildId]);
        const row = sel.rows[0];
        const ev = evaluateLfmPing(row?.lfm_role_id ? String(row.lfm_role_id) : null, Number(row?.last_lfm_at ?? 0), now);
        if (!ev.ok)
            return ev;
        await client.query('UPDATE guild_feature_settings SET last_lfm_at = $1 WHERE guild_id = $2', [now, guildId]);
        invalidateGuildSettingsCachePg(guildId);
        return ev;
    });
}
/** Atomically check LFM role + 5-minute server cooldown in SQLite. */
export function tryTriggerLfmPingSqlite(db, guildId, now = Date.now()) {
    db.exec('BEGIN');
    try {
        const row = db
            .prepare('SELECT lfm_role_id, last_lfm_at FROM guild_feature_settings WHERE guild_id = ?')
            .get(guildId);
        const ev = evaluateLfmPing(row?.lfm_role_id ? String(row.lfm_role_id) : null, Number(row?.last_lfm_at ?? 0), now);
        if (!ev.ok) {
            db.exec('COMMIT');
            return ev;
        }
        db.prepare('UPDATE guild_feature_settings SET last_lfm_at = ? WHERE guild_id = ?').run(now, guildId);
        db.exec('COMMIT');
        return ev;
    }
    catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }
}
