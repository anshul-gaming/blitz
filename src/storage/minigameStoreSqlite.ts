import type { DatabaseSync } from 'node:sqlite';
import { toGlobalScope } from './types.js';
import type { MinigameOutcomeUpdate, MinigameStatsRow, MinigameWagerEscrowResult } from '../types/minigame.js';

export function escrowMinigameWagerSqlite(
  db: DatabaseSync,
  guildId: string,
  userA: string,
  userB: string,
  betPerPlayer: number,
  now = Date.now(),
): MinigameWagerEscrowResult {
  if (betPerPlayer <= 0) return { ok: true, totalPot: 0, cashByUser: {} };
  const scope = toGlobalScope(guildId);
  const ensure = db.prepare(
    'INSERT OR IGNORE INTO user_economy (guild_id, user_id, cash, tokens, stamina, stamina_updated_at) VALUES (?, ?, 5000, 0, 5, ?)',
  );
  ensure.run(scope, userA, now);
  ensure.run(scope, userB, now);

  db.exec('BEGIN');
  try {
    const sel = db.prepare('SELECT cash FROM user_economy WHERE guild_id = ? AND user_id = ?');
    const balA = Number((sel.get(scope, userA) as { cash?: number } | undefined)?.cash ?? 0);
    const balB = Number((sel.get(scope, userB) as { cash?: number } | undefined)?.cash ?? 0);
    if (balA < betPerPlayer) {
      db.exec('COMMIT');
      return { ok: false, poorUserId: userA, error: `<@${userA}> needs **${betPerPlayer.toLocaleString()}** BFC (has **${balA.toLocaleString()}** BFC).` };
    }
    if (balB < betPerPlayer) {
      db.exec('COMMIT');
      return { ok: false, poorUserId: userB, error: `<@${userB}> needs **${betPerPlayer.toLocaleString()}** BFC (has **${balB.toLocaleString()}** BFC).` };
    }
    const upd = db.prepare('UPDATE user_economy SET cash = cash - ? WHERE guild_id = ? AND user_id = ?');
    upd.run(betPerPlayer, scope, userA);
    upd.run(betPerPlayer, scope, userB);
    db.exec('COMMIT');
    return {
      ok: true,
      totalPot: betPerPlayer * 2,
      cashByUser: { [userA]: balA - betPerPlayer, [userB]: balB - betPerPlayer },
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function settleMinigameWagerSqlite(
  db: DatabaseSync,
  guildId: string,
  payouts: Array<{ userId: string; amount: number }>,
  now = Date.now(),
): void {
  const valid = payouts.filter((p) => p.amount > 0);
  if (valid.length === 0) return;
  const scope = toGlobalScope(guildId);
  const ensure = db.prepare(
    'INSERT OR IGNORE INTO user_economy (guild_id, user_id, cash, tokens, stamina, stamina_updated_at) VALUES (?, ?, 5000, 0, 5, ?)',
  );
  const credit = db.prepare('UPDATE user_economy SET cash = cash + ? WHERE guild_id = ? AND user_id = ?');
  db.exec('BEGIN');
  try {
    for (const p of valid) {
      ensure.run(scope, p.userId, now);
      credit.run(p.amount, scope, p.userId);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function getMinigameStatsSqlite(db: DatabaseSync, guildId: string, userId: string): MinigameStatsRow | null {
  const r = db
    .prepare('SELECT * FROM minigame_stats WHERE guild_id = ? AND user_id = ?')
    .get(toGlobalScope(guildId), userId) as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    guildId: String(r.guild_id),
    userId: String(r.user_id),
    username: String(r.username ?? ''),
    arcadeWins: Number(r.arcade_wins ?? 0),
    arcadeLosses: Number(r.arcade_losses ?? 0),
    arcadeGoals: Number(r.arcade_goals ?? 0),
    full1v1Wins: Number(r.full1v1_wins ?? 0),
    full1v1Draws: Number(r.full1v1_draws ?? 0),
    full1v1Losses: Number(r.full1v1_losses ?? 0),
    full1v1Goals: Number(r.full1v1_goals ?? 0),
    full1v1Saves: Number(r.full1v1_saves ?? 0),
    penWins: Number(r.pen_wins ?? 0),
    penLosses: Number(r.pen_losses ?? 0),
    penGoals: Number(r.pen_goals ?? 0),
    penSaves: Number(r.pen_saves ?? 0),
    wagersWon: Number(r.wagers_won ?? 0),
    wagersTotal: Number(r.wagers_total ?? 0),
    wagerNetBfc: Number(r.wager_net_bfc ?? 0),
  };
}

export function recordMinigameOutcomesSqlite(
  db: DatabaseSync,
  guildId: string,
  updates: MinigameOutcomeUpdate[],
  now = Date.now(),
): void {
  if (updates.length === 0) return;
  const scope = toGlobalScope(guildId);
  const stmt = db.prepare(
    `INSERT INTO minigame_stats (
      guild_id, user_id, username,
      arcade_wins, arcade_losses, arcade_goals,
      full1v1_wins, full1v1_draws, full1v1_losses, full1v1_goals, full1v1_saves,
      pen_wins, pen_losses, pen_goals, pen_saves,
      wagers_won, wagers_total, wager_net_bfc, updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT (guild_id, user_id) DO UPDATE SET
      username = excluded.username,
      arcade_wins = minigame_stats.arcade_wins + excluded.arcade_wins,
      arcade_losses = minigame_stats.arcade_losses + excluded.arcade_losses,
      arcade_goals = minigame_stats.arcade_goals + excluded.arcade_goals,
      full1v1_wins = minigame_stats.full1v1_wins + excluded.full1v1_wins,
      full1v1_draws = minigame_stats.full1v1_draws + excluded.full1v1_draws,
      full1v1_losses = minigame_stats.full1v1_losses + excluded.full1v1_losses,
      full1v1_goals = minigame_stats.full1v1_goals + excluded.full1v1_goals,
      full1v1_saves = minigame_stats.full1v1_saves + excluded.full1v1_saves,
      pen_wins = minigame_stats.pen_wins + excluded.pen_wins,
      pen_losses = minigame_stats.pen_losses + excluded.pen_losses,
      pen_goals = minigame_stats.pen_goals + excluded.pen_goals,
      pen_saves = minigame_stats.pen_saves + excluded.pen_saves,
      wagers_won = minigame_stats.wagers_won + excluded.wagers_won,
      wagers_total = minigame_stats.wagers_total + excluded.wagers_total,
      wager_net_bfc = minigame_stats.wager_net_bfc + excluded.wager_net_bfc,
      updated_at = excluded.updated_at`,
  );
  db.exec('BEGIN');
  try {
    for (const u of updates) {
      if (u.userId.startsWith('bot_')) continue;
      const w = u.outcome === 'win' ? 1 : 0;
      const d = u.outcome === 'draw' ? 1 : 0;
      const l = u.outcome === 'loss' ? 1 : 0;
      const wagerInc = (u.betPerPlayer ?? 0) > 0 ? 1 : 0;
      const wagerWinInc = (u.betPerPlayer ?? 0) > 0 && w > 0 ? 1 : 0;
      stmt.run(
        scope, u.userId, u.username,
        u.mode === 'arcade' ? w : 0, u.mode === 'arcade' ? l : 0, u.mode === 'arcade' ? (u.goals ?? 0) : 0,
        u.mode === 'full1v1' ? w : 0, u.mode === 'full1v1' ? d : 0, u.mode === 'full1v1' ? l : 0, u.mode === 'full1v1' ? (u.goals ?? 0) : 0, u.mode === 'full1v1' ? (u.saves ?? 0) : 0,
        u.mode === 'penalty' ? w : 0, u.mode === 'penalty' ? l : 0, u.mode === 'penalty' ? (u.goals ?? 0) : 0, u.mode === 'penalty' ? (u.saves ?? 0) : 0,
        wagerWinInc, wagerInc, u.netBfc ?? 0, now,
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
