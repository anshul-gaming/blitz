import { TOTAL_EXTRA_TIME_TURNS, TOTAL_TURNS, oppositeTeam } from './constants.js';
import { FIVE_V_FIVE_TOTAL_ET_TURNS, FIVE_V_FIVE_TOTAL_TURNS } from './fiveVfiveTables.js';
import { formatShootoutKickHeadline, resolveShootoutAfkTimeout, resolveShootoutOutcomeGifKey } from './afkTimeoutHelper.js';
import { getSlot, getTeamCaptain, pushEvent, resolveSlotByNumberOrPos } from './matchUtils.js';
import { isTournamentMatch } from './matchVisibility.js';
import { resolveTwoLegFulltimeOrShootout } from './twoLegEngine.js';
import type {
  EngineResult, GifEventKey, MatchState, PlayerSlot, Position,
  ShootoutDirection, ShootoutKickRecord, ShootoutState, SlotNumber, TeamId,
} from '../types/match.js';

const ALL_ROLES: readonly Position[] = ['ATK', 'MID', 'DEF'];

export function enterMatchBreakState(match: MatchState, kind: 'HT' | 'ET_BREAK' | 'ET_HALFTIME'): void {
  match.status = 'HALFTIME';
  match.halfTimeKind = kind;
  match.subPhase = null;
  match.duel = null;
  match.captainPick = null;
  match.shooting = null;
  match.saving = null;
  match.cornerPass = null;
  match.cornerIntercept = null;
  match.teams[1].defReturningTurns = 0;
  match.teams[2].defReturningTurns = 0;
  match.lastPasserUserId = null;
  match.lastPasserTeam = null;
  match.halfTimeReady = {
    1: getTeamCaptain(match, 1).userId.startsWith('bot_'),
    2: getTeamCaptain(match, 2).userId.startsWith('bot_'),
  };
}

function startExtraTime(match: MatchState, events: string[], actionGifEvent?: GifEventKey): EngineResult {
  const etTotal = match.teamSize === '5v5' ? FIVE_V_FIVE_TOTAL_ET_TURNS : TOTAL_EXTRA_TIME_TURNS;
  match.extraTime = true;
  match.maxTurns = etTotal;
  enterMatchBreakState(match, 'ET_BREAK');
  pushEvent(
    match,
    events,
    `⏸️ **Extra Time Break (90' Tie: ${match.teams[1].score}-${match.teams[2].score})** • 2m break before **ET 1st Half (91'–105')**`,
  );
  return { ok: true, events, gifEvent: actionGifEvent ?? 'halftime', triggeredHalftime: true, triggeredExtraTime: true, phaseChanged: true };
}

function startPenaltyShootout(
  match: MatchState,
  events: string[],
  customHeadline?: string,
  actionGifEvent?: GifEventKey,
): EngineResult {
  const firstTeam: TeamId = match.toss.firstHalfKickoffTeam ?? 1;
  match.status = 'PENALTY_SHOOTOUT';
  match.halfTimeKind = undefined;
  match.subPhase = null;
  match.duel = null;
  match.captainPick = null;
  match.shooting = null;
  match.saving = null;
  match.cornerPass = null;
  match.cornerIntercept = null;
  match.shootout = {
    round: 1, kicksInRound: 0, firstTeam, kickingTeam: firstTeam, stage: 'CAPTAIN_PICK',
    shooterRole: null, shooterSlot: null, shooterUserId: null, chosenDirection: null,
    usedRolesThisCycle: { 1: [], 2: [] }, usedSlotsThisCycle: { 1: [], 2: [] },
    scores: { 1: 0, 2: 0 }, kicksTaken: { 1: 0, 2: 0 }, history: [], winnerTeam: null,
  };
  const fallbackMsg = `🥅 **120' AET Tie (${match.teams[1].score}-${match.teams[2].score})!** Best-of-5 **Penalty Shootout** will begin — **${match.teams[firstTeam].name}** shoots first!`;
  pushEvent(match, events, customHeadline ?? fallbackMsg);
  return { ok: true, events, gifEvent: actionGifEvent, triggeredShootout: true, phaseChanged: true };
}

