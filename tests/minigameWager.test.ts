import { describe, expect, it } from 'vitest';
import { computeMinigameWagerSettlement, validateMinigameBet } from '../src/engine/minigameWager.js';
import { settleWagerAndRecordMinigame } from '../src/discord/minigameWagerHelper.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';

describe('Minigame Wager Bounds (0 or 10k-50k), 80%/40%/20% Sink & Isolation', () => {
  it('validates free (0/omitted) and enforces strict 10,000 - 50,000 BFC bounds', () => {
    expect(validateMinigameBet(undefined)).toEqual({ ok: true, bet: 0 });
    expect(validateMinigameBet(null)).toEqual({ ok: true, bet: 0 });
    expect(validateMinigameBet(0)).toEqual({ ok: true, bet: 0 });
    expect(validateMinigameBet(10_000)).toEqual({ ok: true, bet: 10_000 });
    expect(validateMinigameBet(25_000)).toEqual({ ok: true, bet: 25_000 });
    expect(validateMinigameBet(50_000)).toEqual({ ok: true, bet: 50_000 });

    expect(validateMinigameBet(1).ok).toBe(false);
    expect(validateMinigameBet(9_999).ok).toBe(false);
    expect(validateMinigameBet(50_001).ok).toBe(false);
    expect(validateMinigameBet(-10_000).ok).toBe(false);
    expect(validateMinigameBet(15_000.5).ok).toBe(false);
  });

  it('computes 80% win payout, 40% draw payout each, and 20% house sink accurately', () => {
    // 50k + 50k = 100k pot -> 80k win / 20k sunk; 40k each draw / 20k sunk
    expect(computeMinigameWagerSettlement(50_000, 'p1', 'u1', 'u2')).toEqual({
      totalPot: 100_000,
      payouts: [{ userId: 'u1', amount: 80_000 }],
      sunkBfc: 20_000,
    });
    expect(computeMinigameWagerSettlement(50_000, 'draw', 'u1', 'u2')).toEqual({
      totalPot: 100_000,
      payouts: [
        { userId: 'u1', amount: 40_000 },
        { userId: 'u2', amount: 40_000 },
      ],
      sunkBfc: 20_000,
    });
    // 10k + 10k = 20k pot -> 16k win / 4k sunk; 8k each draw / 4k sunk
    expect(computeMinigameWagerSettlement(10_000, 'p2', 'u1', 'u2')).toEqual({
      totalPot: 20_000,
      payouts: [{ userId: 'u2', amount: 16_000 }],
      sunkBfc: 4_000,
    });
    expect(computeMinigameWagerSettlement(10_000, 'draw', 'u1', 'u2')).toEqual({
      totalPot: 20_000,
      payouts: [
        { userId: 'u1', amount: 8_000 },
        { userId: 'u2', amount: 8_000 },
      ],
      sunkBfc: 4_000,
    });
    expect(computeMinigameWagerSettlement(20_000, 'refund', 'u1', 'u2')).toEqual({
      totalPot: 40_000,
      payouts: [
        { userId: 'u1', amount: 20_000 },
        { userId: 'u2', amount: 20_000 },
      ],
      sunkBfc: 0,
    });
  });

  it('escrows atomically (rejecting insufficient funds cleanly), settles 80%/40%, and keeps Ranked stats untouched', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    await store.economy.setEconomyBalance('g1', 'u1', { cash: 60_000 });
    await store.economy.setEconomyBalance('g1', 'u2', { cash: 15_000 });

    // u2 only has 15k -> 50k escrow aborts cleanly with ZERO deducted from u1!
    const failEsc = await store.economy.escrowMinigameWager('g1', 'u1', 'u2', 50_000);
    expect(failEsc.ok).toBe(false);
    expect((await store.economy.getEconomy('g1', 'u1')).cash).toBe(60_000);
    expect((await store.economy.getEconomy('g1', 'u2')).cash).toBe(15_000);

    // Top u2 to 55k -> both escrow 50k -> u1 has 10k, u2 has 5k
    await store.economy.setEconomyBalance('g1', 'u2', { cash: 55_000 });
    const okEsc = await store.economy.escrowMinigameWager('g1', 'u1', 'u2', 50_000);
    expect(okEsc.ok).toBe(true);
    expect((await store.economy.getEconomy('g1', 'u1')).cash).toBe(10_000);
    expect((await store.economy.getEconomy('g1', 'u2')).cash).toBe(5_000);

    // u1 wins -> receives 80,000 BFC (total 90k; net +30k wager gain), 20k sunk permanently
    const line = await settleWagerAndRecordMinigame({
      store, guildId: 'g1', mode: 'arcade',
      p1: { id: 'u1', username: 'p1', goals: 3 },
      p2: { id: 'u2', username: 'p2', goals: 1 },
      betPerPlayer: 50_000, outcome: 'p1',
    });
    expect(line).toContain('80,000');
    expect((await store.economy.getEconomy('g1', 'u1')).cash).toBe(90_000);
    expect((await store.economy.getEconomy('g1', 'u2')).cash).toBe(5_000);

    const ms1 = await store.economy.getMinigameStats('g1', 'u1');
    const ms2 = await store.economy.getMinigameStats('g1', 'u2');
    expect(ms1?.arcadeWins).toBe(1);
    expect(ms1?.arcadeGoals).toBe(3);
    expect(ms1?.wagerNetBfc).toBe(30_000);
    expect(ms2?.arcadeLosses).toBe(1);
    expect(ms2?.wagerNetBfc).toBe(-50_000);

    // Draw test on 20k bet (40k pot -> 16k each)
    await store.economy.setEconomyBalance('g1', 'u1', { cash: 25_000 });
    await store.economy.setEconomyBalance('g1', 'u2', { cash: 25_000 });
    expect((await store.economy.escrowMinigameWager('g1', 'u1', 'u2', 20_000)).ok).toBe(true);
    const drawLine = await settleWagerAndRecordMinigame({
      store, guildId: 'g1', mode: 'full1v1',
      p1: { id: 'u1', username: 'p1', goals: 2, saves: 1 },
      p2: { id: 'u2', username: 'p2', goals: 2, saves: 2 },
      betPerPlayer: 20_000, outcome: 'draw',
    });
    expect(drawLine).toContain('16,000');
    expect((await store.economy.getEconomy('g1', 'u1')).cash).toBe(21_000);
    expect((await store.economy.getEconomy('g1', 'u2')).cash).toBe(21_000);

    // Zero impact on main 3v3/5v5 career stats
    expect(await store.getPlayerStats('g1', 'u1')).toBeNull();
    expect(await store.getPlayerStats('g1', 'u2')).toBeNull();
    await store.close();
  });
});
