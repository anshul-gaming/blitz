import { ALL_BOT_PERMISSIONS, GLOBAL_SCOPE_ID, normalizeBotPermissions, normalizeTournamentName, toGlobalScope, } from './types.js';
const IMAGE_KEY_PREFIX = 'img:';
const SETTING_KEY_PREFIX = 'cfg:';
export class SqliteAdminStore {
    db;
    constructor(db) {
        this.db = db;
    }
    setAssetKey(guildId, rawKey, url, updatedBy) {
        this.db
            .prepare(`INSERT INTO bot_gifs (guild_id, event_key, url, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(guild_id, event_key) DO UPDATE SET
           url = excluded.url, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
            .run(toGlobalScope(guildId), rawKey, url, updatedBy, Date.now());
    }
    deleteAssetKey(guildId, rawKey) {
        const info = this.db
            .prepare('DELETE FROM bot_gifs WHERE guild_id = ? AND event_key = ?')
            .run(toGlobalScope(guildId), rawKey);
        return Number(info.changes) > 0;
    }
    getAssetKey(guildId, rawKey) {
        const row = this.db
            .prepare('SELECT url FROM bot_gifs WHERE guild_id = ? AND event_key = ?')
            .get(toGlobalScope(guildId), rawKey);
        return row?.url ?? null;
    }
    setGif(guildId, eventKey, url, updatedBy) {
        this.setAssetKey(guildId, eventKey, url, updatedBy);
    }
    deleteGif(guildId, eventKey) {
        return this.deleteAssetKey(guildId, eventKey);
    }
    getGif(guildId, eventKey) {
        return this.getAssetKey(guildId, eventKey);
    }
    listGifs(guildId) {
        const rows = this.db
            .prepare('SELECT event_key, url FROM bot_gifs WHERE guild_id = ?')
            .all(toGlobalScope(guildId));
        const map = {};
        for (const r of rows) {
            if (!r.event_key.startsWith(IMAGE_KEY_PREFIX) && !r.event_key.startsWith(SETTING_KEY_PREFIX))
                map[r.event_key] = r.url;
        }
        return map;
    }
    getBotSetting(key) {
        return this.getAssetKey(GLOBAL_SCOPE_ID, `${SETTING_KEY_PREFIX}${key}`);
    }
    setBotSetting(key, value, updatedBy) {
        const rawKey = `${SETTING_KEY_PREFIX}${key}`;
        if (value === null || value === '') {
            this.deleteAssetKey(GLOBAL_SCOPE_ID, rawKey);
            return;
        }
        this.setAssetKey(GLOBAL_SCOPE_ID, rawKey, value, updatedBy);
    }
    getStorageSummary() {
        const cnt = (tbl) => Number(this.db.prepare(`SELECT COUNT(*) AS n FROM ${tbl}`).get()?.n ?? 0);
        return {
            backend: 'sqlite',
            players: cnt('player_career_stats'),
            economyAccounts: cnt('user_economy'),
            matchesRecorded: cnt('match_history'),
            activeMatches: cnt('active_matches'),
            tournaments: cnt('server_tournaments'),
        };
    }
    setImage(guildId, imageKey, url, updatedBy) {
        this.setAssetKey(guildId, `${IMAGE_KEY_PREFIX}${imageKey}`, url, updatedBy);
    }
    deleteImage(guildId, imageKey) {
        return this.deleteAssetKey(guildId, `${IMAGE_KEY_PREFIX}${imageKey}`);
    }
    getImage(guildId, imageKey) {
        return this.getAssetKey(guildId, `${IMAGE_KEY_PREFIX}${imageKey}`);
    }
    listImages(guildId) {
        const rows = this.db
            .prepare('SELECT event_key, url FROM bot_gifs WHERE guild_id = ?')
            .all(toGlobalScope(guildId));
        const map = {};
        for (const r of rows) {
            if (r.event_key.startsWith(IMAGE_KEY_PREFIX))
                map[r.event_key.slice(IMAGE_KEY_PREFIX.length)] = r.url;
        }
        return map;
    }
    getUserPermissions(guildId, userId) {
        const row = this.db
            .prepare('SELECT permissions_json FROM bot_permissions WHERE guild_id = ? AND user_id = ?')
            .get(toGlobalScope(guildId), userId);
        return row ? normalizeBotPermissions(row.permissions_json) : [];
    }
    setUserPermissions(guildId, userId, permissions, updatedBy) {
        const scope = toGlobalScope(guildId);
        const clean = normalizeBotPermissions(permissions);
        if (clean.length === 0) {
            this.db.prepare('DELETE FROM bot_permissions WHERE guild_id = ? AND user_id = ?').run(scope, userId);
            return;
        }
        this.db
            .prepare(`INSERT INTO bot_permissions (guild_id, user_id, permissions_json, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(guild_id, user_id) DO UPDATE SET
           permissions_json = excluded.permissions_json,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`)
            .run(scope, userId, JSON.stringify(clean), updatedBy, Date.now());
    }
    listUserPermissions(guildId) {
        const scope = toGlobalScope(guildId);
        const rows = this.db
            .prepare('SELECT user_id, permissions_json, updated_by, updated_at FROM bot_permissions WHERE guild_id = ?')
            .all(scope);
        const out = [];
        for (const r of rows) {
            const permissions = normalizeBotPermissions(r.permissions_json);
            if (permissions.length > 0) {
                out.push({
                    guildId: scope,
                    userId: r.user_id,
                    permissions,
                    updatedBy: r.updated_by,
                    updatedAt: Number(r.updated_at),
                });
            }
        }
        return out;
    }
    clearAllUserPermissions(guildId) {
        const info = this.db.prepare('DELETE FROM bot_permissions WHERE guild_id = ?').run(toGlobalScope(guildId));
        return Number(info.changes ?? 0);
    }
    addBotAdmin(guildId, userId, addedBy) {
        this.setUserPermissions(guildId, userId, [...ALL_BOT_PERMISSIONS], addedBy);
    }
    removeBotAdmin(guildId, userId) {
        const info = this.db
            .prepare('DELETE FROM bot_permissions WHERE guild_id = ? AND user_id = ?')
            .run(toGlobalScope(guildId), userId);
        return Number(info.changes) > 0;
    }
    listBotAdmins(guildId) {
        return this.listUserPermissions(guildId)
            .filter((r) => ALL_BOT_PERMISSIONS.every((p) => r.permissions.includes(p)))
            .map((r) => r.userId);
    }
    isBotAdmin(guildId, userId) {
        const perms = this.getUserPermissions(guildId, userId);
        return ALL_BOT_PERMISSIONS.every((p) => perms.includes(p));
    }
    listTournaments(guildId) {
        const rows = this.db
            .prepare('SELECT name FROM server_tournaments WHERE guild_id = ? ORDER BY name ASC')
            .all(toGlobalScope(guildId));
        return rows.map((r) => r.name);
    }
    addTournament(guildId, rawName, addedBy) {
        const scope = toGlobalScope(guildId);
        const { key, name } = normalizeTournamentName(rawName);
        if (name.length < 2 || name.length > 60) {
            return { ok: false, name, error: 'Tournament name must be 2–60 characters.' };
        }
        const existing = this.db
            .prepare('SELECT 1 FROM server_tournaments WHERE guild_id = ? AND name_key = ?')
            .get(scope, key);
        if (!existing && this.listTournaments(scope).length >= 25) {
            return { ok: false, name, error: 'Maximum 25 global tournaments reached. Remove an old one first.' };
        }
        this.db
            .prepare(`INSERT INTO server_tournaments (guild_id, name_key, name, created_by, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(guild_id, name_key) DO UPDATE SET
           name = excluded.name, created_by = excluded.created_by, created_at = excluded.created_at`)
            .run(scope, key, name, addedBy, Date.now());
        return { ok: true, name };
    }
    removeTournament(guildId, rawName) {
        const { key } = normalizeTournamentName(rawName);
        const info = this.db
            .prepare('DELETE FROM server_tournaments WHERE guild_id = ? AND name_key = ?')
            .run(toGlobalScope(guildId), key);
        return Number(info.changes) > 0;
    }
}
