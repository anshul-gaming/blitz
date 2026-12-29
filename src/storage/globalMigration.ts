import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { Pool, PoolClient } from 'pg';
import { GLOBAL_SCOPE_ID } from './types.js';

const OFFICIAL_GUILD_ID = '1529222262585299097';

interface MigrationRunner {
  isPg: boolean;
  all<T>(sql: string, params?: unknown[]): Promise<T[]>;
  run(sql: string, params?: unknown[]): Promise<void>;
}

function toPgSql(sql: string): string {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

const cleanSqliteParams = (p: unknown[]): SQLInputValue[] => p.map((v) => (v === undefined ? null : (v as SQLInputValue)));

const CAREER_SUM_COLS = [
  'matches_played', 'wins', 'draws', 'losses', 'goals', 'assists', 'shots_taken',
  'successful_dribbles', 'passes_completed', 'possession_won', 'possession_lost',
  'saves', 'interceptions', 'tackles_won', 'fouls_committed', 'fouls_earned',
  'impact_points', 'rank_points', 'tournament_rank_points', 'mvps',
  'penalties_won', 'penalties_lost', 'penalty_goals', 'penalty_saves',
  'tournament_matches', 'tournament_goals', 'tournament_assists', 'tournament_saves',
] as const;

const COPY_FIRST_TABLES: ReadonlyArray<{
  table: string;
  cols: string;
  conflict: string;
  orderBy: string;
  orderNeedsOfficial?: boolean;
}> = [
  { table: 'bot_gifs', cols: 'event_key, url, updated_by, updated_at', conflict: '(guild_id, event_key)', orderBy: '(guild_id = ?) DESC, updated_at DESC', orderNeedsOfficial: true },
  { table: 'bot_admins', cols: 'user_id, added_by, added_at', conflict: '(guild_id, user_id)', orderBy: '(guild_id = ?) DESC, added_at ASC', orderNeedsOfficial: true },
  { table: 'server_tournaments', cols: 'name_key, name, created_by, created_at', conflict: '(guild_id, name_key)', orderBy: '(guild_id = ?) DESC, created_at DESC', orderNeedsOfficial: true },
  { table: 'profile_presets', cols: 'kind, name, url, added_by, updated_at', conflict: '(guild_id, kind, name)', orderBy: '(guild_id = ?) DESC, updated_at DESC', orderNeedsOfficial: true },
  { table: 'user_inventory', cols: 'user_id, item_kind, item_key, acquired_at', conflict: '(guild_id, user_id, item_kind, item_key)', orderBy: 'acquired_at ASC' },
  { table: 'user_badges', cols: 'user_id, badge_id, awarded_by, awarded_at', conflict: '(guild_id, user_id, badge_id)', orderBy: 'awarded_at ASC' },
  { table: 'daily_quests', cols: 'quest_date, slot_idx, title, description, stat_type, target_value, reward_bfc', conflict: '(guild_id, quest_date, slot_idx)', orderBy: '(guild_id = ?) DESC', orderNeedsOfficial: true },
  { table: 'fantasy_settings', cols: 'enabled, max_players', conflict: '(guild_id)', orderBy: '(guild_id = ?) DESC, enabled DESC', orderNeedsOfficial: true },
  { table: 'fantasy_teams', cols: 'user_id, team_name, roster_json, total_points, updated_at', conflict: '(guild_id, user_id)', orderBy: '(guild_id = ?) DESC, total_points DESC, updated_at DESC', orderNeedsOfficial: true },
  { table: 'topgg_settings', cols: 'unlocked, reward_bfc, weekend_bonus, vote_url', conflict: '(guild_id)', orderBy: '(guild_id = ?) DESC, unlocked DESC', orderNeedsOfficial: true },
  { table: 'economy_admins', cols: 'user_id, added_by, added_at', conflict: '(guild_id, user_id)', orderBy: '(guild_id = ?) DESC, added_at ASC', orderNeedsOfficial: true },
  { table: 'blacklisted_users', cols: 'user_id, reason, added_by, added_at', conflict: '(guild_id, user_id)', orderBy: '(guild_id = ?) DESC, added_at ASC', orderNeedsOfficial: true },
  { table: 'custom_shop_items', cols: 'item_key, kind, name, price_bsc, description, asset_path, created_by, created_at', conflict: '(guild_id, item_key)', orderBy: '(guild_id = ?) DESC, created_at DESC', orderNeedsOfficial: true },
  { table: 'rank_reward_claims', cols: 'user_id, track, tier_id, claimed_at', conflict: '(guild_id, user_id, track, tier_id)', orderBy: 'claimed_at ASC' },
];

const CHECK_TABLES = [
  'player_career_stats', 'user_economy', 'player_profiles', 'bot_permissions',
  'predictions', 'user_quest_progress', 'topgg_votes', 'user_daily_earn',
  'user_reminder_prefs', 'cooldown_reminders', 'user_stadiums',
  ...COPY_FIRST_TABLES.map((t) => t.table),
] as const;

const scalarMax = (isPg: boolean, a: string, b: string) => (isPg ? `GREATEST(${a}, ${b})` : `MAX(${a}, ${b})`);

async function findDirtyTables(r: MigrationRunner): Promise<Set<string>> {
  const parts = CHECK_TABLES.map((t) => `SELECT '${t}' AS t WHERE EXISTS (SELECT 1 FROM ${t} WHERE guild_id <> ?)`);
  parts.push(
    `SELECT 'guild_feature_settings' AS t WHERE NOT EXISTS (SELECT 1 FROM guild_feature_settings WHERE guild_id = ?) AND EXISTS (SELECT 1 FROM guild_feature_settings WHERE guild_id <> ?)`,
  );
  const params = [...CHECK_TABLES.map(() => GLOBAL_SCOPE_ID), GLOBAL_SCOPE_ID, GLOBAL_SCOPE_ID];
  const rows = await r.all<{ t: string }>(parts.join(' UNION ALL '), params);
  return new Set(rows.map((x) => x.t));
}

async function mergeCareerStats(r: MigrationRunner): Promise<void> {
  const cols = CAREER_SUM_COLS.join(', ');
  const sums = CAREER_SUM_COLS.map((c) => `SUM(${c})`).join(', ');
  const updates = CAREER_SUM_COLS.map((c) => `${c} = player_career_stats.${c} + excluded.${c}`).join(', ');
  await r.run(
    `INSERT INTO player_career_stats (user_id, guild_id, username, ${cols})
     SELECT user_id, ?, COALESCE(MAX(CASE WHEN guild_id = ? THEN username END), MAX(username)), ${sums}
     FROM player_career_stats WHERE guild_id <> ? GROUP BY user_id
     ON CONFLICT (user_id, guild_id) DO UPDATE SET
       username = CASE WHEN player_career_stats.username = '' THEN excluded.username ELSE player_career_stats.username END,
       ${updates}`,
    [GLOBAL_SCOPE_ID, OFFICIAL_GUILD_ID, GLOBAL_SCOPE_ID],
  );
  await r.run('DELETE FROM player_career_stats WHERE guild_id <> ?', [GLOBAL_SCOPE_ID]);
}

async function mergeEconomy(r: MigrationRunner): Promise<void> {
  type Row = Record<string, string | number | null>;
  const rows = await r.all<Row>(
    `SELECT * FROM user_economy WHERE user_id IN (SELECT DISTINCT user_id FROM user_economy WHERE guild_id <> ?)`,
    [GLOBAL_SCOPE_ID],
  );
  const byUser = new Map<string, Row[]>();
  for (const row of rows) {
    const u = String(row.user_id);
    const list = byUser.get(u) ?? [];
    list.push(row);
    byUser.set(u, list);
  }
  const rank = (g: unknown) => (g === GLOBAL_SCOPE_ID ? 0 : g === OFFICIAL_GUILD_ID ? 1 : 2);
  const isActive = (row: Row) =>
    Number(row.cash ?? 5000) !== 5000 || Number(row.tokens ?? 0) > 0 || Number(row.daily_streak ?? 0) > 0 ||
    Number(row.last_daily_at ?? 0) > 0 || Number(row.last_weekly_at ?? 0) > 0 ||
    Number(row.last_monthly_at ?? 0) > 0 || Number(row.last_give_at ?? 0) > 0 ||
    Boolean(row.goal_celeb_url || row.hattrick_celeb_url || row.save_celeb_url);

  for (const [userId, list] of byUser) {
    list.sort((a, b) => rank(a.guild_id) - rank(b.guild_id) || Number(b.cash ?? 0) - Number(a.cash ?? 0));
    const active = list.filter(isActive);
    const base = active[0] ?? list[0]!;
    let cash = Number(base.cash ?? 5000);
    for (const extra of active.slice(1)) cash += Math.max(0, Number(extra.cash ?? 5000) - 5000);
    const tokens = active.reduce((s, x) => s + Number(x.tokens ?? 0), 0);
    const maxNum = (k: string) => list.reduce((m, x) => Math.max(m, Number(x[k] ?? 0)), 0);
    const pickStr = (k: string) => (list.find((x) => x[k])?.[k] as string | undefined) ?? null;
    await r.run(
      `INSERT INTO user_economy (guild_id, user_id, cash, tokens, stamina, stamina_updated_at, daily_streak, last_daily_at, last_weekly_at, last_monthly_at, last_give_at, goal_celeb_url, hattrick_celeb_url, save_celeb_url)
       VALUES (?, ?, ?, ?, 5, 0, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (guild_id, user_id) DO UPDATE SET
         cash = excluded.cash, tokens = excluded.tokens, daily_streak = excluded.daily_streak,
         last_daily_at = excluded.last_daily_at, last_weekly_at = excluded.last_weekly_at,
         last_monthly_at = excluded.last_monthly_at, last_give_at = excluded.last_give_at,
         goal_celeb_url = excluded.goal_celeb_url, hattrick_celeb_url = excluded.hattrick_celeb_url,
         save_celeb_url = excluded.save_celeb_url`,
      [
        GLOBAL_SCOPE_ID, userId, cash, tokens,
        maxNum('daily_streak'), maxNum('last_daily_at'), maxNum('last_weekly_at'),
        maxNum('last_monthly_at'), maxNum('last_give_at'),
        pickStr('goal_celeb_url'), pickStr('hattrick_celeb_url'), pickStr('save_celeb_url'),
      ],
    );
  }
  await r.run('DELETE FROM user_economy WHERE guild_id <> ?', [GLOBAL_SCOPE_ID]);
}

async function mergeProfilesAndPermissions(r: MigrationRunner, dirty: Set<string>): Promise<void> {
  if (dirty.has('player_profiles')) {
    type PRow = Record<string, string | number | null>;
    const rows = await r.all<PRow>(
      `SELECT * FROM player_profiles WHERE user_id IN (SELECT DISTINCT user_id FROM player_profiles WHERE guild_id <> ?)
       ORDER BY (guild_id = ?) DESC, (guild_id = ?) DESC, updated_at DESC`,
      [GLOBAL_SCOPE_ID, GLOBAL_SCOPE_ID, OFFICIAL_GUILD_ID],
    );
    const byUser = new Map<string, PRow[]>();
    for (const row of rows) byUser.set(String(row.user_id), [...(byUser.get(String(row.user_id)) ?? []), row]);
    for (const [userId, list] of byUser) {
      const f = list[0]!;
      const pick = (k: string) => (list.find((x) => x[k])?.[k] as string | undefined) ?? null;
      const updatedAt = list.reduce((m, x) => Math.max(m, Number(x.updated_at ?? 0)), 0);
      await r.run(
        `INSERT INTO player_profiles (user_id, guild_id, bio, avatar_url, banner_url, profile_design, match_design, view_mode, badge_limit, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, guild_id) DO UPDATE SET
           bio = excluded.bio, avatar_url = excluded.avatar_url, banner_url = excluded.banner_url,
           profile_design = excluded.profile_design, match_design = excluded.match_design,
           view_mode = excluded.view_mode, badge_limit = excluded.badge_limit, updated_at = excluded.updated_at`,
        [userId, GLOBAL_SCOPE_ID, pick('bio'), pick('avatar_url'), pick('banner_url'), f.profile_design ?? 'legacy', f.match_design ?? 'legacy', f.view_mode ?? 'pc', Number(f.badge_limit ?? 5), updatedAt],
      );
    }
    await r.run('DELETE FROM player_profiles WHERE guild_id <> ?', [GLOBAL_SCOPE_ID]);
  }
  if (dirty.has('bot_permissions')) {
    const rows = await r.all<{ guild_id: string; user_id: string; permissions_json: string; updated_by: string; updated_at: number | string }>(
      'SELECT guild_id, user_id, permissions_json, updated_by, updated_at FROM bot_permissions ORDER BY (guild_id = ?) DESC, updated_at DESC',
      [GLOBAL_SCOPE_ID],
    );
    const merged = new Map<string, { perms: Set<string>; by: string; at: number }>();
    for (const row of rows) {
      const cur = merged.get(row.user_id) ?? { perms: new Set<string>(), by: row.updated_by, at: Number(row.updated_at) };
      try { for (const p of JSON.parse(row.permissions_json) as string[]) cur.perms.add(p); } catch { /* ignore */ }
      cur.at = Math.max(cur.at, Number(row.updated_at));
      merged.set(row.user_id, cur);
    }
    for (const [userId, v] of merged) {
      await r.run(
        `INSERT INTO bot_permissions (guild_id, user_id, permissions_json, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (guild_id, user_id) DO UPDATE SET permissions_json = excluded.permissions_json, updated_at = excluded.updated_at`,
        [GLOBAL_SCOPE_ID, userId, JSON.stringify([...v.perms]), v.by, v.at],
      );
    }
    await r.run('DELETE FROM bot_permissions WHERE guild_id <> ?', [GLOBAL_SCOPE_ID]);
  }
}

async function mergePredictionsAndAggregates(r: MigrationRunner, dirty: Set<string>): Promise<void> {
  if (dirty.has('predictions')) {
    const maxRows = await r.all<{ m: number | string }>('SELECT COALESCE(MAX(id), 0) AS m FROM predictions WHERE guild_id = ?', [GLOBAL_SCOPE_ID]);
    let nextId = Number(maxRows[0]?.m ?? 0) + 1;
    const preds = await r.all<{ id: number | string; guild_id: string; title: string; status: string; questions_json: string; correct_answers_json: string | null; created_by: string; created_at: number | string }>(
      'SELECT * FROM predictions WHERE guild_id <> ? ORDER BY (guild_id = ?) DESC, id ASC',
      [GLOBAL_SCOPE_ID, OFFICIAL_GUILD_ID],
    );
    for (const p of preds) {
      const newId = nextId++;
      await r.run(
        'INSERT INTO predictions (id, guild_id, title, status, questions_json, correct_answers_json, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [newId, GLOBAL_SCOPE_ID, p.title, p.status, p.questions_json, p.correct_answers_json ?? null, p.created_by, Number(p.created_at)],
      );
      await r.run(
        `INSERT INTO prediction_entries (prediction_id, guild_id, user_id, answers_json, points_awarded, submitted_at)
         SELECT ?, ?, user_id, answers_json, points_awarded, submitted_at FROM prediction_entries WHERE guild_id = ? AND prediction_id = ?
         ON CONFLICT (guild_id, prediction_id, user_id) DO NOTHING`,
        [newId, GLOBAL_SCOPE_ID, p.guild_id, Number(p.id)],
      );
    }
    await r.run('DELETE FROM prediction_entries WHERE guild_id <> ?', [GLOBAL_SCOPE_ID]);
    await r.run('DELETE FROM predictions WHERE guild_id <> ?', [GLOBAL_SCOPE_ID]);
  }
  const aggJobs: Array<[string, string, string]> = [
    ['user_quest_progress', `INSERT INTO user_quest_progress (guild_id, user_id, quest_date, slot_idx, progress, claimed) SELECT ?, user_id, quest_date, slot_idx, SUM(progress), MAX(claimed) FROM user_quest_progress WHERE guild_id <> ? GROUP BY user_id, quest_date, slot_idx ON CONFLICT (guild_id, user_id, quest_date, slot_idx) DO UPDATE SET progress = user_quest_progress.progress + excluded.progress, claimed = ${scalarMax(r.isPg, 'user_quest_progress.claimed', 'excluded.claimed')}`, ''],
    ['topgg_votes', `INSERT INTO topgg_votes (guild_id, user_id, total_votes, vote_streak, last_vote_at, reminder_opt_in) SELECT ?, user_id, SUM(total_votes), MAX(vote_streak), MAX(last_vote_at), MAX(reminder_opt_in) FROM topgg_votes WHERE guild_id <> ? GROUP BY user_id ON CONFLICT (guild_id, user_id) DO UPDATE SET total_votes = topgg_votes.total_votes + excluded.total_votes, vote_streak = ${scalarMax(r.isPg, 'topgg_votes.vote_streak', 'excluded.vote_streak')}, last_vote_at = ${scalarMax(r.isPg, 'topgg_votes.last_vote_at', 'excluded.last_vote_at')}, reminder_opt_in = ${scalarMax(r.isPg, 'topgg_votes.reminder_opt_in', 'excluded.reminder_opt_in')}`, ''],
    ['user_daily_earn', 'INSERT INTO user_daily_earn (guild_id, user_id, earn_date, earned_bfc) SELECT ?, user_id, earn_date, SUM(earned_bfc) FROM user_daily_earn WHERE guild_id <> ? GROUP BY user_id, earn_date ON CONFLICT (guild_id, user_id, earn_date) DO UPDATE SET earned_bfc = user_daily_earn.earned_bfc + excluded.earned_bfc', ''],
    ['user_reminder_prefs', `INSERT INTO user_reminder_prefs (guild_id, user_id, enabled) SELECT ?, user_id, MAX(enabled) FROM user_reminder_prefs WHERE guild_id <> ? GROUP BY user_id ON CONFLICT (guild_id, user_id) DO UPDATE SET enabled = ${scalarMax(r.isPg, 'user_reminder_prefs.enabled', 'excluded.enabled')}`, ''],
    ['cooldown_reminders', `INSERT INTO cooldown_reminders (guild_id, user_id, kind, notify_at, sent) SELECT ?, user_id, kind, MAX(notify_at), MIN(sent) FROM cooldown_reminders WHERE guild_id <> ? GROUP BY user_id, kind ON CONFLICT (guild_id, user_id, kind) DO UPDATE SET notify_at = ${scalarMax(r.isPg, 'cooldown_reminders.notify_at', 'excluded.notify_at')}, sent = CASE WHEN cooldown_reminders.notify_at >= excluded.notify_at THEN cooldown_reminders.sent ELSE excluded.sent END`, ''],
    ['user_stadiums', `INSERT INTO user_stadiums (guild_id, user_id, stadium_name, matches_played, last_played_at) SELECT ?, user_id, stadium_name, SUM(matches_played), MAX(last_played_at) FROM user_stadiums WHERE guild_id <> ? GROUP BY user_id, stadium_name ON CONFLICT (guild_id, user_id, stadium_name) DO UPDATE SET matches_played = user_stadiums.matches_played + excluded.matches_played, last_played_at = ${scalarMax(r.isPg, 'user_stadiums.last_played_at', 'excluded.last_played_at')}`, ''],
  ];
  for (const [tbl, sql] of aggJobs) {
    if (!dirty.has(tbl)) continue;
    await r.run(sql, [GLOBAL_SCOPE_ID, GLOBAL_SCOPE_ID]);
    await r.run(`DELETE FROM ${tbl} WHERE guild_id <> ?`, [GLOBAL_SCOPE_ID]);
  }
}

async function runGlobalMigration(r: MigrationRunner): Promise<void> {
  const dirty = await findDirtyTables(r);
  if (dirty.size === 0) return;
  if (dirty.has('player_career_stats')) await mergeCareerStats(r);
  if (dirty.has('user_economy')) await mergeEconomy(r);
  await mergeProfilesAndPermissions(r, dirty);
  await mergePredictionsAndAggregates(r, dirty);
  for (const t of COPY_FIRST_TABLES) {
    if (!dirty.has(t.table)) continue;
    const params = t.orderNeedsOfficial ? [GLOBAL_SCOPE_ID, GLOBAL_SCOPE_ID, OFFICIAL_GUILD_ID] : [GLOBAL_SCOPE_ID, GLOBAL_SCOPE_ID];
    await r.run(
      `INSERT INTO ${t.table} (guild_id, ${t.cols}) SELECT ?, ${t.cols} FROM ${t.table} WHERE guild_id <> ? ORDER BY ${t.orderBy} ON CONFLICT ${t.conflict} DO NOTHING`,
      params,
    );
    await r.run(`DELETE FROM ${t.table} WHERE guild_id <> ?`, [GLOBAL_SCOPE_ID]);
  }
  if (dirty.has('guild_feature_settings')) {
    await r.run(
      `INSERT INTO guild_feature_settings (guild_id, five_v_five_enabled, earn_limit_enabled, daily_earn_cap_bfc, give_limit_enabled, give_limit_amount, lfm_role_id, last_lfm_at, hall_of_fame_channel_id)
       SELECT ?, five_v_five_enabled, earn_limit_enabled, daily_earn_cap_bfc, give_limit_enabled, give_limit_amount, NULL, 0, NULL
       FROM guild_feature_settings WHERE guild_id <> ? ORDER BY (guild_id = ?) DESC, five_v_five_enabled DESC LIMIT 1
       ON CONFLICT (guild_id) DO NOTHING`,
      [GLOBAL_SCOPE_ID, GLOBAL_SCOPE_ID, OFFICIAL_GUILD_ID],
    );
  }
}

export async function migratePostgresToGlobal(pool: Pool): Promise<void> {
  const client: PoolClient | undefined = typeof pool.connect === 'function' ? await pool.connect() : undefined;
  const qTarget = client ?? pool;
  const r: MigrationRunner = {
    isPg: true,
    async all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      const res = await qTarget.query(toPgSql(sql), params);
      return (res.rows ?? []) as T[];
    },
    async run(sql: string, params: unknown[] = []): Promise<void> {
      await qTarget.query(toPgSql(sql), params);
    },
  };
  try {
    await qTarget.query('BEGIN');
    await runGlobalMigration(r);
    await qTarget.query('COMMIT');
  } catch (err) {
    await qTarget.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client?.release();
  }
}

export async function migrateSqliteToGlobal(db: DatabaseSync): Promise<void> {
  const r: MigrationRunner = {
    isPg: false,
    async all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      return db.prepare(sql).all(...cleanSqliteParams(params)) as T[];
    },
    async run(sql: string, params: unknown[] = []): Promise<void> {
      db.prepare(sql).run(...cleanSqliteParams(params));
    },
  };
  db.exec('BEGIN');
  try {
    await runGlobalMigration(r);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
