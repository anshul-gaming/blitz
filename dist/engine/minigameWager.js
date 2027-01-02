import { MAX_MINIGAME_BET_BFC, MINIGAME_DRAW_PAYOUT_RATE, MINIGAME_WIN_PAYOUT_RATE, MIN_MINIGAME_BET_BFC, } from './constants.js';
export function validateMinigameBet(rawBet) {
    if (rawBet === null || rawBet === undefined || rawBet === 0)
        return { ok: true, bet: 0 };
    if (!Number.isInteger(rawBet) || rawBet < MIN_MINIGAME_BET_BFC || rawBet > MAX_MINIGAME_BET_BFC) {
        return {
            ok: false,
            error: `Wager must be **no wager** (omit) or between **${MIN_MINIGAME_BET_BFC.toLocaleString()}** and **${MAX_MINIGAME_BET_BFC.toLocaleString()}** BFC.`,
        };
    }
    return { ok: true, bet: rawBet };
}
export function computeMinigameWagerSettlement(betPerPlayer, outcome, p1Id, p2Id) {
    if (betPerPlayer <= 0)
        return { totalPot: 0, payouts: [], sunkBfc: 0 };
    const totalPot = betPerPlayer * 2;
    if (outcome === 'refund') {
        return {
            totalPot,
            payouts: [
                { userId: p1Id, amount: betPerPlayer },
                { userId: p2Id, amount: betPerPlayer },
            ],
            sunkBfc: 0,
        };
    }
    if (outcome === 'draw') {
        const each = Math.floor(totalPot * MINIGAME_DRAW_PAYOUT_RATE);
        return {
            totalPot,
            payouts: [
                { userId: p1Id, amount: each },
                { userId: p2Id, amount: each },
            ],
            sunkBfc: totalPot - each * 2,
        };
    }
    const winAmt = Math.floor(totalPot * MINIGAME_WIN_PAYOUT_RATE);
    return {
        totalPot,
        payouts: [{ userId: outcome === 'p1' ? p1Id : p2Id, amount: winAmt }],
        sunkBfc: totalPot - winAmt,
    };
}
