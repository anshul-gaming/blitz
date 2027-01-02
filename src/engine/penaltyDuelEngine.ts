import type { ShootoutDirection } from '../types/match.js';
import type { UserIdentity } from './matchUtils.js';

export type PenaltyDuelSlot = 1 | 2;
export type PenaltyDuelStage = 'ACCEPT' | 'TOSS_ORDER' | 'STRIKER_PICK' | 'DEF_PICK';
export type PenaltyDuelStatus = 'PENDING_ACCEPT' | 'ACTIVE' | 'FINISHED' | 'CANCELLED';

export interface PenaltyDuelKickRecord {
  round: number;
  turnSlot: PenaltyDuelSlot;
  kickerId: string;
  kickerName: string;
  keeperId: string;
  scored: boolean;
  shotDir: ShootoutDirection;
  diveDir: ShootoutDirection;
}

export interface PenaltyDuelState {
  id: string;
  guildId: string;
  channelId: string;
  challenger: UserIdentity;
  opponent: UserIdentity;
  betPerPlayer?: number;
  settled?: boolean;
  status: PenaltyDuelStatus;
  stage: PenaltyDuelStage;
  tossWinnerSlot: PenaltyDuelSlot | null;
  firstKickerSlot: PenaltyDuelSlot | null;
  round: number;
  turnSlot: PenaltyDuelSlot;
  chosenDirection: ShootoutDirection | null;
  scores: Record<PenaltyDuelSlot, number>;
  kicksTaken: Record<PenaltyDuelSlot, number>;
  history: PenaltyDuelKickRecord[];
  winnerSlot: PenaltyDuelSlot | null;
  createdAt: number;
  expiresAt: number;
  activeMessageId?: string | null;
}

export interface PenaltyDuelResult {
  ok: boolean;
  error?: string;
  eventText?: string;
  kickResult?: PenaltyDuelKickRecord;
  finished?: boolean;
  gifKey?: string;
}

export function createPenaltyDuel(params: {
  id: string;
  guildId: string;
  channelId: string;
  challenger: UserIdentity;
  opponent: UserIdentity;
  betPerPlayer?: number;
  now?: number;
}): PenaltyDuelState {
  const now = params.now ?? Date.now();
  return {
    id: params.id,
    guildId: params.guildId,
    channelId: params.channelId,
    challenger: params.challenger,
    opponent: params.opponent,
    betPerPlayer: params.betPerPlayer ?? 0,
    status: 'PENDING_ACCEPT',
    stage: 'ACCEPT',
    tossWinnerSlot: null,
    firstKickerSlot: null,
    round: 1,
    turnSlot: 1,
    chosenDirection: null,
    scores: { 1: 0, 2: 0 },
    kicksTaken: { 1: 0, 2: 0 },
    history: [],
    winnerSlot: null,
    createdAt: now,
    expiresAt: now + 60_000,
    activeMessageId: null,
  };
}

export function getPenaltyDuelActor(duel: PenaltyDuelState, slot: PenaltyDuelSlot): UserIdentity {
  return slot === 1 ? duel.challenger : duel.opponent;
}

export function getPenaltyDuelOrder(duel: PenaltyDuelState): { first: PenaltyDuelSlot; second: PenaltyDuelSlot } {
  const first = duel.firstKickerSlot ?? 1;
  return { first, second: first === 1 ? 2 : 1 };
}

