import type { Pool, PoolConfig } from 'pg';
import { ECONOMY_TABLES_DDL } from './economySchema.js';
import { migratePostgresToGlobal } from './globalMigration.js';

export function buildPgPoolConfig(
  databaseUrl: string,
  sslRejectUnauthorized = false,
): PoolConfig {
  const parsed = new URL(databaseUrl);
  const sslMode = parsed.searchParams.get('sslmode');
  const wantsSsl = sslMode !== 'disable';

  if (!sslRejectUnauthorized && sslMode) {
    parsed.searchParams.delete('sslmode');
  }

  return {
    connectionString: parsed.toString(),
    max: 8,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000,
    query_timeout: 15_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    ssl: wantsSsl ? { rejectUnauthorized: sslRejectUnauthorized } : false,
  };
}

export const POSTGRES_DDL = `
  CREATE TABLE IF NOT EXISTS active_matches (
    channel_id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL,
    guild_id TEXT NOT NULL,
    state_json JSONB NOT NULL,
    updated_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS match_history (
    id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    team1_name TEXT NOT NULL,
    team2_name TEXT NOT NULL,
    team1_score INTEGER NOT NULL,
    team2_score INTEGER NOT NULL,
    winner_team INTEGER,
    turns_played INTEGER NOT NULL,
    started_at BIGINT,
    finished_at BIGINT NOT NULL,
    summary_json JSONB NOT NULL
  );

  CREATE TABLE IF NOT EXISTS player_career_stats (
    user_id TEXT NOT NULL,
    guild_id TEXT NOT NULL,
    username TEXT NOT NULL,
    matches_played INTEGER NOT NULL DEFAULT 0,
    wins INTEGER NOT NULL DEFAULT 0,
    draws INTEGER NOT NULL DEFAULT 0,
    losses INTEGER NOT NULL DEFAULT 0,
    goals INTEGER NOT NULL DEFAULT 0,
    assists INTEGER NOT NULL DEFAULT 0,
    shots_taken INTEGER NOT NULL DEFAULT 0,
    successful_dribbles INTEGER NOT NULL DEFAULT 0,
    passes_completed INTEGER NOT NULL DEFAULT 0,
    possession_won INTEGER NOT NULL DEFAULT 0,
    possession_lost INTEGER NOT NULL DEFAULT 0,
    saves INTEGER NOT NULL DEFAULT 0,
    interceptions INTEGER NOT NULL DEFAULT 0,
    tackles_won INTEGER NOT NULL DEFAULT 0,
    fouls_committed INTEGER NOT NULL DEFAULT 0,
    fouls_earned INTEGER NOT NULL DEFAULT 0,
    impact_points DOUBLE PRECISION NOT NULL DEFAULT 0,
    rank_points INTEGER NOT NULL DEFAULT 0,
    tournament_rank_points INTEGER NOT NULL DEFAULT 0,
    mvps INTEGER NOT NULL DEFAULT 0,
    penalties_won INTEGER NOT NULL DEFAULT 0,
    penalties_lost INTEGER NOT NULL DEFAULT 0,
    penalty_goals INTEGER NOT NULL DEFAULT 0,
    penalty_saves INTEGER NOT NULL DEFAULT 0,
    tournament_matches INTEGER NOT NULL DEFAULT 0,
    tournament_goals INTEGER NOT NULL DEFAULT 0,
    tournament_assists INTEGER NOT NULL DEFAULT 0,
    tournament_saves INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, guild_id)
  );

  CREATE INDEX IF NOT EXISTS idx_player_career_stats_guild
    ON player_career_stats (guild_id);
  CREATE INDEX IF NOT EXISTS idx_player_career_stats_guild_impact
    ON player_career_stats (guild_id, impact_points DESC, wins DESC, goals DESC);
  CREATE INDEX IF NOT EXISTS idx_match_history_guild_fin
    ON match_history (guild_id, finished_at DESC);

  CREATE TABLE IF NOT EXISTS bot_gifs (
    guild_id TEXT NOT NULL,
    event_key TEXT NOT NULL,
    url TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (guild_id, event_key)
  );

  CREATE TABLE IF NOT EXISTS bot_admins (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    added_by TEXT NOT NULL,
    added_at BIGINT NOT NULL,
    PRIMARY KEY (guild_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS bot_permissions (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    permissions_json TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (guild_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS server_tournaments (
    guild_id TEXT NOT NULL,
    name_key TEXT NOT NULL,
    name TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (guild_id, name_key)
  );

  CREATE TABLE IF NOT EXISTS player_profiles (
    user_id TEXT NOT NULL,
    guild_id TEXT NOT NULL,
    bio TEXT,
    avatar_url TEXT,
    banner_url TEXT,
    profile_design TEXT NOT NULL DEFAULT 'legacy',
    match_design TEXT NOT NULL DEFAULT 'legacy',
    view_mode TEXT NOT NULL DEFAULT 'pc',
    badge_limit INTEGER NOT NULL DEFAULT 5,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (user_id, guild_id)
  );

  CREATE TABLE IF NOT EXISTS profile_presets (
    guild_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    added_by TEXT NOT NULL,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (guild_id, kind, name)
  );
`;

