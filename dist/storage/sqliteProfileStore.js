const FIELD_COL = {
    bio: 'bio',
    avatar: 'avatar_url',
    banner: 'banner_url',
    profile_design: 'profile_design',
    match_design: 'match_design',
    view_mode: 'view_mode',
    badge_limit: 'badge_limit',
};
export class SqliteProfileStore {
    db;
    constructor(db) {
        this.db = db;
    }
    getProfile(guildId, userId) {
        const row = this.db
            .prepare(`SELECT user_id as userId, guild_id as guildId, bio, avatar_url as avatarUrl,
                banner_url as bannerUrl, profile_design as profileDesign, match_design as matchDesign,
                view_mode as viewMode, badge_limit as badgeLimit
         FROM player_profiles WHERE guild_id = ? AND user_id = ?`)
            .get(guildId, userId);
        return {
            userId,
            guildId,
            bio: row?.bio ?? null,
            avatarUrl: row?.avatarUrl ?? null,
            bannerUrl: row?.bannerUrl ?? null,
            profileDesign: row?.profileDesign === 'modern' ? 'modern' : 'legacy',
            matchDesign: row?.matchDesign === 'modern' ? 'modern' : 'legacy',
            viewMode: row?.viewMode === 'mobile' ? 'mobile' : 'pc',
            badgeLimit: typeof row?.badgeLimit === 'number' ? Math.max(0, Math.min(8, row.badgeLimit)) : 5,
        };
    }
    setProfileField(guildId, userId, field, value) {
        const col = FIELD_COL[field];
        const dbVal = field === 'badge_limit' ? Math.max(0, Math.min(8, Math.trunc(Number(value ?? 5) || 0))) : value;
        this.db
            .prepare(`INSERT INTO player_profiles (user_id, guild_id, ${col}, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, guild_id) DO UPDATE SET
           ${col} = excluded.${col}, updated_at = excluded.updated_at`)
            .run(userId, guildId, dbVal, Date.now());
    }
    addProfilePreset(guildId, kind, name, url, addedBy) {
        this.db
            .prepare(`INSERT INTO profile_presets (guild_id, kind, name, url, added_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(guild_id, kind, name) DO UPDATE SET
           url = excluded.url, added_by = excluded.added_by, updated_at = excluded.updated_at`)
            .run(guildId, kind, name.trim().toLowerCase(), url, addedBy, Date.now());
    }
    removeProfilePreset(guildId, kind, name) {
        const info = this.db
            .prepare('DELETE FROM profile_presets WHERE guild_id = ? AND kind = ? AND name = ?')
            .run(guildId, kind, name.trim().toLowerCase());
        return Number(info.changes) > 0;
    }
    listProfilePresets(guildId, kind) {
        if (kind) {
            return this.db
                .prepare('SELECT guild_id as guildId, kind, name, url FROM profile_presets WHERE guild_id = ? AND kind = ? ORDER BY name ASC')
                .all(guildId, kind);
        }
        return this.db
            .prepare('SELECT guild_id as guildId, kind, name, url FROM profile_presets WHERE guild_id = ? ORDER BY kind ASC, name ASC')
            .all(guildId);
    }
    getProfilePreset(guildId, kind, name) {
        const row = this.db
            .prepare('SELECT guild_id as guildId, kind, name, url FROM profile_presets WHERE guild_id = ? AND kind = ? AND name = ?')
            .get(guildId, kind, name.trim().toLowerCase());
        return row ?? null;
    }
}
