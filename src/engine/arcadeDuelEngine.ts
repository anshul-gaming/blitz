import type { UserIdentity } from './matchUtils.js';
import type { ArcadeApproachMove, ArcadeDefenseMove, ArcadeDuelState } from '../types/minigame.js';

const SIX_SHOTS = ['Top Left', 'Top Right', 'Bottom Left', 'Bottom Right', 'Chip', 'Power Shot'] as const;
const FOUR_SHOTS = ['Top Left', 'Top Right', 'Bottom Left', 'Bottom Right'] as const;
const JOCKEY_THREE = ['Top Left', 'Top Right', 'Chip'] as const;
const CLOSE_THREE = ['Top Left', 'Bottom Right', 'Power Shot'] as const;

export interface ArcadeDuelResult {
  ok: boolean;
  error?: string;
  eventText?: string;
  gifKey?: string;
  goalBySlot?: 1 | 2;
  savedBySlot?: 1 | 2;
  afkGkWarn?: boolean;
  embedFooterNote?: string;
  phaseChanged?: boolean;
  finished?: boolean;
}

export function createArcadeDuel(params: {
  id: string;
  guildId: string;
  channelId: string;
  challenger: UserIdentity;
  opponent: UserIdentity;
  betPerPlayer?: number;
  now?: number;
}): ArcadeDuelState {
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
    firstAttackerSlot: null,
    attackingSlot: 1,
    attacksTaken: { 1: 0, 2: 0 },
    scores: { 1: 0, 2: 0 },
    duelPicks: { atk: null, def: null },
    shotOptions: SIX_SHOTS,
    chosenShot: null,
    isPenaltyShot: false,
    saveAttempt: 1,
    triedSaves: [],
    afkWarningsInSave: 0,
    winnerSlot: null,
    createdAt: now,
    expiresAt: now + 60_000,
    activeMessageId: null,
  };
}

export function getArcadeActor(duel: ArcadeDuelState, slot: 1 | 2): UserIdentity {
  return slot === 1 ? duel.challenger : duel.opponent;
}

export function getArcadeDefenderSlot(duel: ArcadeDuelState): 1 | 2 {
  return duel.attackingSlot === 1 ? 2 : 1;
}

export function respondArcadeChallenge(
  duel: ArcadeDuelState,
  actorId: string,
  accept: boolean,
  rng: () => number = Math.random,
): ArcadeDuelResult {
  if (duel.status !== 'PENDING_ACCEPT' || duel.stage !== 'ACCEPT') {
    return { ok: false, error: 'This Arcade 1v1 challenge is no longer active.' };
  }
  if (actorId !== duel.opponent.id) {
    return { ok: false, error: `Only **${duel.opponent.displayName}** can respond to this challenge.` };
  }
  if (!accept) {
    duel.status = 'CANCELLED';
    return { ok: true, eventText: `❌ **${duel.opponent.displayName}** declined **${duel.challenger.displayName}**'s Arcade 1v1 challenge.` };
  }
  const tossSlot: 1 | 2 = rng() < 0.5 ? 1 : 2;
  const winner = getArcadeActor(duel, tossSlot);
  duel.status = 'ACTIVE';
  duel.tossWinnerSlot = tossSlot;
  duel.stage = 'TOSS_ORDER';
  return {
    ok: true,
    gifKey: 'toss',
    phaseChanged: true,
    eventText: `🪙 **Coin Toss!** **${winner.displayName}** won the toss — pick whether to **Attack First** or **Second**!`,
  };
}