const LEGACY_COLUMN_MIGRATIONS: ReadonlyArray<{ table: string; col: string; sql: string }> = [
  { table: 'player_career_stats', col: 'successful_dribbles', sql: 'ALTER TABLE player_career_stats ADD COLUMN IF NOT EXISTS successful_dribbles INTEGER NOT NULL DEFAULT 0' },
  { table: 'player_career_stats', col: 'passes_completed', sql: 'ALTER TABLE player_career_stats ADD COLUMN IF NOT EXISTS passes_completed INTEGER NOT NULL DEFAULT 0' },
  { table: 'player_career_stats', col: 'possession_won', sql: 'ALTER TABLE player_career_stats ADD COLUMN IF NOT EXISTS possession_won INTEGER NOT NULL DEFAULT 0' },
  { table: 'player_career_stats', col: 'possession_lost', sql: 'ALTER TABLE player_career_stats ADD COLUMN IF NOT EXISTS possession_lost INTEGER NOT NULL DEFAULT 0' },
  { table: 'player_career_stats', col: 'fouls_earned', sql: 'ALTER TABLE player_career_stats ADD COLUMN IF NOT EXISTS fouls_earned INTEGER NOT NULL DEFAULT 0' },
  { table: 'player_career_stats', col: 'impact_points', sql: 'ALTER TABLE player_career_stats ADD COLUMN IF NOT EXISTS impact_points DOUBLE PRECISION NOT NULL DEFAULT 0' },
  { table: 'player_career_stats', col: 'rank_points', sql: 'ALTER TABLE player_career_stats ADD COLUMN IF NOT EXISTS rank_points INTEGER NOT NULL DEFAULT 0' },
  { table: 'player_career_stats', col: 'tournament_rank_points', sql: 'ALTER TABLE player_career_stats ADD COLUMN IF NOT EXISTS tournament_rank_points INTEGER NOT NULL DEFAULT 0' },
  { table: 'player_career_stats', col: 'mvps', sql: 'ALTER TABLE player_career_stats ADD COLUMN IF NOT EXISTS mvps INTEGER NOT NULL DEFAULT 0' },
  { table: 'player_career_stats', col: 'penalties_won', sql: 'ALTER TABLE player_career_stats ADD COLUMN IF NOT EXISTS penalties_won INTEGER NOT NULL DEFAULT 0' },
  { table: 'player_career_stats', col: 'penalties_lost', sql: 'ALTER TABLE player_career_stats ADD COLUMN IF NOT EXISTS penalties_lost INTEGER NOT NULL DEFAULT 0' },
  { table: 'player_career_stats', col: 'penalty_goals', sql: 'ALTER TABLE player_career_stats ADD COLUMN IF NOT EXISTS penalty_goals INTEGER NOT NULL DEFAULT 0' },
  { table: 'player_career_stats', col: 'penalty_saves', sql: 'ALTER TABLE player_career_stats ADD COLUMN IF NOT EXISTS penalty_saves INTEGER NOT NULL DEFAULT 0' },
  { table: 'player_career_stats', col: 'tournament_matches', sql: 'ALTER TABLE player_career_stats ADD COLUMN IF NOT EXISTS tournament_matches INTEGER NOT NULL DEFAULT 0' },
  { table: 'player_career_stats', col: 'tournament_goals', sql: 'ALTER TABLE player_career_stats ADD COLUMN IF NOT EXISTS tournament_goals INTEGER NOT NULL DEFAULT 0' },
  { table: 'player_career_stats', col: 'tournament_assists', sql: 'ALTER TABLE player_career_stats ADD COLUMN IF NOT EXISTS tournament_assists INTEGER NOT NULL DEFAULT 0' },
  { table: 'player_career_stats', col: 'tournament_saves', sql: 'ALTER TABLE player_career_stats ADD COLUMN IF NOT EXISTS tournament_saves INTEGER NOT NULL DEFAULT 0' },
  { table: 'player_profiles', col: 'profile_design', sql: "ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS profile_design TEXT NOT NULL DEFAULT 'legacy'" },
  { table: 'player_profiles', col: 'match_design', sql: "ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS match_design TEXT NOT NULL DEFAULT 'legacy'" },
  { table: 'player_profiles', col: 'view_mode', sql: "ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS view_mode TEXT NOT NULL DEFAULT 'pc'" },
  { table: 'player_profiles', col: 'badge_limit', sql: 'ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS badge_limit INTEGER NOT NULL DEFAULT 5' },
  { table: 'user_economy', col: 'last_give_at', sql: 'ALTER TABLE user_economy ADD COLUMN IF NOT EXISTS last_give_at BIGINT NOT NULL DEFAULT 0' },
  { table: 'guild_feature_settings', col: 'give_limit_enabled', sql: 'ALTER TABLE guild_feature_settings ADD COLUMN IF NOT EXISTS give_limit_enabled INTEGER NOT NULL DEFAULT 1' },
  { table: 'guild_feature_settings', col: 'give_limit_amount', sql: 'ALTER TABLE guild_feature_settings ADD COLUMN IF NOT EXISTS give_limit_amount INTEGER NOT NULL DEFAULT 30000' },
  { table: 'guild_feature_settings', col: 'lfm_role_id', sql: 'ALTER TABLE guild_feature_settings ADD COLUMN IF NOT EXISTS lfm_role_id TEXT' },
  { table: 'guild_feature_settings', col: 'last_lfm_at', sql: 'ALTER TABLE guild_feature_settings ADD COLUMN IF NOT EXISTS last_lfm_at BIGINT NOT NULL DEFAULT 0' },
  { table: 'guild_feature_settings', col: 'hall_of_fame_channel_id', sql: 'ALTER TABLE guild_feature_settings ADD COLUMN IF NOT EXISTS hall_of_fame_channel_id TEXT' },
];

