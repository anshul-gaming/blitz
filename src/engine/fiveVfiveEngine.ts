import { formatShortClockMinute } from './clock.js';
import { oppositeTeam } from './constants.js';
import { formatFacingGuessNote } from './duelTables.js';
import {
  FIVE_V_FIVE_OPTION_META, FORMATION_ROLES, ROLE5V5_TO_BASE_POS,
  get5v5CornerPriorityRoles, get5v5SlotMapping, getPairedWingRole, getVerticalPartnerRole,
} from './fiveVfiveTables.js';
import {
  DUEL_ROLES, enterShooting, finalizeTurnProgress, getActorCaptainTeam,
  getPlayerCount, getSlot, pushEvent, transitionToDuel,
} from './matchUtils.js';
import type { Formation5v5, Role5v5 } from '../types/fiveVfive.js';
import type { DuelKind, EngineResult, MatchState, PlayerSlot, Position, SlotNumber, TeamId } from '../types/match.js';

export function is5v5Match(match: MatchState): boolean {
  return match.teamSize === '5v5';
}

export function getRequiredPlayerCount(match: MatchState): number {
  return is5v5Match(match) ? 10 : 6;
}

export function setFormation5v5(
  match: MatchState,
  actorId: string,
  formation: Formation5v5,
  isOwner = false,
): EngineResult {
  if (!is5v5Match(match)) {
    return { ok: false, error: 'Formations only apply in 5v5 matches (`2-1-2` or `2-2-1`).', events: [] };
  }
  if (match.status === 'IN_PROGRESS' || match.status === 'FINISHED' || match.status === 'YEETED') {
    return { ok: false, error: 'Formation can only be changed before `/start`.', events: [] };
  }

  let targetTeam: TeamId | null = getActorCaptainTeam(match, actorId);
  if (!targetTeam && (actorId === match.hostId || isOwner)) {
    targetTeam = 1;
  }
  if (!targetTeam) {
    return { ok: false, error: 'Only the host or a team captain can set formation.', events: [] };
  }

  match.formations ??= { 1: '2-2-1', 2: '2-2-1' };
  match.formations[targetTeam] = formation;

  const baseIdx = targetTeam === 1 ? 1 : 6;
  const roles = FORMATION_ROLES[formation];
  roles.forEach((role, offset) => {
    const slotNum = (baseIdx + offset) as SlotNumber;
    const slot = match.slots[slotNum];
    if (slot) {
      slot.role5v5 = role;
      slot.position = ROLE5V5_TO_BASE_POS[role];
    }
  });

  const events: string[] = [];
  pushEvent(match, events, `📋 **${match.teams[targetTeam].name}** set 5v5 formation to **${formation}** (${roles.join(' / ')}).`);
  return { ok: true, events };
}

export function findRoleSlot5v5(match: MatchState, team: TeamId, role: Role5v5): PlayerSlot | null {
  const start = team === 1 ? 1 : 6;
  for (let i = 0; i < 5; i++) {
    const s = match.slots[(start + i) as SlotNumber];
    if (s && s.role5v5 === role) return s;
  }
  return null;
}

export function getNextSlotMeta5v5(match: MatchState, slotNum: SlotNumber) {
  const f1 = match.formations?.[1] ?? '2-2-1';
  const f2 = match.formations?.[2] ?? '2-2-1';
  return get5v5SlotMapping(f1, f2, slotNum);
}

export function getTeamSlots5v5(match: MatchState, team: TeamId): PlayerSlot[] {
  const start = team === 1 ? 1 : 6;
  const out: PlayerSlot[] = [];
  for (let i = 0; i < 5; i++) {
    const sl = match.slots[(start + i) as SlotNumber];
    if (sl) out.push(sl);
  }
  return out;
}

export function getAllySlot5v5(match: MatchState, slot: PlayerSlot): PlayerSlot | null {
  if (!is5v5Match(match)) return null;
  const paired = getPairedWingRole(slot.role5v5);
  if (paired) {
    const found = findRoleSlot5v5(match, slot.team, paired);
    if (found && found.slot !== slot.slot) return found;
  }
  return getTeamSlots5v5(match, slot.team).find((s) => s.position === slot.position && s.slot !== slot.slot) ?? null;
}