export function chooseArcadeOrder(duel: ArcadeDuelState, actorId: string, order: 'FIRST' | 'SECOND'): ArcadeDuelResult {
  if (duel.status !== 'ACTIVE' || duel.stage !== 'TOSS_ORDER' || !duel.tossWinnerSlot) {
    return { ok: false, error: 'Toss order pick is not active right now.' };
  }
  const winner = getArcadeActor(duel, duel.tossWinnerSlot);
  if (actorId !== winner.id) return { ok: false, error: `Only **${winner.displayName}** can choose order.` };
  const first: 1 | 2 = order === 'FIRST' ? duel.tossWinnerSlot : (duel.tossWinnerSlot === 1 ? 2 : 1);
  duel.firstAttackerSlot = first;
  duel.attackingSlot = first;
  duel.stage = 'DUEL_PICK';
  return {
    ok: true,
    phaseChanged: true,
    eventText: `⚡ **${winner.displayName}** chose **Start ${order === 'FIRST' ? 'First' : 'Second'}**! First to **3 Goals** (or best of 5 attacks each) wins!`,
  };
}

export function resolveArcadeWinnerSlot(duel: ArcadeDuelState): 1 | 2 | null {
  if (duel.scores[1] >= 3 && duel.scores[1] - duel.scores[2] >= 1 && duel.attacksTaken[1] === duel.attacksTaken[2]) {
    return duel.scores[1] > duel.scores[2] ? 1 : 2;
  }
  const a1 = duel.attacksTaken[1];
  const a2 = duel.attacksTaken[2];
  if (a1 < 5 || a2 < 5) {
    const rem1 = Math.max(0, 5 - a1);
    const rem2 = Math.max(0, 5 - a2);
    if (duel.scores[1] >= 3 && a1 === a2 && duel.scores[1] > duel.scores[2]) return 1;
    if (duel.scores[2] >= 3 && a1 === a2 && duel.scores[2] > duel.scores[1]) return 2;
    if (duel.scores[1] > duel.scores[2] + rem2) return 1;
    if (duel.scores[2] > duel.scores[1] + rem1) return 2;
    return null;
  }
  if (a1 === a2 && duel.scores[1] !== duel.scores[2]) return duel.scores[1] > duel.scores[2] ? 1 : 2;
  return null;
}

function advanceTurnOrFinish(duel: ArcadeDuelState, summary: string, extra?: Partial<ArcadeDuelResult>): ArcadeDuelResult {
  const atk = duel.attackingSlot;
  duel.attacksTaken[atk] += 1;
  duel.duelPicks = { atk: null, def: null };
  duel.chosenShot = null;
  duel.isPenaltyShot = false;
  duel.saveAttempt = 1;
  duel.triedSaves = [];
  duel.afkWarningsInSave = 0;

  const winner = resolveArcadeWinnerSlot(duel);
  if (winner) {
    duel.winnerSlot = winner;
    duel.status = 'FINISHED';
    const wPlayer = getArcadeActor(duel, winner);
    return {
      ok: true,
      phaseChanged: true,
      finished: true,
      ...extra,
      eventText: `${summary}\n\n🏆 **${wPlayer.displayName} wins Arcade 1v1 (${duel.scores[1]} - ${duel.scores[2]})!**`,
    };
  }
  duel.attackingSlot = getArcadeDefenderSlot(duel);
  duel.stage = 'DUEL_PICK';
  return { ok: true, phaseChanged: true, finished: false, ...extra, eventText: summary };
}