export function handlePeriodCompletion(
  match: MatchState,
  events: string[],
  now: number,
  actionGifEvent?: GifEventKey,
): EngineResult {
  if (match.twoLeg) {
    return resolveTwoLegFulltimeOrShootout(match, events, now, actionGifEvent, startPenaltyShootout);
  }
  const regTotal = match.teamSize === '5v5' ? FIVE_V_FIVE_TOTAL_TURNS : TOTAL_TURNS;
  const etTotal = match.teamSize === '5v5' ? FIVE_V_FIVE_TOTAL_ET_TURNS : TOTAL_EXTRA_TIME_TURNS;
  const tied = match.teams[1].score === match.teams[2].score;
  if (match.mode === 'Knockout' && tied) {
    if (!match.extraTime && match.turn === regTotal) return startExtraTime(match, events, actionGifEvent);
    if (match.extraTime && match.turn >= etTotal) return startPenaltyShootout(match, events, undefined, actionGifEvent);
  }

  match.status = 'FINISHED';
  match.subPhase = null;
  match.duel = null;
  match.finishedAt = now;
  const label = match.extraTime ? "🏁 **Full Time (120' AET)**" : "🏁 **Full Time (90')**";
  pushEvent(match, events, `${label} • **${match.teams[1].name} ${match.teams[1].score} - ${match.teams[2].score} ${match.teams[2].name}**`);
  return { ok: true, events, gifEvent: actionGifEvent ?? 'fulltime', triggeredFulltime: true, phaseChanged: true };
}

export function enterExtraTimeHalftimeBreak(match: MatchState, events: string[], actionGifEvent?: GifEventKey): EngineResult {
  enterMatchBreakState(match, 'ET_HALFTIME');
  pushEvent(match, events, `⏸️ **ET Half-Time (105' ET • ${match.teams[1].score}-${match.teams[2].score})** • 2m break before **ET 2nd Half (106'–120')**`);
  return { ok: true, events, gifEvent: actionGifEvent ?? 'halftime', triggeredHalftime: true, phaseChanged: true };
}

export function getEligibleShootoutRoles(match: MatchState, teamId: TeamId): Position[] {
  const used = match.shootout?.usedRolesThisCycle[teamId] ?? [];
  const available = ALL_ROLES.filter((r) => !used.includes(r));
  return available.length > 0 ? available : [...ALL_ROLES];
}

export function getEligibleShootoutSlots(match: MatchState, teamId: TeamId): SlotNumber[] {
  const start = teamId === 1 ? 1 : 6;
  const all = [0, 1, 2, 3, 4].map((i) => (start + i) as SlotNumber).filter((s) => Boolean(match.slots[s]));
  const used = match.shootout?.usedSlotsThisCycle?.[teamId] ?? [];
  const avail = all.filter((s) => !used.includes(s));
  return avail.length > 0 ? avail : all;
}

export function pickShootoutTaker(match: MatchState, actorId: string, roleOrSlot: Position | `SLOT:${SlotNumber}`): EngineResult {
  const so = match.shootout;
  if (match.status !== 'PENALTY_SHOOTOUT' || !so || so.stage !== 'CAPTAIN_PICK') {
    return { ok: false, error: 'Shootout captain selection is not active.', events: [] };
  }
  const captain = getTeamCaptain(match, so.kickingTeam);
  if (actorId !== captain.userId) return { ok: false, error: `Only **${captain.displayName}** can pick.`, events: [] };

  let taker;
  if (match.teamSize === '5v5') {
    const eligibleSlots = getEligibleShootoutSlots(match, so.kickingTeam);
    const chosenNum = roleOrSlot.startsWith('SLOT:')
      ? (Number(roleOrSlot.slice(5)) as SlotNumber)
      : (eligibleSlots.find((sn) => match.slots[sn]?.position === roleOrSlot) ?? eligibleSlots[0]!);
    if (!eligibleSlots.includes(chosenNum)) return { ok: false, error: 'That player already kicked in this cycle.', events: [] };
    taker = match.slots[chosenNum]!;
  } else {
    const eligible = getEligibleShootoutRoles(match, so.kickingTeam);
    if (!eligible.includes(roleOrSlot as Position)) return { ok: false, error: `${roleOrSlot} already kicked in this cycle.`, events: [] };
    taker = getSlot(match, so.kickingTeam, roleOrSlot as Position);
  }

  so.shooterRole = taker.position;
  so.shooterSlot = taker.slot;
  so.shooterUserId = taker.userId;
  so.chosenDirection = null;
  so.stage = 'STRIKER_PICK';
  const events: string[] = [];
  pushEvent(match, events, `🥅 **${taker.displayName}** (${taker.role5v5 ?? taker.position}) steps up (Round ${so.round}) — **30s** to shoot!`);
  return { ok: true, events, gifEvent: 'shootout_kick', actorUserId: taker.userId, phaseChanged: true };
}