async function applyMissingLegacyColumns(pool: Pool): Promise<void> {
  const res = await pool.query<{ table_name: string; column_name: string }>(
    `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name IN ('player_career_stats', 'player_profiles', 'user_economy', 'guild_feature_settings')`,
  );
  if (res.rows.length === 0) return;
  const existing = new Set(res.rows.map((r) => `${r.table_name}.${r.column_name}`));
  const hadRankPoints = existing.has('player_career_stats.rank_points');
  for (const m of LEGACY_COLUMN_MIGRATIONS) {
    if (!existing.has(`${m.table}.${m.col}`)) await pool.query(m.sql);
  }
  if (!hadRankPoints) {
    await pool.query('UPDATE player_career_stats SET rank_points = GREATEST(0, ROUND(impact_points / 10.0)::int) WHERE impact_points > 0');
  }
  await pool.query("ALTER TABLE player_profiles ALTER COLUMN profile_design SET DEFAULT 'legacy'");
  await pool.query("ALTER TABLE player_profiles ALTER COLUMN match_design SET DEFAULT 'legacy'");
}

export async function initPostgresSchema(pool: Pool): Promise<void> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      await pool.query(POSTGRES_DDL);
      await pool.query(ECONOMY_TABLES_DDL);
      await applyMissingLegacyColumns(pool);
      await migratePostgresToGlobal(pool);
      return;
    } catch (err) {
      lastErr = err;
      if (attempt < 4) await new Promise((r) => setTimeout(r, attempt * 1000));
    }
  }
  throw lastErr;
}