function resolveApproachDuel(duel: ArcadeDuelState, atkMove: ArcadeApproachMove, defMove: ArcadeDefenseMove): ArcadeDuelResult {
  const atk = getArcadeActor(duel, duel.attackingSlot);
  const def = getArcadeActor(duel, getArcadeDefenderSlot(duel));

  if (atkMove === 'DRIBBLE' && defMove === 'HARD_TACKLE') {
    return advanceTurnOrFinish(duel, `🧹 **Hard Tackle!** **${def.displayName}** times the challenge vs **${atk.displayName}**'s Dribble — turnover!`, { gifKey: 'tackle_win' });
  }
  if (atkMove === 'QUICK_STRIKE' && defMove === 'JOCKEY') {
    return advanceTurnOrFinish(duel, `🛡️ **Blocked!** **${def.displayName}** jockeys cleanly and shuts down **${atk.displayName}**'s Quick Strike!`, { gifKey: 'interception' });
  }
  if (atkMove === 'SKILL_MOVE' && defMove === 'HARD_TACKLE') {
    duel.isPenaltyShot = true;
    duel.shotOptions = SIX_SHOTS;
    duel.stage = 'SHOOT_PICK';
    return { ok: true, phaseChanged: true, gifKey: 'foul_card', eventText: `🟨 **PENALTY WON!** **${def.displayName}** hacked **${atk.displayName}**'s Skill Move — 6-option spot kick!` };
  }

  duel.isPenaltyShot = false;
  if (atkMove === 'DRIBBLE') duel.shotOptions = defMove === 'CLOSE_DOWN' ? CLOSE_THREE : SIX_SHOTS;
  else if (atkMove === 'SKILL_MOVE') duel.shotOptions = JOCKEY_THREE;
  else duel.shotOptions = FOUR_SHOTS;

  duel.stage = 'SHOOT_PICK';
  const gifKey = atkMove === 'DRIBBLE' ? 'dribble' : atkMove === 'SKILL_MOVE' ? 'keep_hold' : 'kicking';
  return { ok: true, phaseChanged: true, gifKey, eventText: `⚡ **Breakthrough!** **${atk.displayName}** beats **${def.displayName}** — **${duel.shotOptions.length}** shot options unlocked!` };
}

export function submitArcadeDuelPick(
  duel: ArcadeDuelState,
  actorId: string,
  side: 'atk' | 'def',
  move: ArcadeApproachMove | ArcadeDefenseMove,
): ArcadeDuelResult {
  if (duel.status !== 'ACTIVE' || duel.stage !== 'DUEL_PICK') return { ok: false, error: 'Approach duel is not active.' };
  const expectedId = side === 'atk' ? getArcadeActor(duel, duel.attackingSlot).id : getArcadeActor(duel, getArcadeDefenderSlot(duel)).id;
  if (actorId !== expectedId) return { ok: false, error: 'Only the active side player can pick that move.' };
  if (side === 'atk' && duel.duelPicks.atk) return { ok: false, error: 'Attack move already locked in.' };
  if (side === 'def' && duel.duelPicks.def) return { ok: false, error: 'Defense move already locked in.' };

  if (side === 'atk') duel.duelPicks.atk = move as ArcadeApproachMove;
  else duel.duelPicks.def = move as ArcadeDefenseMove;

  if (!duel.duelPicks.atk || !duel.duelPicks.def) return { ok: true, phaseChanged: false };
  return resolveApproachDuel(duel, duel.duelPicks.atk, duel.duelPicks.def);
}

export function submitArcadeShot(duel: ArcadeDuelState, actorId: string, shot: string): ArcadeDuelResult {
  if (duel.status !== 'ACTIVE' || duel.stage !== 'SHOOT_PICK') return { ok: false, error: 'Not waiting for a shot.' };
  const atk = getArcadeActor(duel, duel.attackingSlot);
  if (actorId !== atk.id) return { ok: false, error: `Only **${atk.displayName}** can shoot right now.` };
  if (!duel.shotOptions.includes(shot)) return { ok: false, error: 'Invalid shot choice.' };
  duel.chosenShot = shot;
  duel.saveAttempt = 1;
  duel.triedSaves = [];
  duel.afkWarningsInSave = 0;
  duel.stage = 'SAVE_PICK';
  return { ok: true, phaseChanged: true, gifKey: 'kicking', eventText: `🎯 **Strike Incoming!** **${atk.displayName}** hits it toward goal!` };
}

