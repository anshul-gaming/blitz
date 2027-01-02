export const ECONOMY_TABLES_DDL = `
  CREATE TABLE IF NOT EXISTS user_economy (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    cash BIGINT NOT NULL DEFAULT 5000,
    tokens INTEGER NOT NULL DEFAULT 0,
    stamina INTEGER NOT NULL DEFAULT 5,
    stamina_updated_at BIGINT NOT NULL DEFAULT 0,
    daily_streak INTEGER NOT NULL DEFAULT 0,
    last_daily_at BIGINT NOT NULL DEFAULT 0,
    last_weekly_at BIGINT NOT NULL DEFAULT 0,
    last_monthly_at BIGINT NOT NULL DEFAULT 0,
    last_give_at BIGINT NOT NULL DEFAULT 0,
    goal_celeb_url TEXT,
    hattrick_celeb_url TEXT,
    save_celeb_url TEXT,
    PRIMARY KEY (guild_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS user_inventory (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    item_kind TEXT NOT NULL,
    item_key TEXT NOT NULL,
    acquired_at BIGINT NOT NULL,
    PRIMARY KEY (guild_id, user_id, item_kind, item_key)
  );

  CREATE TABLE IF NOT EXISTS user_badges (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    badge_id TEXT NOT NULL,
    awarded_by TEXT NOT NULL,
    awarded_at BIGINT NOT NULL,
    PRIMARY KEY (guild_id, user_id, badge_id)
  );

  CREATE TABLE IF NOT EXISTS daily_quests (
    guild_id TEXT NOT NULL,
    quest_date TEXT NOT NULL,
    slot_idx INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    stat_type TEXT NOT NULL,
    target_value INTEGER NOT NULL,
    reward_bfc INTEGER NOT NULL,
    PRIMARY KEY (guild_id, quest_date, slot_idx)
  );

  CREATE TABLE IF NOT EXISTS user_quest_progress (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    quest_date TEXT NOT NULL,
    slot_idx INTEGER NOT NULL,
    progress INTEGER NOT NULL DEFAULT 0,
    claimed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, user_id, quest_date, slot_idx)
  );

  CREATE TABLE IF NOT EXISTS predictions (
    id BIGINT NOT NULL,
    guild_id TEXT NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'OPEN',
    questions_json TEXT NOT NULL,
    correct_answers_json TEXT,
    created_by TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (guild_id, id)
  );

  CREATE TABLE IF NOT EXISTS prediction_entries (
    prediction_id BIGINT NOT NULL,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    answers_json TEXT NOT NULL,
    points_awarded INTEGER NOT NULL DEFAULT 0,
    submitted_at BIGINT NOT NULL,
    PRIMARY KEY (guild_id, prediction_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS fantasy_settings (
    guild_id TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 0,
    max_players INTEGER NOT NULL DEFAULT 3
  );

  CREATE TABLE IF NOT EXISTS fantasy_teams (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    team_name TEXT NOT NULL,
    roster_json TEXT NOT NULL,
    total_points REAL NOT NULL DEFAULT 0,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (guild_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS topgg_settings (
    guild_id TEXT PRIMARY KEY,
    unlocked INTEGER NOT NULL DEFAULT 0,
    reward_bfc INTEGER NOT NULL DEFAULT 2500,
    weekend_bonus INTEGER NOT NULL DEFAULT 1,
    vote_url TEXT
  );

  CREATE TABLE IF NOT EXISTS topgg_votes (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    total_votes INTEGER NOT NULL DEFAULT 0,
    vote_streak INTEGER NOT NULL DEFAULT 0,
    last_vote_at BIGINT NOT NULL DEFAULT 0,
    reminder_opt_in INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS economy_admins (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    added_by TEXT NOT NULL,
    added_at BIGINT NOT NULL,
    PRIMARY KEY (guild_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS blacklisted_users (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    reason TEXT,
    added_by TEXT NOT NULL,
    added_at BIGINT NOT NULL,
    PRIMARY KEY (guild_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS guild_feature_settings (
    guild_id TEXT PRIMARY KEY,
    five_v_five_enabled INTEGER NOT NULL DEFAULT 0,
    earn_limit_enabled INTEGER NOT NULL DEFAULT 0,
    daily_earn_cap_bfc INTEGER NOT NULL DEFAULT 25000,
    give_limit_enabled INTEGER NOT NULL DEFAULT 1,
    give_limit_amount INTEGER NOT NULL DEFAULT 30000,
    lfm_role_id TEXT,
    last_lfm_at BIGINT NOT NULL DEFAULT 0,
    hall_of_fame_channel_id TEXT
  );

  CREATE TABLE IF NOT EXISTS user_daily_earn (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    earn_date TEXT NOT NULL,
    earned_bfc INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, user_id, earn_date)
  );

  CREATE TABLE IF NOT EXISTS user_reminder_prefs (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS cooldown_reminders (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    notify_at BIGINT NOT NULL,
    sent INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, user_id, kind)
  );

  CREATE TABLE IF NOT EXISTS custom_shop_items (
    guild_id TEXT NOT NULL,
    item_key TEXT NOT NULL,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    price_bsc INTEGER NOT NULL,
    description TEXT NOT NULL,
    asset_path TEXT,
    created_by TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (guild_id, item_key)
  );

  CREATE INDEX IF NOT EXISTS idx_user_inventory_guild_user
    ON user_inventory (guild_id, user_id, acquired_at DESC);
  CREATE INDEX IF NOT EXISTS idx_fantasy_teams_guild_pts
    ON fantasy_teams (guild_id, total_points DESC);
  CREATE INDEX IF NOT EXISTS idx_cooldown_reminders_due
    ON cooldown_reminders (notify_at, sent);

  CREATE TABLE IF NOT EXISTS user_stadiums (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    stadium_name TEXT NOT NULL,
    matches_played INTEGER NOT NULL DEFAULT 1,
    last_played_at BIGINT NOT NULL,
    PRIMARY KEY (guild_id, user_id, stadium_name)
  );

  CREATE TABLE IF NOT EXISTS rank_reward_claims (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    track TEXT NOT NULL,
    tier_id TEXT NOT NULL,
    claimed_at BIGINT NOT NULL,
    PRIMARY KEY (guild_id, user_id, track, tier_id)
  );

  CREATE TABLE IF NOT EXISTS minigame_stats (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    username TEXT NOT NULL DEFAULT '',
    arcade_wins INTEGER NOT NULL DEFAULT 0,
    arcade_losses INTEGER NOT NULL DEFAULT 0,
    arcade_goals INTEGER NOT NULL DEFAULT 0,
    full1v1_wins INTEGER NOT NULL DEFAULT 0,
    full1v1_draws INTEGER NOT NULL DEFAULT 0,
    full1v1_losses INTEGER NOT NULL DEFAULT 0,
    full1v1_goals INTEGER NOT NULL DEFAULT 0,
    full1v1_saves INTEGER NOT NULL DEFAULT 0,
    pen_wins INTEGER NOT NULL DEFAULT 0,
    pen_losses INTEGER NOT NULL DEFAULT 0,
    pen_goals INTEGER NOT NULL DEFAULT 0,
    pen_saves INTEGER NOT NULL DEFAULT 0,
    wagers_won INTEGER NOT NULL DEFAULT 0,
    wagers_total INTEGER NOT NULL DEFAULT 0,
    wager_net_bfc BIGINT NOT NULL DEFAULT 0,
    updated_at BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, user_id)
  );
`;
