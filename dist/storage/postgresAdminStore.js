import { ALL_BOT_PERMISSIONS, GLOBAL_SCOPE_ID, normalizeBotPermissions, normalizeTournamentName, toGlobalScope, } from './types.js';
const IMAGE_KEY_PREFIX = 'img:';
const SETTING_KEY_PREFIX = 'cfg:';
export class PostgresAdminStore {
    pool;
    gifCache = new Map();
    permCache = new Map();
    tournCache = new Map();
    constructor(pool) {
        this.pool = pool;
    }
    async setAssetKey(guildId, rawKey, url, updatedBy) {
        const scope = toGlobalScope(guildId);
        await this.pool.query(`INSERT INTO bot_gifs (guild_id, event_key, url, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (guild_id, event_key) DO UPDATE SET
         url = EXCLUDED.url,
         updated_by = EXCLUDED.updated_by,
         updated_at = EXCLUDED.updated_at`, [scope, rawKey, url, updatedBy, Date.now()]);
        const cached = this.gifCache.get(scope);
        if (cached)
            cached[rawKey] = url;
    }
    async deleteAssetKey(guildId, rawKey) {
        const scope = toGlobalScope(guildId);
        const res = await this.pool.query('DELETE FROM bot_gifs WHERE guild_id = $1 AND event_key = $2 RETURNING event_key', [scope, rawKey]);
        const cached = this.gifCache.get(scope);
        if (cached)
            delete cached[rawKey];
        return res.rows.length > 0;
    }
    async ensureAssetMap(guildId) {
        const scope = toGlobalScope(guildId);
        const cached = this.gifCache.get(scope);
        if (cached)
            return cached;
        const res = await this.pool.query('SELECT event_key, url FROM bot_gifs WHERE guild_id = $1', [scope]);
        const map = {};
        for (const r of res.rows)
            map[r.event_key] = r.url;
        this.gifCache.set(scope, map);
        return map;
    }
    setGif(guildId, eventKey, url, updatedBy) {
        return this.setAssetKey(guildId, eventKey, url, updatedBy);
    }
    deleteGif(guildId, eventKey) {
        return this.deleteAssetKey(guildId, eventKey);
    }
    async listGifs(guildId) {
        const all = await this.ensureAssetMap(guildId);
        const out = {};
        for (const [k, v] of Object.entries(all)) {
            if (!k.startsWith(IMAGE_KEY_PREFIX) && !k.startsWith(SETTING_KEY_PREFIX))
                out[k] = v;
        }
        return out;
    }
    async getBotSetting(key) {
        const map = await this.ensureAssetMap(GLOBAL_SCOPE_ID);
        return map[`${SETTING_KEY_PREFIX}${key}`] ?? null;
    }
    async setBotSetting(key, value, updatedBy) {
        const rawKey = `${SETTING_KEY_PREFIX}${key}`;
        if (value === null || value === '') {
            await this.deleteAssetKey(GLOBAL_SCOPE_ID, rawKey);
            return;
        }
        await this.setAssetKey(GLOBAL_SCOPE_ID, rawKey, value, updatedBy);
    }
    async getStorageSummary() {
        const res = await this.pool.query(`SELECT
        (SELECT COUNT(*) FROM player_career_stats) AS players,
        (SELECT COUNT(*) FROM user_economy) AS eco,
        (SELECT COUNT(*) FROM match_history) AS hist,
        (SELECT COUNT(*) FROM active_matches) AS act,
        (SELECT COUNT(*) FROM server_tournaments) AS tourn`);
        const r = res.rows[0];
        return {
            backend: 'postgres',
            players: Number(r?.players ?? 0),
            economyAccounts: Number(r?.eco ?? 0),
            matchesRecorded: Number(r?.hist ?? 0),
            activeMatches: Number(r?.act ?? 0),
            tournaments: Number(r?.tourn ?? 0),
        };
    }
    async getGif(guildId, eventKey) {
        const map = await this.ensureAssetMap(guildId);
        return map[eventKey] ?? null;
    }
    setImage(guildId, imageKey, url, updatedBy) {
        return this.setAssetKey(guildId, `${IMAGE_KEY_PREFIX}${imageKey}`, url, updatedBy);
    }
    deleteImage(guildId, imageKey) {
        return this.deleteAssetKey(guildId, `${IMAGE_KEY_PREFIX}${imageKey}`);
    }
    async getImage(guildId, imageKey) {
        const map = await this.ensureAssetMap(guildId);
        return map[`${IMAGE_KEY_PREFIX}${imageKey}`] ?? null;
    }
    async listImages(guildId) {
        const all = await this.ensureAssetMap(guildId);
        const out = {};
        for (const [k, v] of Object.entries(all)) {
            if (k.startsWith(IMAGE_KEY_PREFIX))
                out[k.slice(IMAGE_KEY_PREFIX.length)] = v;
        }
        return out;
    }
    async getUserPermissions(guildId, userId) {
        const map = await this.getPermMap(guildId);
        return [...(map.get(userId)?.permissions ?? [])];
    }
    async setUserPermissions(guildId, userId, permissions, updatedBy) {
        const scope = toGlobalScope(guildId);
        const clean = normalizeBotPermissions(permissions);
        const map = await this.getPermMap(scope);
        if (clean.length === 0) {
            await this.pool.query('DELETE FROM bot_permissions WHERE guild_id = $1 AND user_id = $2', [scope, userId]);
            map.delete(userId);
            return;
        }
        const now = Date.now();
        await this.pool.query(`INSERT INTO bot_permissions (guild_id, user_id, permissions_json, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (guild_id, user_id) DO UPDATE SET
         permissions_json = EXCLUDED.permissions_json,
         updated_by = EXCLUDED.updated_by,
         updated_at = EXCLUDED.updated_at`, [scope, userId, JSON.stringify(clean), updatedBy, now]);
        map.set(userId, { guildId: scope, userId, permissions: clean, updatedBy, updatedAt: now });
    }
    async listUserPermissions(guildId) {
        const map = await this.getPermMap(guildId);
        return [...map.values()].map((r) => ({ ...r, permissions: [...r.permissions] }));
    }
    async clearAllUserPermissions(guildId) {
        const scope = toGlobalScope(guildId);
        const res = await this.pool.query('DELETE FROM bot_permissions WHERE guild_id = $1 RETURNING user_id', [scope]);
        this.permCache.set(scope, new Map());
        return res.rows.length;
    }
    async addBotAdmin(guildId, userId, addedBy) {
        await this.setUserPermissions(guildId, userId, [...ALL_BOT_PERMISSIONS], addedBy);
    }
    async removeBotAdmin(guildId, userId) {
        const map = await this.getPermMap(guildId);
        const existed = map.has(userId);
        await this.setUserPermissions(guildId, userId, [], 'system');
        return existed;
    }
    async listBotAdmins(guildId) {
        const map = await this.getPermMap(guildId);
        return [...map.values()]
            .filter((r) => ALL_BOT_PERMISSIONS.every((p) => r.permissions.includes(p)))
            .map((r) => r.userId);
    }
    async isBotAdmin(guildId, userId) {
        const perms = await this.getUserPermissions(guildId, userId);
        return ALL_BOT_PERMISSIONS.every((p) => perms.includes(p));
    }
    async getPermMap(guildId) {
        const scope = toGlobalScope(guildId);
        const cached = this.permCache.get(scope);
        if (cached)
            return cached;
        const res = await this.pool.query('SELECT user_id, permissions_json, updated_by, updated_at FROM bot_permissions WHERE guild_id = $1', [scope]);
        const map = new Map();
        for (const r of res.rows) {
            const permissions = normalizeBotPermissions(r.permissions_json);
            if (permissions.length > 0) {
                map.set(r.user_id, {
                    guildId: scope,
                    userId: r.user_id,
                    permissions,
                    updatedBy: r.updated_by,
                    updatedAt: Number(r.updated_at),
                });
            }
        }
        this.permCache.set(scope, map);
        return map;
    }
    async ensureTournamentMap(guildId) {
        const scope = toGlobalScope(guildId);
        const cached = this.tournCache.get(scope);
        if (cached)
            return cached;
        const res = await this.pool.query('SELECT name_key, name FROM server_tournaments WHERE guild_id = $1 ORDER BY name ASC', [scope]);
        const map = new Map(res.rows.map((r) => [r.name_key, r.name]));
        this.tournCache.set(scope, map);
        return map;
    }
    async listTournaments(guildId) {
        const map = await this.ensureTournamentMap(guildId);
        return [...map.values()].sort((a, b) => a.localeCompare(b));
    }
    async addTournament(guildId, rawName, addedBy) {
        const scope = toGlobalScope(guildId);
        const { key, name } = normalizeTournamentName(rawName);
        if (name.length < 2 || name.length > 60) {
            return { ok: false, name, error: 'Tournament name must be 2–60 characters.' };
        }
        const map = await this.ensureTournamentMap(scope);
        if (!map.has(key) && map.size >= 25) {
            return { ok: false, name, error: 'Maximum 25 global tournaments reached. Remove an old one first.' };
        }
        await this.pool.query(`INSERT INTO server_tournaments (guild_id, name_key, name, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (guild_id, name_key) DO UPDATE SET name = EXCLUDED.name, created_by = EXCLUDED.created_by, created_at = EXCLUDED.created_at`, [scope, key, name, addedBy, Date.now()]);
        map.set(key, name);
        return { ok: true, name };
    }
    async removeTournament(guildId, rawName) {
        const scope = toGlobalScope(guildId);
        const { key } = normalizeTournamentName(rawName);
        const res = await this.pool.query('DELETE FROM server_tournaments WHERE guild_id = $1 AND name_key = $2 RETURNING name_key', [scope, key]);
        this.tournCache.get(scope)?.delete(key);
        return res.rows.length > 0;
    }
}
