import type { Pool } from 'pg';
import { withPgTransaction } from './postgresQuestHelper.js';
import { toGlobalScope } from './types.js';
import type { MinigameOutcomeUpdate, MinigameStatsRow, MinigameWagerEscrowResult } from '../types/minigame.js';

export async function escrowMinigameWagerPg(
  pool: Pool,
  guildId: string,
  userA: string,
  userB: string,
  betPerPlayer: number,
  now = Date.now(),
): Promise<MinigameWagerEscrowResult> {
  if (betPerPlayer <= 0) return { ok: true, totalPot: 0, cashByUser: {} };
  const scope = toGlobalScope(guildId);
  const ordered = [userA, userB].sort();
  return withPgTransaction(pool, async (client) => {
    for (const uid of ordered) {
      await client.query(
        'INSERT INTO user_economy (guild_id, user_id, cash, tokens, stamina, stamina_updated_at) VALUES ($1, $2, 5000, 0, 5, $3) ON CONFLICT (guild_id, user_id) DO NOTHING',
        [scope, uid, now],
      );
    }
    const sel = await client.query<{ user_id: string; cash: string }>(
      'SELECT user_id, cash FROM user_economy WHERE guild_id = $1 AND user_id = ANY($2::text[]) ORDER BY user_id FOR UPDATE',
      [scope, ordered],
    );
    const cashMap = new Map(sel.rows.map((r) => [r.user_id, Number(r.cash ?? 0)]));
    for (const uid of [userA, userB]) {
      const bal = cashMap.get(uid) ?? 0;
      if (bal < betPerPlayer) {
        return { ok: false, poorUserId: uid, error: `<@${uid}> needs **${betPerPlayer.toLocaleString()}** BFC (has **${bal.toLocaleString()}** BFC).` };
      }
    }
    const after: Record<string, number> = {};
    for (const uid of ordered) {
      await client.query('UPDATE user_economy SET cash = cash - $1 WHERE guild_id = $2 AND user_id = $3', [betPerPlayer, scope, uid]);
      after[uid] = (cashMap.get(uid) ?? 0) - betPerPlayer;
    }
    return { ok: true, totalPot: betPerPlayer * 2, cashByUser: after };
  });
}

export async function settleMinigameWagerPg(
  pool: Pool,
  guildId: string,
  payouts: Array<{ userId: string; amount: number }>,
  now = Date.now(),
): Promise<void> {
  const valid = payouts.filter((p) => p.amount > 0);
  if (valid.length === 0) return;
  const scope = toGlobalScope(guildId);
  await withPgTransaction(pool, async (client) => {
    for (const p of valid) {
      await client.query(
        'INSERT INTO user_economy (guild_id, user_id, cash, tokens, stamina, stamina_updated_at) VALUES ($1, $2, 5000, 0, 5, $3) ON CONFLICT (guild_id, user_id) DO NOTHING',
        [scope, p.userId, now],
      );
      await client.query('UPDATE user_economy SET cash = cash + $1 WHERE guild_id = $2 AND user_id = $3', [p.amount, scope, p.userId]);
    }
  });
}

export async function getMinigameStatsPg(pool: Pool, guildId: string, userId: string): Promise<MinigameStatsRow | null> {
  const res = await pool.query<Record<string, unknown>>(
    'SELECT * FROM minigame_stats WHERE guild_id = $1 AND user_id = $2',
    [toGlobalScope(guildId), userId],
  );
  const r = res.rows[0];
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

export async function recordMinigameOutcomesPg(
  pool: Pool,
  guildId: string,
  updates: MinigameOutcomeUpdate[],
  now = Date.now(),
): Promise<void> {
  if (updates.length === 0) return;
  const scope = toGlobalScope(guildId);
  await withPgTransaction(pool, async (client) => {
    for (const u of updates) {
      if (u.userId.startsWith('bot_')) continue;
      const w = u.outcome === 'win' ? 1 : 0;
      const d = u.outcome === 'draw' ? 1 : 0;
      const l = u.outcome === 'loss' ? 1 : 0;
      const wagerInc = (u.betPerPlayer ?? 0) > 0 ? 1 : 0;
      const wagerWinInc = (u.betPerPlayer ?? 0) > 0 && w > 0 ? 1 : 0;
      await client.query(
        `INSERT INTO minigame_stats (
          guild_id, user_id, username,
          arcade_wins, arcade_losses, arcade_goals,
          full1v1_wins, full1v1_draws, full1v1_losses, full1v1_goals, full1v1_saves,
          pen_wins, pen_losses, pen_goals, pen_saves,
          wagers_won, wagers_total, wager_net_bfc, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
        ON CONFLICT (guild_id, user_id) DO UPDATE SET
          username = EXCLUDED.username,
          arcade_wins = minigame_stats.arcade_wins + EXCLUDED.arcade_wins,
          arcade_losses = minigame_stats.arcade_losses + EXCLUDED.arcade_losses,
          arcade_goals = minigame_stats.arcade_goals + EXCLUDED.arcade_goals,
          full1v1_wins = minigame_stats.full1v1_wins + EXCLUDED.full1v1_wins,
          full1v1_draws = minigame_stats.full1v1_draws + EXCLUDED.full1v1_draws,
          full1v1_losses = minigame_stats.full1v1_losses + EXCLUDED.full1v1_losses,
          full1v1_goals = minigame_stats.full1v1_goals + EXCLUDED.full1v1_goals,
          full1v1_saves = minigame_stats.full1v1_saves + EXCLUDED.full1v1_saves,
          pen_wins = minigame_stats.pen_wins + EXCLUDED.pen_wins,
          pen_losses = minigame_stats.pen_losses + EXCLUDED.pen_losses,
          pen_goals = minigame_stats.pen_goals + EXCLUDED.pen_goals,
          pen_saves = minigame_stats.pen_saves + EXCLUDED.pen_saves,
          wagers_won = minigame_stats.wagers_won + EXCLUDED.wagers_won,
          wagers_total = minigame_stats.wagers_total + EXCLUDED.wagers_total,
          wager_net_bfc = minigame_stats.wager_net_bfc + EXCLUDED.wager_net_bfc,
          updated_at = EXCLUDED.updated_at`,
        [
          scope, u.userId, u.username,
          u.mode === 'arcade' ? w : 0, u.mode === 'arcade' ? l : 0, u.mode === 'arcade' ? (u.goals ?? 0) : 0,
          u.mode === 'full1v1' ? w : 0, u.mode === 'full1v1' ? d : 0, u.mode === 'full1v1' ? l : 0, u.mode === 'full1v1' ? (u.goals ?? 0) : 0, u.mode === 'full1v1' ? (u.saves ?? 0) : 0,
          u.mode === 'penalty' ? w : 0, u.mode === 'penalty' ? l : 0, u.mode === 'penalty' ? (u.goals ?? 0) : 0, u.mode === 'penalty' ? (u.saves ?? 0) : 0,
          wagerWinInc, wagerInc, u.netBfc ?? 0, now,
        ],
      );
    }
  });
}
