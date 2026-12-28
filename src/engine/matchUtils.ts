import { formatShortClockMinute, getMatchAddedTime } from './clock.js';
import { EXTRA_TIME_HALF_TURN, HALFTIME_TURN, SHOT_CATALOG, getSlotNumber, oppositeTeam } from './constants.js';
import {
  FIVE_V_FIVE_DUAL_GK_SHOT_EXTRA,
  FIVE_V_FIVE_ET_HALF_TURN,
  FIVE_V_FIVE_HALFTIME_TURN,
  FIVE_V_FIVE_TOTAL_TURNS,
} from './fiveVfiveTables.js';
import { advanceExtraTimeHalftimeKickoff, handlePeriodCompletion } from './knockoutEngine.js';
import { applyDynamicWeatherTick, getWeatherAdjustedShotOptions, isRainingMatch } from './weatherEngine.js';
import type {
  DuelKind, DuelState, EngineResult, GifEventKey, MatchState,
  PlayerMatchStats, PlayerSlot, Position, ShotContextKind, SlotNumber, TeamId,
} from '../types/match.js';

export interface UserIdentity {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
}

export interface DuelOptionDef {
  id: string;
  label: string;
  description: string;
}

export const OPTION_META: Record<string, { label: string; description: string }> = {
  DRIBBLE: { label: 'Dribble', description: 'Carry forward / beat marker' },
  PASS_TO_ATK: { label: 'Pass to ATK', description: 'Pass to Attacker' },
  PASS_TO_MID: { label: 'Pass to MID', description: 'Pass to Midfielder' },
  PASS_TO_DEF: { label: 'Pass to DEF', description: 'Pass to Defender' },
  LONG_PASS_TO_ATK: { label: 'Long Pass to ATK', description: 'Long ball to Attacker' },
  PASS_BACK: { label: 'Pass Back', description: 'Play ball back' },
  KEEP: { label: 'Keep', description: 'Hold possession' },
  THROUGH_PASS_TO_DEF: { label: 'Through Pass to DEF', description: 'Through ball to overlapping DEF' },
  HOLD_BALL: { label: 'Hold the Ball', description: 'Hold up play and move the ball to ATK' },
  WHIP_CROSS: { label: 'Whip a Cross', description: 'Cross for a 5-option ATK header' },
  FIRST_TIME_SHOT: { label: 'First Time Shot', description: 'Direct 4-option shot on goal' },
  TIMED_SHOT: { label: 'Timed Shot', description: 'Composed timed shot (5 options)' },
  STEAM_THROUGH: { label: 'Steam Through', description: 'Burst into midfield' },
  LONG_SHOT: { label: 'Long Shot', description: 'Strike from distance' },
  TACKLE: { label: 'Tackle', description: 'Win ball (risks foul vs pass/shot)' },
};

export function toOptionDefs(ids: string[]): DuelOptionDef[] {
  return ids.map((id) => ({
    id,
    label: OPTION_META[id]?.label ?? id,
    description: OPTION_META[id]?.description ?? id,
  }));
}

export function getPlayerCount(match: MatchState): number {
  return Object.keys(match.slots).length;
}

export function canShowLivescore(match: MatchState): boolean {
  const req = match.teamSize === '5v5' ? 10 : 6;
  return getPlayerCount(match) >= req && match.status !== 'LOBBY';
}

export function findPlayerSlot(match: MatchState, userId: string): PlayerSlot | null {
  for (const s of Object.values(match.slots)) {
    if (s && s.userId === userId) return s;
  }
  return null;
}

export function getSlot(match: MatchState, team: TeamId, position: Position): PlayerSlot {
  if (match.teamSize === '5v5') {
    const start = team === 1 ? 1 : 6;
    const matches: PlayerSlot[] = [];
    for (let i = 0; i < 5; i++) {
      const s = match.slots[(start + i) as 1];
      if (s && s.position === position) matches.push(s);
    }
    if (matches.length > 0) return matches[0]!;
    for (let i = 0; i < 5; i++) {
      const s = match.slots[(start + i) as 1];
      if (s) return s;
    }
    throw new Error(`Missing 5v5 slot for team ${team}, ${position}`);
  }
  const slotNum = getSlotNumber(team, position);
  const slot = match.slots[slotNum];
  if (!slot) {
    throw new Error(`Missing slot ${slotNum} (team ${team}, ${position})`);
  }
  return slot;
}