export function respondPenaltyDuelChallenge(
  duel: PenaltyDuelState,
  actorId: string,
  accept: boolean,
  randomFn: () => number = Math.random,
): PenaltyDuelResult {
  if (duel.status !== 'PENDING_ACCEPT' || duel.stage !== 'ACCEPT') {
    return { ok: false, error: 'This 1v1 penalty challenge is no longer waiting for a response.' };
  }
  if (actorId !== duel.opponent.id) {
    return { ok: false, error: `Only **${duel.opponent.displayName}** can accept or reject this challenge.` };
  }
  if (!accept) {
    duel.status = 'CANCELLED';
    return { ok: true, eventText: `❌ **${duel.opponent.displayName}** declined **${duel.challenger.displayName}**'s 1v1 Penalty Shootout challenge.` };
  }
  const tossWinner: PenaltyDuelSlot = randomFn() < 0.5 ? 1 : 2;
  const winner = getPenaltyDuelActor(duel, tossWinner);
  duel.status = 'ACTIVE';
  duel.tossWinnerSlot = tossWinner;
  duel.stage = 'TOSS_ORDER';
  return {
    ok: true,
    gifKey: 'toss',
    eventText: `🪙 **Coin Toss!** **${winner.displayName}** won the toss — pick whether to kick **First** or **Second**!`,
  };
}

export function choosePenaltyDuelOrder(
  duel: PenaltyDuelState,
  actorId: string,
  order: 'FIRST' | 'SECOND',
): PenaltyDuelResult {
  if (duel.status !== 'ACTIVE' || duel.stage !== 'TOSS_ORDER' || !duel.tossWinnerSlot) {
    return { ok: false, error: 'Coin toss order choice is not active right now.' };
  }
  const tossWinner = getPenaltyDuelActor(duel, duel.tossWinnerSlot);
  if (actorId !== tossWinner.id) {
    return { ok: false, error: `Only **${tossWinner.displayName}** won the toss and can choose First or Second.` };
  }
  const otherSlot: PenaltyDuelSlot = duel.tossWinnerSlot === 1 ? 2 : 1;
  const firstSlot: PenaltyDuelSlot = order === 'FIRST' ? duel.tossWinnerSlot : otherSlot;
  const secondSlot: PenaltyDuelSlot = firstSlot === 1 ? 2 : 1;
  duel.firstKickerSlot = firstSlot;
  duel.turnSlot = firstSlot;
  duel.round = 1;
  duel.stage = 'STRIKER_PICK';
  const firstPlayer = getPenaltyDuelActor(duel, firstSlot);
  const secondPlayer = getPenaltyDuelActor(duel, secondSlot);
  return {
    ok: true,
    gifKey: 'penalty',
    eventText: `🪙 **${tossWinner.displayName}** chose **Start ${order === 'FIRST' ? 'First' : 'Second'}**!\n\n1️⃣ **${firstPlayer.displayName}** kicks **1st**  •  2️⃣ **${secondPlayer.displayName}** defends **1st**`,
  };
}

export function submitPenaltyDuelShot(
  duel: PenaltyDuelState,
  actorId: string,
  direction: ShootoutDirection,
): PenaltyDuelResult {
  if (duel.status !== 'ACTIVE' || duel.stage !== 'STRIKER_PICK') {
    return { ok: false, error: 'Not waiting for the penalty taker right now.' };
  }
  const kicker = getPenaltyDuelActor(duel, duel.turnSlot);
  if (actorId !== kicker.id) {
    return { ok: false, error: `Only **${kicker.displayName}** is kicking right now.` };
  }
  duel.chosenDirection = direction;
  duel.stage = 'DEF_PICK';
  return {
    ok: true,
    gifKey: 'kicking',
    eventText: `🎯 **${kicker.displayName}** placed their shot! Keeper steps across the line...`,
  };
}

function resolvePenaltyDuelWinner(duel: PenaltyDuelState): PenaltyDuelSlot | null {
  if (duel.round <= 5) {
    const rem1 = Math.max(0, 5 - duel.kicksTaken[1]);
    const rem2 = Math.max(0, 5 - duel.kicksTaken[2]);
    if (duel.scores[1] > duel.scores[2] + rem2) return 1;
    if (duel.scores[2] > duel.scores[1] + rem1) return 2;
    if (duel.kicksTaken[1] >= 5 && duel.kicksTaken[2] >= 5 && duel.scores[1] !== duel.scores[2]) {
      return duel.scores[1] > duel.scores[2] ? 1 : 2;
    }
    return null;
  }
  if (duel.kicksTaken[1] === duel.kicksTaken[2] && duel.scores[1] !== duel.scores[2]) {
    return duel.scores[1] > duel.scores[2] ? 1 : 2;
  }
  return null;
}