export function resolve5v5DuelTransitionSlots(
  match: MatchState,
  nextKind: DuelKind,
  nextTeam: TeamId,
  prevPosSlot: PlayerSlot,
  choice: string,
): { posSlotNum?: SlotNumber; facSlotNum?: SlotNumber } {
  if (!is5v5Match(match)) return {};
  const nextPosRole: Position =
    nextKind === 'ATK_VS_DEF' || nextKind === 'CORNER_INTERCEPT_ATK_VS_DEF' ? 'ATK'
      : nextKind === 'DEF_VS_ATK' || nextKind === 'DEF_MIDFIELD_VS_MID' || nextKind === 'DEF_ATTACKING_VS_DEF' || nextKind === 'DEF_THROUGH_VS_DEF' || nextKind === 'DEF_VS_DEF' ? 'DEF'
        : 'MID';
  let posSlotNum: SlotNumber | undefined;
  if (choice === 'DRIBBLE' || choice === 'KEEP' || choice === 'STEAM_THROUGH') {
    if (choice === 'KEEP' && prevPosSlot.team === nextTeam && nextPosRole !== prevPosSlot.position) {
      const target = getVerticalPartnerRole(prevPosSlot.role5v5, nextPosRole);
      posSlotNum = (target ? findRoleSlot5v5(match, nextTeam, target) : null)?.slot ?? getSlot(match, nextTeam, nextPosRole).slot;
    } else if (prevPosSlot.team === nextTeam && prevPosSlot.position === nextPosRole) {
      posSlotNum = prevPosSlot.slot;
    }
  } else {
    const targetRole = getVerticalPartnerRole(prevPosSlot.role5v5, nextPosRole);
    const partner = targetRole ? findRoleSlot5v5(match, nextTeam, targetRole) : null;
    posSlotNum = partner?.slot ?? getSlot(match, nextTeam, nextPosRole).slot;
  }
  const actualPos = posSlotNum ? match.slots[posSlotNum] : getSlot(match, nextTeam, nextPosRole);
  const defTeam = oppositeTeam(nextTeam);
  const facRole: Position = nextKind === 'MID_VS_MID' ? 'MID' : nextKind === 'DEF_VS_ATK' || nextKind === 'MID_DEFENSE_RECOVERY' ? 'ATK' : nextKind === 'DEF_MIDFIELD_VS_MID' ? 'MID' : 'DEF';
  const defPairRole = actualPos ? getVerticalPartnerRole(actualPos.role5v5, facRole) : null;
  const facSlot = defPairRole ? findRoleSlot5v5(match, defTeam, defPairRole) : null;
  return { posSlotNum: posSlotNum ?? actualPos?.slot, facSlotNum: facSlot?.slot };
}

export function build5v5CornerPassSetup(
  match: MatchState,
  team: TeamId,
  takerSlot: SlotNumber,
): { options: string[]; targetSlots: Record<string, SlotNumber> } {
  const mates = getTeamSlots5v5(match, team).filter((s) => s.slot !== takerSlot).slice(0, 4);
  const targetSlots: Record<string, SlotNumber> = {};
  const options = mates.map((m, idx) => {
    const kind = idx % 2 === 0 ? 'Ground Pass' : 'Lob Pass';
    const label = `${kind} to ${m.role5v5 ?? m.position} (${m.displayName})`.slice(0, 100);
    targetSlots[label] = m.slot;
    return label;
  });
  return { options, targetSlots };
}

export function build5v5CornerInterceptorQueue(match: MatchState, defTeam: TeamId): SlotNumber[] {
  const f = match.formations?.[defTeam] ?? '2-2-1';
  const seen = new Set<SlotNumber>();
  const out: SlotNumber[] = [];
  for (const r of get5v5CornerPriorityRoles(f)) {
    const sl = findRoleSlot5v5(match, defTeam, r);
    if (sl && !seen.has(sl.slot)) {
      seen.add(sl.slot);
      out.push(sl.slot);
    }
    if (out.length === 3) break;
  }
  return out;
}

