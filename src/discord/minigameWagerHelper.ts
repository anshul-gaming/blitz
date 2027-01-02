import type { TextBasedChannel } from 'discord.js';
import type { LockModeKey } from '../engine/constants.js';
import { getMatchWinnerTeam } from '../engine/matchStats.js';
import { computeMinigameWagerSettlement, validateMinigameBet } from '../engine/minigameWager.js';
import type { PenaltyDuelState } from '../engine/penaltyDuelEngine.js';
import type { IMatchStore } from '../storage/types.js';
import type { MatchState } from '../types/match.js';
import type { MinigameMode, MinigameOutcomeUpdate } from '../types/minigame.js';
import { checkLockAccess } from './lockCommands.js';

export { validateMinigameBet };

export async function settleWagerAndRecordMinigame(params: {
  store: IMatchStore;
  guildId: string;
  mode: MinigameMode;
  p1: { id: string; username: string; goals?: number; saves?: number };
  p2: { id: string; username: string; goals?: number; saves?: number };
  betPerPlayer: number;
  outcome: 'p1' | 'p2' | 'draw' | 'refund';
}): Promise<string | undefined> {
  const { store, guildId, mode, p1, p2, betPerPlayer, outcome } = params;
  const settlement = computeMinigameWagerSettlement(betPerPlayer, outcome, p1.id, p2.id);
  if (settlement.payouts.length > 0) {
    await store.economy.settleMinigameWager(guildId, settlement.payouts);
  }

  if (outcome !== 'refund') {
    const netFor = (uid: string): number => {
      if (betPerPlayer <= 0) return 0;
      const got = settlement.payouts.find((p) => p.userId === uid)?.amount ?? 0;
      return got - betPerPlayer;
    };
    const updates: MinigameOutcomeUpdate[] = [
      {
        userId: p1.id, username: p1.username, mode,
        outcome: outcome === 'p1' ? 'win' : outcome === 'draw' ? 'draw' : 'loss',
        goals: p1.goals ?? 0, saves: p1.saves ?? 0, betPerPlayer, netBfc: netFor(p1.id),
      },
      {
        userId: p2.id, username: p2.username, mode,
        outcome: outcome === 'p2' ? 'win' : outcome === 'draw' ? 'draw' : 'loss',
        goals: p2.goals ?? 0, saves: p2.saves ?? 0, betPerPlayer, netBfc: netFor(p2.id),
      },
    ];
    await store.economy.recordMinigameOutcomes(guildId, updates);
  }

  if (betPerPlayer <= 0) return undefined;
  if (outcome === 'refund') return `💸 **Wager Refunded:** **${betPerPlayer.toLocaleString()}** BFC returned to each player.`;
  if (outcome === 'draw') {
    const each = settlement.payouts[0]?.amount ?? 0;
    return `🤝 **Draw Payout (40% each):** Each player received **${each.toLocaleString()}** BFC *(${settlement.sunkBfc.toLocaleString()} BFC house cut)*.`;
  }
  const winUid = outcome === 'p1' ? p1.id : p2.id;
  const winAmt = settlement.payouts[0]?.amount ?? 0;
  return `💰 **Wager Won (80% of ${settlement.totalPot.toLocaleString()} pot):** <@${winUid}> receives **${winAmt.toLocaleString()}** BFC *(${settlement.sunkBfc.toLocaleString()} BFC house cut)*!`;
}

export async function settlePenaltyDuelOutcome(
  store: IMatchStore,
  duel: PenaltyDuelState,
  outcomeOverride?: 'p1' | 'p2' | 'draw' | 'refund',
): Promise<string | undefined> {
  if (duel.settled) return undefined;
  duel.settled = true;
  const outcome = outcomeOverride ?? (duel.winnerSlot === 1 ? 'p1' : duel.winnerSlot === 2 ? 'p2' : 'draw');
  const p1Saves = duel.history.filter((h) => h.keeperId === duel.challenger.id && !h.scored).length;
  const p2Saves = duel.history.filter((h) => h.keeperId === duel.opponent.id && !h.scored).length;
  return settleWagerAndRecordMinigame({
    store,
    guildId: duel.guildId,
    mode: 'penalty',
    p1: { id: duel.challenger.id, username: duel.challenger.username, goals: duel.scores[1], saves: p1Saves },
    p2: { id: duel.opponent.id, username: duel.opponent.username, goals: duel.scores[2], saves: p2Saves },
    betPerPlayer: duel.betPerPlayer ?? 0,
    outcome,
  });
}