export function submitPenaltyDuelSave(
  duel: PenaltyDuelState,
  actorId: string,
  diveDir: ShootoutDirection,
): PenaltyDuelResult {
  if (duel.status !== 'ACTIVE' || duel.stage !== 'DEF_PICK' || !duel.chosenDirection) {
    return { ok: false, error: 'Not waiting for the goalkeeper dive right now.' };
  }
  const kickSlot = duel.turnSlot;
  const keepSlot: PenaltyDuelSlot = kickSlot === 1 ? 2 : 1;
  const kicker = getPenaltyDuelActor(duel, kickSlot);
  const keeper = getPenaltyDuelActor(duel, keepSlot);
  if (actorId !== keeper.id) {
    return { ok: false, error: `Only **${keeper.displayName}** can dive right now.` };
  }

  const shotDir = duel.chosenDirection;
  const scored = diveDir !== shotDir;
  duel.kicksTaken[kickSlot] += 1;
  if (scored) duel.scores[kickSlot] += 1;

  const kickResult: PenaltyDuelKickRecord = {
    round: duel.round,
    turnSlot: kickSlot,
    kickerId: kicker.id,
    kickerName: kicker.displayName,
    keeperId: keeper.id,
    scored,
    shotDir,
    diveDir,
  };
  duel.history.push(kickResult);

  const gifKey = `shootout_${shotDir.toLowerCase()}_${scored ? 'goal' : 'miss'}`;
  const outcomeLine = scored
    ? `⚽ **GOAL!!** **${kicker.displayName}** placed **${shotDir}** (GK dived **${diveDir}**)`
    : `🧤 **SAVED!!** **${keeper.displayName}** read **${shotDir}** (GK dived **${diveDir}**)`;

  const winner = resolvePenaltyDuelWinner(duel);
  if (winner) {
    duel.winnerSlot = winner;
    duel.status = 'FINISHED';
    duel.chosenDirection = null;
    const winPlayer = getPenaltyDuelActor(duel, winner);
    return {
      ok: true,
      finished: true,
      kickResult,
      gifKey,
      eventText: `${outcomeLine}\n\n🏆 **${winPlayer.displayName} wins the 1v1 Shootout (${duel.scores[1]} - ${duel.scores[2]})!**`,
    };
  }

  const { first, second } = getPenaltyDuelOrder(duel);
  if (kickSlot === first) {
    duel.turnSlot = second;
  } else {
    duel.turnSlot = first;
    duel.round += 1;
  }
  duel.stage = 'STRIKER_PICK';
  duel.chosenDirection = null;

  return { ok: true, finished: false, kickResult, gifKey, eventText: outcomeLine };
}

export function forceResolvePenaltyDuelTimeout(duel: PenaltyDuelState): PenaltyDuelResult {
  if (duel.status === 'PENDING_ACCEPT') {
    duel.status = 'CANCELLED';
    return { ok: true, finished: true, eventText: `⌛ **${duel.opponent.displayName}** did not respond in time — 1v1 Penalty challenge cancelled.` };
  }
  if (duel.status !== 'ACTIVE') return { ok: false, error: 'Duel already finished.' };
  if (duel.stage === 'TOSS_ORDER') {
    return choosePenaltyDuelOrder(duel, getPenaltyDuelActor(duel, duel.tossWinnerSlot ?? 1).id, 'FIRST');
  }
  if (duel.stage === 'STRIKER_PICK') {
    return submitPenaltyDuelShot(duel, getPenaltyDuelActor(duel, duel.turnSlot).id, 'CENTRE');
  }
  const keepSlot: PenaltyDuelSlot = duel.turnSlot === 1 ? 2 : 1;
  return submitPenaltyDuelSave(duel, getPenaltyDuelActor(duel, keepSlot).id, 'CENTRE');
}