export function get5v5DuelPossessionIds(match: MatchState): string[] {
  const duel = match.duel!;
  const blockSidePass = match.lastSidePassTeam === duel.possessingTeam;
  if (duel.kind === 'DEF_THROUGH_VS_DEF') return ['HOLD_BALL', 'WHIP_CROSS', 'FIRST_TIME_SHOT'];
  if (duel.kind === 'ATK_VS_DEF') {
    return [
      'DRIBBLE', 'LONG_SHOT', 'WHIP_CROSS',
      ...(blockSidePass || duel.keepUpgrade === 'TIMED_SHOT' ? [] : ['PASS_RIGHT', 'PASS_LEFT']),
      duel.keepUpgrade === 'TIMED_SHOT' ? 'TIMED_SHOT' : 'KEEP', 'PASS_BACK',
    ];
  }
  if (duel.kind === 'MID_VS_DEF' || duel.kind === 'DEF_ATTACKING_VS_DEF') {
    return ['DRIBBLE', 'LONG_SHOT', 'KEEP', 'PASS_BACK'];
  }
  if (duel.kind === 'MID_VS_MID') {
    return [
      'DRIBBLE', 'PASS_TO_ATK',
      ...(blockSidePass || duel.keepUpgrade === 'THROUGH_PASS_TO_DEF' ? [] : ['PASS_RIGHT', 'PASS_LEFT']),
      duel.keepUpgrade === 'THROUGH_PASS_TO_DEF' ? 'THROUGH_PASS_TO_DEF' : 'KEEP', 'PASS_BACK',
    ];
  }
  if (duel.kind === 'DEF_MIDFIELD_VS_MID') return ['DRIBBLE', 'PASS_TO_ATK', 'KEEP', 'PASS_BACK'];
  if (duel.kind === 'MID_DEFENSE_RECOVERY') return ['DRIBBLE', 'PASS_TO_DEF', 'LONG_PASS_TO_ATK', 'KEEP'];
  const defCount = match.formations?.[duel.possessingTeam] === '2-1-2' ? 2 : 1;
  return [
    'DRIBBLE', 'PASS_TO_MID', 'LONG_PASS_TO_ATK',
    ...(defCount >= 2 && !blockSidePass ? ['PASS_RIGHT', 'PASS_LEFT'] : []),
    duel.keepUpgrade === 'STEAM_THROUGH' ? 'STEAM_THROUGH' : 'KEEP', 'CLEAR',
  ];
}

export function format5v5OptionDefs(ids: string[]) {
  return ids.map((id) => ({
    id,
    label: FIVE_V_FIVE_OPTION_META[id]?.label ?? id,
    description: FIVE_V_FIVE_OPTION_META[id]?.description ?? id,
  }));
}