export function resolveSlotByNumberOrPos(
  match: MatchState,
  team: TeamId,
  position: Position,
  explicitSlot?: SlotNumber,
): PlayerSlot {
  if (explicitSlot) {
    const s = match.slots[explicitSlot];
    if (s && s.team === team) return s;
  }
  return getSlot(match, team, position);
}

export function getPrimaryCaptainSlotNumber(match: MatchState, team: TeamId): SlotNumber | null {
  const capPos = match.teams[team].captainPosition;
  if (match.teamSize === '5v5') {
    const start = team === 1 ? 1 : 6;
    for (let i = 0; i < 5; i++) {
      const sn = (start + i) as SlotNumber;
      if (match.slots[sn]?.position === capPos) return sn;
    }
    return null;
  }
  const slotNum = getSlotNumber(team, capPos);
  return match.slots[slotNum] ? slotNum : null;
}

export function getTeamCaptain(match: MatchState, team: TeamId): PlayerSlot {
  return getSlot(match, team, match.teams[team].captainPosition);
}

export function getActorCaptainTeam(match: MatchState, userId: string): TeamId | null {
  for (const teamId of [1, 2] as const) {
    const capSlot = getPrimaryCaptainSlotNumber(match, teamId);
    if (capSlot && match.slots[capSlot]?.userId === userId) return teamId;
  }
  return null;
}

export function ensureStats(match: MatchState, user: UserIdentity, team: TeamId): PlayerMatchStats {
  const existing = match.stats[user.id];
  if (existing) {
    existing.username = user.username;
    existing.team = team;
    return existing;
  }
  const created: PlayerMatchStats = {
    userId: user.id,
    username: user.username,
    team,
    goals: 0,
    assists: 0,
    shotsTaken: 0,
    successfulDribbles: 0,
    passesCompleted: 0,
    possessionWon: 0,
    possessionLost: 0,
    saves: 0,
    interceptions: 0,
    tacklesWon: 0,
    foulsCommitted: 0,
    foulsEarned: 0,
    penaltiesWon: 0,
    penaltiesLost: 0,
    penaltyGoals: 0,
    penaltySaves: 0,
  };
  match.stats[user.id] = created;
  return created;
}

/** Keeps only minimal recent status without accumulating noisy history dumps. */
export function pushEvent(match: MatchState, events: string[], text: string): void {
  events.push(text);
  match.eventLog = [text];
}

export const DUEL_ROLES: Record<DuelKind, { pos: Position; fac: Position }> = {
  MID_VS_MID: { pos: 'MID', fac: 'MID' },
  MID_VS_DEF: { pos: 'MID', fac: 'DEF' },
  ATK_VS_DEF: { pos: 'ATK', fac: 'DEF' },
  CORNER_INTERCEPT_ATK_VS_DEF: { pos: 'ATK', fac: 'DEF' },
  DEF_VS_ATK: { pos: 'DEF', fac: 'ATK' },
  DEF_MIDFIELD_VS_MID: { pos: 'DEF', fac: 'MID' },
  DEF_ATTACKING_VS_DEF: { pos: 'DEF', fac: 'DEF' },
  DEF_THROUGH_VS_DEF: { pos: 'DEF', fac: 'DEF' },
  DEF_VS_DEF: { pos: 'DEF', fac: 'DEF' },
  MID_DEFENSE_RECOVERY: { pos: 'MID', fac: 'ATK' },
};

export function transitionToDuel(
  match: MatchState,
  kind: DuelKind,
  possessingTeam: TeamId,
  keepUpgrade: DuelState['keepUpgrade'] = null,
  possessionSlot?: SlotNumber,
  facingSlot?: SlotNumber,
): void {
  const roles = DUEL_ROLES[kind];
  match.subPhase = 'DUEL';
  match.duel = {
    kind,
    possessingTeam,
    possessionRole: roles.pos,
    facingRole: roles.fac,
    possessionSlot,
    facingSlot,
    keepUpgrade,
    possessionChoice: null,
    facingChoice: null,
  };
}