export function submitShootoutShot(match: MatchState, actorId: string, direction: ShootoutDirection): EngineResult {
  const so = match.shootout;
  if (match.status !== 'PENALTY_SHOOTOUT' || !so || so.stage !== 'STRIKER_PICK' || !so.shooterUserId) {
    return { ok: false, error: 'Shootout shot selection is not active.', events: [] };
  }
  if (actorId !== so.shooterUserId) return { ok: false, error: 'Only the selected taker can shoot.', events: [] };

  const shooter = resolveSlotByNumberOrPos(match, so.kickingTeam, so.shooterRole!, so.shooterSlot ?? undefined);
  const saver = getSlot(match, oppositeTeam(so.kickingTeam), 'DEF');
  so.chosenDirection = direction;
  so.stage = 'DEF_PICK';
  const events: string[] = [];
  pushEvent(match, events, `🎯 **${shooter.displayName}** locked their kick! 🧤 **${saver.displayName}** has **30s** to pick **Left / Right / Centre**.`);
  return { ok: true, events, gifEvent: 'kicking', actorUserId: shooter.userId, phaseChanged: true };
}

function resolveWinner(so: ShootoutState): TeamId | null {
  if (so.round <= 5) {
    const rem1 = Math.max(0, 5 - so.kicksTaken[1]);
    const rem2 = Math.max(0, 5 - so.kicksTaken[2]);
    if (so.scores[1] > so.scores[2] + rem2) return 1;
    if (so.scores[2] > so.scores[1] + rem1) return 2;
    if (so.kicksTaken[1] >= 5 && so.kicksTaken[2] >= 5 && so.scores[1] !== so.scores[2]) {
      return so.scores[1] > so.scores[2] ? 1 : 2;
    }
    return null;
  }
  if (so.kicksTaken[1] === so.kicksTaken[2] && so.scores[1] !== so.scores[2]) {
    return so.scores[1] > so.scores[2] ? 1 : 2;
  }
  return null;
}

