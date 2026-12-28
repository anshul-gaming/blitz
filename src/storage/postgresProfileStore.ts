import type { Pool } from 'pg';
import type { DesignTheme, ViewMode } from '../types/match.js';
import type { PlayerProfileData, ProfileField, ProfilePreset, ProfilePresetKind } from './types.js';

const FIELD_COL: Record<ProfileField, string> = {
  bio: 'bio',
  avatar: 'avatar_url',
  banner: 'banner_url',
  profile_design: 'profile_design',
  match_design: 'match_design',
  view_mode: 'view_mode',
  badge_limit: 'badge_limit',
};

export class PostgresProfileStore {
  private readonly presetCache = new Map<string, ProfilePreset[]>();

  constructor(private readonly pool: Pool) {}

  async getProfile(guildId: string, userId: string): Promise<PlayerProfileData> {
    const res = await this.pool.query<{
      userId: string;
      guildId: string;
      bio: string | null;
      avatarUrl: string | null;
      bannerUrl: string | null;
      profileDesign: DesignTheme | null;
      matchDesign: DesignTheme | null;
      viewMode: ViewMode | null;
      badgeLimit: number | null;
    }>(
      `SELECT user_id as "userId", guild_id as "guildId", bio, avatar_url as "avatarUrl",
              banner_url as "bannerUrl", profile_design as "profileDesign", match_design as "matchDesign",
              view_mode as "viewMode", badge_limit as "badgeLimit"
       FROM player_profiles WHERE guild_id = $1 AND user_id = $2`,
      [guildId, userId],
    );
    const row = res.rows[0];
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

  async setProfileField(
    guildId: string,
    userId: string,
    field: ProfileField,
    value: string | null,
  ): Promise<void> {
    const col = FIELD_COL[field];
    const dbVal: string | number | null =
      field === 'badge_limit' ? Math.max(0, Math.min(8, Math.trunc(Number(value ?? 5) || 0))) : value;
    await this.pool.query(
      `INSERT INTO player_profiles (user_id, guild_id, ${col}, updated_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, guild_id) DO UPDATE SET
         ${col} = EXCLUDED.${col},
         updated_at = EXCLUDED.updated_at`,
      [userId, guildId, dbVal, Date.now()],
    );
  }

  async addProfilePreset(
    guildId: string,
    kind: ProfilePresetKind,
    name: string,
    url: string,
    addedBy: string,
  ): Promise<void> {
    const normalized = name.trim().toLowerCase();
    await this.pool.query(
      `INSERT INTO profile_presets (guild_id, kind, name, url, added_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (guild_id, kind, name) DO UPDATE SET
         url = EXCLUDED.url, added_by = EXCLUDED.added_by, updated_at = EXCLUDED.updated_at`,
      [guildId, kind, normalized, url, addedBy, Date.now()],
    );
    this.presetCache.delete(guildId);
  }

  async removeProfilePreset(guildId: string, kind: ProfilePresetKind, name: string): Promise<boolean> {
    const res = await this.pool.query(
      'DELETE FROM profile_presets WHERE guild_id = $1 AND kind = $2 AND name = $3 RETURNING name',
      [guildId, kind, name.trim().toLowerCase()],
    );
    this.presetCache.delete(guildId);
    return res.rows.length > 0;
  }

  async listProfilePresets(guildId: string, kind?: ProfilePresetKind): Promise<ProfilePreset[]> {
    let all = this.presetCache.get(guildId);
    if (!all) {
      const res = await this.pool.query<ProfilePreset>(
        'SELECT guild_id as "guildId", kind, name, url FROM profile_presets WHERE guild_id = $1 ORDER BY kind ASC, name ASC',
        [guildId],
      );
      if (this.presetCache.size > 500) this.presetCache.clear();
      all = res.rows;
      this.presetCache.set(guildId, all);
    }
    return kind ? all.filter((p) => p.kind === kind) : all;
  }

  async getProfilePreset(guildId: string, kind: ProfilePresetKind, name: string): Promise<ProfilePreset | null> {
    const res = await this.pool.query<ProfilePreset>(
      'SELECT guild_id as "guildId", kind, name, url FROM profile_presets WHERE guild_id = $1 AND kind = $2 AND name = $3',
      [guildId, kind, name.trim().toLowerCase()],
    );
    return res.rows[0] ?? null;
  }
}