export async function settleSolo1v1MatchOutcome(
  store: IMatchStore,
  match: MatchState,
  outcomeOverride?: 'p1' | 'p2' | 'draw' | 'refund',
  channel?: TextBasedChannel & { send: Function },
): Promise<string | undefined> {
  const meta = match.solo1v1;
  if (!meta || meta.settled) return undefined;
  meta.settled = true;
  const p1Stat = match.stats[meta.player1Id];
  const p2Stat = match.stats[meta.player2Id];
  const winnerTeam = getMatchWinnerTeam(match);
  const outcome = outcomeOverride ?? (winnerTeam === 1 ? 'p1' : winnerTeam === 2 ? 'p2' : 'draw');
  const line = await settleWagerAndRecordMinigame({
    store,
    guildId: match.guildId,
    mode: 'full1v1',
    p1: { id: meta.player1Id, username: p1Stat?.username ?? 'Player1', goals: p1Stat?.goals ?? 0, saves: p1Stat?.saves ?? 0 },
    p2: { id: meta.player2Id, username: p2Stat?.username ?? 'Player2', goals: p2Stat?.goals ?? 0, saves: p2Stat?.saves ?? 0 },
    betPerPlayer: meta.betPerPlayer ?? 0,
    outcome,
  });
  if (channel) {
    const note = line ? `${line}\n📊 *Recorded under Minigame Stats (Ranked RP untouched).*` : '📊 *1v1 Full Match recorded under Minigame Stats (Ranked RP untouched).*';
    await channel.send({ content: note }).catch(() => {});
  }
  return line;
}

export async function checkMinigameChallengePreconditions(params: {
  store: IMatchStore;
  ownerIds: Set<string>;
  guildId: string;
  challengerId: string;
  opponent: { id: string; bot: boolean };
  rawBet?: number | null;
  modeKey?: LockModeKey;
}): Promise<{ ok: true; bet: number } | { ok: false; error: string }> {
  const { store, ownerIds, guildId, challengerId, opponent, rawBet, modeKey } = params;
  if (modeKey) {
    const lock = await checkLockAccess(store, guildId, modeKey);
    if (!lock.allowed) return { ok: false, error: lock.reason! };
  }
  if (opponent.id === challengerId) return { ok: false, error: '❌ You cannot challenge yourself.' };
  if (opponent.bot) return { ok: false, error: '❌ You cannot challenge a bot.' };
  if (!ownerIds.has(opponent.id) && (await store.economy.isBlacklisted(guildId, opponent.id))) {
    return { ok: false, error: '⛔ That player is blacklisted from Blitz Football.' };
  }
  const betRes = validateMinigameBet(rawBet);
  if (!betRes.ok) return { ok: false, error: `❌ ${betRes.error}` };
  if (betRes.bet > 0) {
    const [cEcon, oEcon] = await Promise.all([
      store.economy.getEconomy(guildId, challengerId),
      store.economy.getEconomy(guildId, opponent.id),
    ]);
    if (cEcon.cash < betRes.bet) {
      return { ok: false, error: `❌ You need at least **${betRes.bet.toLocaleString()}** BFC (you have **${cEcon.cash.toLocaleString()}**).` };
    }
    if (oEcon.cash < betRes.bet) {
      return { ok: false, error: `❌ <@${opponent.id}> needs at least **${betRes.bet.toLocaleString()}** BFC to accept a **${betRes.bet.toLocaleString()}** BFC wager.` };
    }
  }
  return { ok: true, bet: betRes.bet };
}