function completeShootoutKick(
  match: MatchState,
  scored: boolean,
  shotDir: ShootoutDirection,
  diveDir: ShootoutDirection,
  now: number,
  opts?: {
    afkOutcome?: ShootoutKickRecord['afkOutcome'];
    shooterSlot?: PlayerSlot;
    saverSlot?: PlayerSlot;
    extraEvents?: string[];
  },
): EngineResult {
  const so = match.shootout!;
  const defTeam = oppositeTeam(so.kickingTeam);
  const shooter = opts?.shooterSlot ?? resolveSlotByNumberOrPos(match, so.kickingTeam, so.shooterRole!, so.shooterSlot ?? undefined);
  const saver = opts?.saverSlot ?? getSlot(match, defTeam, 'DEF');

  so.kicksTaken[so.kickingTeam] += 1;
  if (scored) {
    so.scores[so.kickingTeam] += 1;
    match.stats[shooter.userId]!.penaltyGoals += 1;
  } else {
    match.stats[shooter.userId]!.penaltiesLost += 1;
    if (opts?.afkOutcome !== 'STRIKER_AFK') {
      match.stats[saver.userId]!.penaltySaves += 1;
      match.stats[saver.userId]!.saves += 1;
    }
  }

  const used = so.usedRolesThisCycle[so.kickingTeam];
  const nextUsed = [...used, so.shooterRole!];
  so.usedRolesThisCycle[so.kickingTeam] = nextUsed.length >= 3 ? [] : nextUsed;
  so.usedSlotsThisCycle ??= { 1: [], 2: [] };
  const nextUsedSlots = [...so.usedSlotsThisCycle[so.kickingTeam], shooter.slot];
  so.usedSlotsThisCycle[so.kickingTeam] = nextUsedSlots.length >= (match.teamSize === '5v5' ? 5 : 3) ? [] : nextUsedSlots;

  const rec: ShootoutKickRecord = {
    round: so.round, team: so.kickingTeam, shooterId: shooter.userId, shooterName: shooter.displayName,
    saverId: saver.userId, scored, shotDir, diveDir, ...(opts?.afkOutcome ? { afkOutcome: opts.afkOutcome } : {}),
  };
  so.history.push(rec);

  const isTourney = isTournamentMatch(match);
  const events: string[] = [];
  const label = formatShootoutKickHeadline(scored, shooter.displayName, saver.displayName, shotDir, diveDir, isTourney, opts?.afkOutcome);
  pushEvent(match, events, `${label} • Pens: **${match.teams[1].name} ${so.scores[1]} - ${so.scores[2]} ${match.teams[2].name}**`);
  if (opts?.extraEvents?.length) {
    events.push(...opts.extraEvents);
    match.eventLog.push(...opts.extraEvents);
  }

  const winner = resolveWinner(so);
  const dirGif = resolveShootoutOutcomeGifKey(isTourney, scored, shotDir, opts?.afkOutcome);
  if (winner) {
    so.winnerTeam = winner;
    match.status = 'FINISHED';
    match.finishedAt = now;
    pushEvent(match, events, `🏆 **${match.teams[winner].name} wins the Penalty Shootout (${so.scores[1]}-${so.scores[2]})!**`);
    return {
      ok: true, events, gifEvent: dirGif,
      actorUserId: scored ? shooter.userId : saver.userId, shootoutKickResult: rec, triggeredFulltime: true, phaseChanged: true,
    };
  }

  if (so.kicksInRound === 0) {
    so.kicksInRound = 1;
    so.kickingTeam = defTeam;
  } else {
    so.kicksInRound = 0;
    so.round += 1;
    so.kickingTeam = so.firstTeam;
  }
  so.stage = 'CAPTAIN_PICK';
  so.shooterRole = null;
  so.shooterSlot = null;
  so.shooterUserId = null;
  so.chosenDirection = null;

  return {
    ok: true, events, gifEvent: dirGif,
    actorUserId: scored ? shooter.userId : saver.userId, shootoutKickResult: rec, phaseChanged: true,
  };
}

export function submitShootoutSave(match: MatchState, actorId: string, diveDir: ShootoutDirection, now = Date.now()): EngineResult {
  const so = match.shootout;
  if (match.status !== 'PENALTY_SHOOTOUT' || !so || so.stage !== 'DEF_PICK' || !so.chosenDirection) {
    return { ok: false, error: 'Defender dive is not active.', events: [] };
  }
  const defTeam = oppositeTeam(so.kickingTeam);
  const saver = getSlot(match, defTeam, 'DEF');
  if (actorId !== saver.userId) return { ok: false, error: `Only **${saver.displayName}** (DEF) can dive.`, events: [] };

  const shooter = resolveSlotByNumberOrPos(match, so.kickingTeam, so.shooterRole!, so.shooterSlot ?? undefined);
  return completeShootoutKick(match, diveDir !== so.chosenDirection, so.chosenDirection, diveDir, now, {
    shooterSlot: shooter, saverSlot: saver,
  });
}

export function forceResolveShootoutTimeout(match: MatchState, now = Date.now()): EngineResult {
  const so = match.shootout;
  if (match.status !== 'PENALTY_SHOOTOUT' || !so) return { ok: false, error: 'Shootout not active.', events: [] };
  if (so.stage === 'CAPTAIN_PICK') {
    const cap = getTeamCaptain(match, so.kickingTeam);
    if (match.teamSize === '5v5') {
      return pickShootoutTaker(match, cap.userId, `SLOT:${getEligibleShootoutSlots(match, so.kickingTeam)[0]!}`);
    }
    return pickShootoutTaker(match, cap.userId, getEligibleShootoutRoles(match, so.kickingTeam)[0]!);
  }
  return resolveShootoutAfkTimeout(match, now, completeShootoutKick);
}