export function enterShooting(
  match: MatchState,
  context: ShotContextKind,
  shootingTeam: TeamId,
  shooterRole: Position,
  shooterSlot?: SlotNumber,
): void {
  const shooter = resolveSlotByNumberOrPos(match, shootingTeam, shooterRole, shooterSlot);
  const defendingTeam = oppositeTeam(shootingTeam);
  const isDualGk =
    match.teamSize === '5v5' &&
    match.formations?.[defendingTeam] === '2-1-2' &&
    match.teams[defendingTeam].defReturningTurns === 0 &&
    context !== 'PENALTY';
  const baseOpts = getWeatherAdjustedShotOptions(context, SHOT_CATALOG[context], isRainingMatch(match));
  const options =
    isDualGk && !baseOpts.includes(FIVE_V_FIVE_DUAL_GK_SHOT_EXTRA) && baseOpts.length < 10
      ? [...baseOpts, FIVE_V_FIVE_DUAL_GK_SHOT_EXTRA]
      : baseOpts;

  match.stats[shooter.userId]!.shotsTaken += 1;
  match.duel = null;
  match.captainPick = null;
  match.subPhase = 'SHOOTING';
  match.shooting = {
    context,
    shootingTeam,
    shooterRole,
    shooterSlot: shooter.slot,
    shooterUserId: shooter.userId,
    options,
  };
}

export function finalizeTurnProgress(
  match: MatchState,
  events: string[],
  now: number,
  kickoffAfterGoalTeam: TeamId | null = null,
  skipDefDecrementForTeam: TeamId | null = null,
  gifEvent?: GifEventKey,
): EngineResult {
  for (const tId of [1, 2] as const) {
    if (tId !== skipDefDecrementForTeam && match.teams[tId].defReturningTurns > 0) {
      match.teams[tId].defReturningTurns -= 1;
      if (match.teams[tId].defReturningTurns === 0) {
        const defSlot = getSlot(match, tId, 'DEF');
        pushEvent(match, events, `🛡️ **${defSlot.displayName}** back in defense.`);
      }
    }
  }

  if (match.turn >= match.maxTurns) {
    return handlePeriodCompletion(match, events, now, gifEvent);
  }

  const htTurn = match.teamSize === '5v5' ? FIVE_V_FIVE_HALFTIME_TURN : HALFTIME_TURN;
  const ftTurn = match.teamSize === '5v5' ? FIVE_V_FIVE_TOTAL_TURNS : 28;
  const { firstHalf, secondHalf } = getMatchAddedTime(match);
  if (match.turn === htTurn && !match.halfTimeTriggered) {
    match.halfTimeTriggered = true;
    match.halftimeScore = [match.teams[1].score, match.teams[2].score];
    match.status = 'HALFTIME';
    match.subPhase = null;
    match.duel = null;
    match.halfTimeReady = { 1: getTeamCaptain(match, 1).userId.startsWith('bot_'), 2: getTeamCaptain(match, 2).userId.startsWith('bot_') };
    pushEvent(match, events, `⏸️ **Half-Time (45+${firstHalf}')** • 2m break`);
    return { ok: true, events, gifEvent: gifEvent ?? 'halftime', triggeredHalftime: true, phaseChanged: true };
  }
  const ethTurn = match.teamSize === '5v5' ? FIVE_V_FIVE_ET_HALF_TURN : EXTRA_TIME_HALF_TURN;
  if (match.extraTime && match.turn === ethTurn) {
    return advanceExtraTimeHalftimeKickoff(match, events, kickoffAfterGoalTeam);
  }
  match.turn += 1;
  if (match.turn === htTurn - 1) {
    pushEvent(match, events, `⏱️ **+${firstHalf}' Added Time** (45+${firstHalf}')`);
  } else if (match.turn === ftTurn - 2) {
    pushEvent(match, events, `⏱️ **+${secondHalf}' Added Time** (90+${secondHalf}')`);
  }
  applyDynamicWeatherTick(match, events);

  if (kickoffAfterGoalTeam !== null) {
    match.duel = null;
    match.teams[1].defReturningTurns = 0;
    match.teams[2].defReturningTurns = 0;
    match.kickoffTeam = kickoffAfterGoalTeam;
    match.subPhase = 'KICKOFF';
    pushEvent(match, events, `⚽ **Kick-Off (${formatShortClockMinute(match)})** • ${match.teams[kickoffAfterGoalTeam].name}`);
  }

  return { ok: true, events, gifEvent, phaseChanged: true };
}