export function apply5v5SpecialOutcome(
  match: MatchState,
  posSlot: PlayerSlot,
  facSlot: PlayerSlot,
  posChoice: string,
  now: number,
  randomFn: () => number = Math.random,
): EngineResult | null {
  const duel = match.duel!;
  const possTeam = duel.possessingTeam;
  const defTeam = oppositeTeam(possTeam);
  const min = formatShortClockMinute(match);
  const facChoices = duel.facingChoices?.length ? duel.facingChoices : duel.facingChoice ? [duel.facingChoice] : [];
  const guessNote = formatFacingGuessNote(facChoices, facSlot.displayName, posChoice, FIVE_V_FIVE_OPTION_META);
  const events: string[] = [];

  if (posChoice === 'PASS_RIGHT' || posChoice === 'PASS_LEFT') {
    match.lastSidePassTeam = possTeam;
    match.stats[posSlot.userId]!.passesCompleted += 1;
    match.lastPasserUserId = posSlot.userId;
    match.lastPasserTeam = possTeam;
    const partner = getAllySlot5v5(match, posSlot) ?? posSlot;
    const gifEvent = posChoice === 'PASS_RIGHT' ? 'pass_right' : 'pass_left';
    const label = posChoice === 'PASS_RIGHT' ? 'Pass Right' : 'Pass Left';
    const is1Def = match.formations?.[defTeam] === '2-2-1';
    if (duel.kind === 'ATK_VS_DEF' && is1Def) {
      enterShooting(match, 'ATK_LONG_SHOT', possTeam, 'ATK', partner.slot);
      pushEvent(match, events, `↔️ (${min}) **${posSlot.displayName}** plays **${label}** to **${partner.displayName}** — 2v1 direct shot!${guessNote}`);
      return { ok: true, events, gifEvent, actorUserId: partner.userId, phaseChanged: true };
    }
    const targetKind: DuelKind =
      duel.kind === 'ATK_VS_DEF' ? 'ATK_VS_DEF'
        : duel.kind === 'DEF_VS_ATK' ? 'DEF_VS_ATK'
          : (match.formations?.[defTeam] === '2-1-2' && match.formations?.[possTeam] === '2-2-1' ? 'MID_VS_DEF' : 'MID_VS_MID');
    const targetFacRole = DUEL_ROLES[targetKind].fac;
    const facPartner = getAllySlot5v5(match, facSlot) ?? facSlot;
    const facSlotNum = facPartner.position === targetFacRole ? facPartner.slot : undefined;
    transitionToDuel(match, targetKind, possTeam, null, partner.slot, facSlotNum);
    pushEvent(match, events, `↔️ (${min}) **${posSlot.displayName}** plays **${label}** to **${partner.displayName}**!${guessNote}`);
    return { ...finalizeTurnProgress(match, events, now, null, null, gifEvent), actorUserId: posSlot.userId };
  }

  match.lastSidePassTeam = null;

  if (posChoice === 'WHIP_CROSS' && duel.kind !== 'DEF_THROUGH_VS_DEF') {
    const receiver = getAllySlot5v5(match, posSlot) ?? posSlot;
    match.stats[posSlot.userId]!.passesCompleted += 1;
    match.lastPasserUserId = posSlot.userId;
    match.lastPasserTeam = possTeam;
    enterShooting(match, 'CORNER_HEADER', possTeam, receiver.position, receiver.slot);
    pushEvent(match, events, `🎯 (${min}) **${posSlot.displayName}** whips a cross to **${receiver.displayName}**!${guessNote}`);
    return { ok: true, events, gifEvent: 'whip_cross', actorUserId: posSlot.userId, phaseChanged: true };
  }

  if (posChoice === 'CLEAR') {
    const findsStriker = randomFn() < 0.25;
    if (findsStriker) {
      const targetAtk = getSlot(match, possTeam, 'ATK');
      match.stats[posSlot.userId]!.passesCompleted += 1;
      match.lastPasserUserId = posSlot.userId;
      match.lastPasserTeam = possTeam;
      transitionToDuel(match, 'ATK_VS_DEF', possTeam, null, targetAtk.slot);
      pushEvent(match, events, `🚀 (${min}) **${posSlot.displayName}** clears — reaches **${targetAtk.displayName}**!${guessNote}`);
      return { ...finalizeTurnProgress(match, events, now, null, null, 'long_pass_to_atk'), actorUserId: posSlot.userId };
    }
    const defMid = getSlot(match, defTeam, 'MID');
    match.stats[defMid.userId]!.interceptions += 1;
    match.stats[defMid.userId]!.possessionWon += 1;
    match.stats[posSlot.userId]!.possessionLost += 1;
    match.lastPasserUserId = null;
    match.lastPasserTeam = null;
    transitionToDuel(match, 'MID_VS_MID', defTeam, null, defMid.slot);
    pushEvent(match, events, `🛡️ (${min}) **${posSlot.displayName}** clears under pressure — intercepted by **${defMid.displayName}**!`);
    return { ...finalizeTurnProgress(match, events, now, null, null, 'interception'), actorUserId: defMid.userId };
  }

  return null;
}

export function get212DualDefSavers(match: MatchState, defTeam: TeamId): PlayerSlot[] {
  const f = match.formations?.[defTeam];
  if (!is5v5Match(match) || f !== '2-1-2') return [getSlot(match, defTeam, 'DEF')];
  const lb = findRoleSlot5v5(match, defTeam, 'LB');
  const rb = findRoleSlot5v5(match, defTeam, 'RB');
  return [lb, rb].filter((s): s is PlayerSlot => Boolean(s));
}

export function check5v5ReadyToStart(match: MatchState): boolean {
  return getPlayerCount(match) >= getRequiredPlayerCount(match);
}
