import type { DatabaseSync } from 'node:sqlite';
import type { DesignTheme, ViewMode } from '../types/match.js';
import { toGlobalScope, type PlayerProfileData, type ProfileField, type ProfilePreset, type ProfilePresetKind } from './types.js';

const FIELD_COL: Record<ProfileField, string> = {
  bio: 'bio',
  avatar: 'avatar_url',
  banner: 'banner_url',
  profile_design: 'profile_design',
  match_design: 'match_design',
  view_mode: 'view_mode',
  badge_limit: 'badge_limit',
};

export class SqliteProfileStore {
  constructor(private readonly db: DatabaseSync) {}

  getProfile(guildId: string, userId: string): PlayerProfileData {
    const scope = toGlobalScope(guildId);
    const row = this.db
      .prepare(
        `SELECT user_id as userId, guild_id as guildId, bio, avatar_url as avatarUrl,
                banner_url as bannerUrl, profile_design as profileDesign, match_design as matchDesign,
                view_mode as viewMode, badge_limit as badgeLimit
         FROM player_profiles WHERE guild_id = ? AND user_id = ?`,
      )
      .get(scope, userId) as
      | { userId: string; guildId: string; bio: string | null; avatarUrl: string | null; bannerUrl: string | null; profileDesign: DesignTheme | null; matchDesign: DesignTheme | null; viewMode: ViewMode | null; badgeLimit: number | null }
      | undefined;
    return {
      userId,
      guildId: scope,
      bio: row?.bio ?? null,
      avatarUrl: row?.avatarUrl ?? null,
      bannerUrl: row?.bannerUrl ?? null,
      profileDesign: row?.profileDesign === 'modern' ? 'modern' : 'legacy',
      matchDesign: row?.matchDesign === 'modern' ? 'modern' : 'legacy',
      viewMode: row?.viewMode === 'mobile' ? 'mobile' : 'pc',
      badgeLimit: typeof row?.badgeLimit === 'number' ? Math.max(0, Math.min(8, row.badgeLimit)) : 5,
    };
  }

  setProfileField(guildId: string, userId: string, field: ProfileField, value: string | null): void {
    const col = FIELD_COL[field];
    const dbVal: string | number | null =
      field === 'badge_limit' ? Math.max(0, Math.min(8, Math.trunc(Number(value ?? 5) || 0))) : value;
    this.db
      .prepare(
        `INSERT INTO player_profiles (user_id, guild_id, ${col}, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, guild_id) DO UPDATE SET
           ${col} = excluded.${col}, updated_at = excluded.updated_at`,
      )
      .run(userId, toGlobalScope(guildId), dbVal, Date.now());
  }

  addProfilePreset(guildId: string, kind: ProfilePresetKind, name: string, url: string, addedBy: string): void {
    this.db
      .prepare(
        `INSERT INTO profile_presets (guild_id, kind, name, url, added_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(guild_id, kind, name) DO UPDATE SET
           url = excluded.url, added_by = excluded.added_by, updated_at = excluded.updated_at`,
      )
      .run(toGlobalScope(guildId), kind, name.trim().toLowerCase(), url, addedBy, Date.now());
  }

  removeProfilePreset(guildId: string, kind: ProfilePresetKind, name: string): boolean {
    const info = this.db
      .prepare('DELETE FROM profile_presets WHERE guild_id = ? AND kind = ? AND name = ?')
      .run(toGlobalScope(guildId), kind, name.trim().toLowerCase());
    return Number(info.changes) > 0;
  }

  listProfilePresets(guildId: string, kind?: ProfilePresetKind): ProfilePreset[] {
    const scope = toGlobalScope(guildId);
    if (kind) {
      return this.db
        .prepare('SELECT guild_id as guildId, kind, name, url FROM profile_presets WHERE guild_id = ? AND kind = ? ORDER BY name ASC')
        .all(scope, kind) as unknown as ProfilePreset[];
    }
    return this.db
      .prepare('SELECT guild_id as guildId, kind, name, url FROM profile_presets WHERE guild_id = ? ORDER BY kind ASC, name ASC')
      .all(scope) as unknown as ProfilePreset[];
  }

  getProfilePreset(guildId: string, kind: ProfilePresetKind, name: string): ProfilePreset | null {
    const row = this.db
      .prepare('SELECT guild_id as guildId, kind, name, url FROM profile_presets WHERE guild_id = ? AND kind = ? AND name = ?')
      .get(toGlobalScope(guildId), kind, name.trim().toLowerCase()) as ProfilePreset | undefined;
    return row ?? null;
  }
}