export function submitArcadeSave(duel: ArcadeDuelState, actorId: string, guess: string): ArcadeDuelResult {
  if (duel.status !== 'ACTIVE' || duel.stage !== 'SAVE_PICK' || !duel.chosenShot) return { ok: false, error: 'No shot to save.' };
  const defSlot = getArcadeDefenderSlot(duel);
  const def = getArcadeActor(duel, defSlot);
  const atk = getArcadeActor(duel, duel.attackingSlot);
  if (actorId !== def.id) return { ok: false, error: `Only **${def.displayName}** can save right now.` };
  if (!duel.shotOptions.includes(guess) || duel.triedSaves.includes(guess)) return { ok: false, error: 'Pick an untried corner.' };

  duel.triedSaves.push(guess);
  if (guess === duel.chosenShot) {
    return advanceTurnOrFinish(
      duel,
      `🧤 **SAVED!** **${def.displayName}** stops **${atk.displayName}**'s **${duel.chosenShot}**!`,
      { gifKey: duel.isPenaltyShot ? 'penalty_save' : 'save', savedBySlot: defSlot },
    );
  }
  if (duel.saveAttempt === 1) {
    duel.saveAttempt = 2;
    return { ok: true, phaseChanged: false, eventText: `❌ Missed (**${guess}**) — 1 save try left!` };
  }
  duel.scores[duel.attackingSlot] += 1;
  return advanceTurnOrFinish(
    duel,
    `⚽🔥 **GOAL!!** **${atk.displayName}** beats **${def.displayName}** (**${duel.chosenShot}**)!\n• Score: **${duel.challenger.displayName} ${duel.scores[1]} - ${duel.scores[2]} ${duel.opponent.displayName}**`,
    { gifKey: duel.isPenaltyShot ? 'penalty' : 'goal', goalBySlot: duel.attackingSlot },
  );
}

export function forceResolveArcadeTimeout(duel: ArcadeDuelState): ArcadeDuelResult {
  if (duel.status === 'PENDING_ACCEPT') {
    duel.status = 'CANCELLED';
    return { ok: true, finished: true, eventText: `⌛ **${duel.opponent.displayName}** did not respond — Arcade 1v1 cancelled.` };
  }
  if (duel.status !== 'ACTIVE') return { ok: false, error: 'Arcade duel already finished.' };
  if (duel.stage === 'TOSS_ORDER') return chooseArcadeOrder(duel, getArcadeActor(duel, duel.tossWinnerSlot ?? 1).id, 'FIRST');

  const atk = getArcadeActor(duel, duel.attackingSlot);
  const defSlot = getArcadeDefenderSlot(duel);
  const def = getArcadeActor(duel, defSlot);
  if (duel.stage === 'DUEL_PICK') {
    if (!duel.duelPicks.atk) {
      return advanceTurnOrFinish(duel, `⏰ **Timed Out!** **${atk.displayName}** stalled in attack — turnover!`, { gifKey: 'shot_missed' });
    }
    return resolveApproachDuel(duel, duel.duelPicks.atk, 'CLOSE_DOWN');
  }
  if (duel.stage === 'SHOOT_PICK') {
    return advanceTurnOrFinish(duel, `⏰💨 **Shot Missed (AFK)!** **${atk.displayName}** timed out — turnover!`, { gifKey: 'shot_missed' });
  }
  if (duel.afkWarningsInSave === 0 && duel.saveAttempt === 1) {
    duel.saveAttempt = 2;
    duel.afkWarningsInSave = 1;
    return {
      ok: true,
      phaseChanged: false,
      afkGkWarn: true,
      embedFooterNote: 'Note: If he goes AFK again then Goal!',
      eventText: `GK **${def.displayName}** was AFK smh smh · **1 guess left**`,
    };
  }
  duel.scores[duel.attackingSlot] += 1;
  return advanceTurnOrFinish(
    duel,
    `⏰💨 **Goalkeeper AFK!** **${def.displayName}** stalled — **${atk.displayName}** scores (**${duel.chosenShot}**)!`,
    { gifKey: duel.isPenaltyShot ? 'penalty' : 'goal', goalBySlot: duel.attackingSlot },
  );
}
