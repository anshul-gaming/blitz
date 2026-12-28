import { formatShortClockMinute } from './clock.js';
import { oppositeTeam } from './constants.js';
import { finalizeTurnProgress, pushEvent, transitionToDuel } from './matchUtils.js';
import type {
  DuelKind,
  DuelState,
  EngineResult,
  GifEventKey,
  MatchState,
  PlayerSlot,
  Position,
  ShotContextKind,
  TeamId,
} from '../types/match.js';

export const DUEL_CONFIG: Record<DuelKind, { zone: 'DEFENSIVE' | 'MIDFIELD' | 'ATTACKING'; allowTackle: boolean }> = {
  MID_VS_MID: { zone: 'MIDFIELD', allowTackle: true },
  MID_VS_DEF: { zone: 'ATTACKING', allowTackle: true },
  ATK_VS_DEF: { zone: 'ATTACKING', allowTackle: true },
  DEF_VS_ATK: { zone: 'DEFENSIVE', allowTackle: true },
  DEF_MIDFIELD_VS_MID: { zone: 'MIDFIELD', allowTackle: true },
  DEF_ATTACKING_VS_DEF: { zone: 'ATTACKING', allowTackle: true },
  DEF_THROUGH_VS_DEF: { zone: 'ATTACKING', allowTackle: true },
  DEF_VS_DEF: { zone: 'DEFENSIVE', allowTackle: true },
  MID_DEFENSE_RECOVERY: { zone: 'DEFENSIVE', allowTackle: true },
  CORNER_INTERCEPT_ATK_VS_DEF: { zone: 'ATTACKING', allowTackle: false },
};

export const SHOT_TRIGGER_MAP: Partial<
  Record<DuelKind, Partial<Record<string, { ctx: ShotContextKind; role: Position; isDribble?: boolean }>>>
> = {
  MID_VS_DEF: {
    DRIBBLE: { ctx: 'MID_DRIBBLE', role: 'MID', isDribble: true },
    LONG_SHOT: { ctx: 'MID_LONG_SHOT', role: 'MID' },
  },
  ATK_VS_DEF: {
    DRIBBLE: { ctx: 'ATK_DRIBBLE', role: 'ATK', isDribble: true },
    LONG_SHOT: { ctx: 'ATK_LONG_SHOT', role: 'ATK' },
    TIMED_SHOT: { ctx: 'ATK_TIMED_SHOT', role: 'ATK' },
  },
  CORNER_INTERCEPT_ATK_VS_DEF: {
    DRIBBLE: { ctx: 'ATK_DRIBBLE', role: 'ATK', isDribble: true },
    LONG_SHOT: { ctx: 'ATK_LONG_SHOT', role: 'ATK' },
  },
  DEF_ATTACKING_VS_DEF: {
    DRIBBLE: { ctx: 'DEF_DRIBBLE', role: 'DEF', isDribble: true },
    LONG_SHOT: { ctx: 'DEF_LONG_SHOT', role: 'DEF' },
  },
  DEF_THROUGH_VS_DEF: {
    WHIP_CROSS: { ctx: 'CROSS_HEADER', role: 'ATK' },
    FIRST_TIME_SHOT: { ctx: 'DEF_FIRST_TIME_SHOT', role: 'DEF' },
  },
};

export interface SuccessTransition {
  nextKind: DuelKind;
  nextTeam?: TeamId;
  keepUpgrade?: DuelState['keepUpgrade'];
  passCredit?: boolean;
  clearPasser?: boolean;
  isDribble?: boolean;
  gifEvent: GifEventKey;
  note: string;
}

export function getSuccessTransition(
  kind: DuelKind,
  choice: string,
  possTeam: TeamId,
  defTeam: TeamId,
): SuccessTransition {
  const table: Record<string, SuccessTransition> = {
    'MID_VS_MID:DRIBBLE': { nextKind: 'MID_VS_DEF', isDribble: true, gifEvent: 'dribble', note: 'dribbles forward' },
    'MID_VS_MID:PASS_TO_ATK': { nextKind: 'ATK_VS_DEF', passCredit: true, gifEvent: 'pass_to_atk', note: 'passes to ATK' },
    'MID_VS_MID:KEEP': { nextKind: 'MID_VS_MID', keepUpgrade: 'THROUGH_PASS_TO_DEF', gifEvent: 'keep', note: 'holds (Through Pass unlocked)' },
    'MID_VS_MID:THROUGH_PASS_TO_DEF': { nextKind: 'DEF_THROUGH_VS_DEF', passCredit: true, gifEvent: 'through_pass_to_def', note: 'Through Pass to DEF!' },
    'MID_VS_MID:PASS_TO_DEF': { nextKind: 'DEF_VS_ATK', passCredit: true, gifEvent: 'pass_to_def', note: 'passes to DEF' },
    'MID_VS_DEF:KEEP': { nextKind: 'ATK_VS_DEF', passCredit: true, gifEvent: 'keep', note: 'lays off to ATK' },
    'MID_VS_DEF:PASS_BACK': { nextKind: 'MID_VS_MID', gifEvent: 'pass_back', note: 'passes back' },
    'ATK_VS_DEF:KEEP': { nextKind: 'ATK_VS_DEF', keepUpgrade: 'TIMED_SHOT', gifEvent: 'keep', note: 'holds (Timed Shot unlocked)' },
    'ATK_VS_DEF:PASS_BACK': { nextKind: 'MID_VS_MID', passCredit: true, gifEvent: 'pass_back', note: 'passes back to MID' },
    'DEF_VS_ATK:DRIBBLE': { nextKind: 'DEF_MIDFIELD_VS_MID', isDribble: true, gifEvent: 'dribble', note: 'dribbles to midfield' },
    'DEF_VS_ATK:STEAM_THROUGH': { nextKind: 'DEF_MIDFIELD_VS_MID', isDribble: true, gifEvent: 'steam_through', note: 'Steams Through!' },
    'DEF_VS_ATK:PASS_TO_MID': { nextKind: 'MID_VS_MID', passCredit: true, gifEvent: 'pass_to_mid', note: 'passes to MID' },
    'DEF_VS_ATK:LONG_PASS_TO_ATK': { nextKind: 'ATK_VS_DEF', passCredit: true, gifEvent: 'long_pass_to_atk', note: 'long pass to ATK' },
    'DEF_VS_ATK:KEEP': { nextKind: 'DEF_VS_ATK', keepUpgrade: 'STEAM_THROUGH', gifEvent: 'keep', note: 'holds (Steam Through unlocked)' },
    'DEF_MIDFIELD_VS_MID:DRIBBLE': { nextKind: 'DEF_ATTACKING_VS_DEF', isDribble: true, gifEvent: 'dribble', note: 'enters attacking zone!' },
    'DEF_MIDFIELD_VS_MID:PASS_TO_ATK': { nextKind: 'ATK_VS_DEF', passCredit: true, gifEvent: 'pass_to_atk', note: 'passes to ATK' },
    'DEF_MIDFIELD_VS_MID:KEEP': { nextKind: 'MID_VS_MID', nextTeam: defTeam, clearPasser: true, gifEvent: 'possession_forfeited_def', note: 'dispossessed by MID' },
    'DEF_MIDFIELD_VS_MID:PASS_BACK': { nextKind: 'DEF_VS_ATK', gifEvent: 'pass_back', note: 'drops back' },
    'DEF_ATTACKING_VS_DEF:KEEP': { nextKind: 'DEF_ATTACKING_VS_DEF', gifEvent: 'keep', note: 'keeps possession' },
    'DEF_ATTACKING_VS_DEF:PASS_BACK': { nextKind: 'MID_VS_MID', passCredit: true, gifEvent: 'pass_back', note: 'passes back to MID' },
    'DEF_THROUGH_VS_DEF:HOLD_BALL': { nextKind: 'ATK_VS_DEF', passCredit: true, gifEvent: 'keep_hold', note: 'holds the ball and plays it to ATK' },
    'DEF_VS_DEF:DRIBBLE': { nextKind: 'DEF_MIDFIELD_VS_MID', isDribble: true, gifEvent: 'dribble', note: 'breaks into midfield' },
    'DEF_VS_DEF:PASS_TO_MID': { nextKind: 'MID_VS_MID', passCredit: true, gifEvent: 'pass_to_mid', note: 'passes to MID' },
    'DEF_VS_DEF:LONG_PASS_TO_ATK': { nextKind: 'ATK_VS_DEF', passCredit: true, gifEvent: 'long_pass_to_atk', note: 'long pass to ATK' },
    'DEF_VS_DEF:PASS_BACK': { nextKind: 'DEF_VS_ATK', gifEvent: 'pass_back', note: 'resets to defense' },
    'MID_DEFENSE_RECOVERY:DRIBBLE': { nextKind: 'MID_VS_MID', isDribble: true, gifEvent: 'dribble', note: 'carries to midfield' },
    'MID_DEFENSE_RECOVERY:PASS_TO_DEF': { nextKind: 'DEF_VS_ATK', passCredit: true, gifEvent: 'pass_to_def', note: 'passes to DEF' },
    'MID_DEFENSE_RECOVERY:LONG_PASS_TO_ATK': { nextKind: 'ATK_VS_DEF', passCredit: true, gifEvent: 'long_pass_to_atk', note: 'long pass to ATK' },
    'MID_DEFENSE_RECOVERY:KEEP': { nextKind: 'DEF_VS_ATK', passCredit: true, gifEvent: 'keep', note: 'hands off to DEF' },
  };
  return table[`${kind}:${choice}`] ?? { nextKind: 'MID_VS_MID', nextTeam: possTeam, gifEvent: 'pass', note: 'advances play' };
}

export function formatFacingGuessNote(
  facChoices: readonly string[],
  facName: string,
  posChoice: string,
  meta: Record<string, { label: string }>,
): string {
  if (facChoices.length === 0 || facChoices.includes(posChoice) || facChoices.includes('TACKLE')) return '';
  const labels = facChoices.map((id) => meta[id]?.label ?? id);
  return `\n🛡️ ${facName} guessed **${labels.join(' & ')}**`;
}

export function validateFacingChoices(
  raw: string | string[],
  allowedIds: readonly string[],
  maxGuesses: number,
): { ok: true; choices: string[] } | { ok: false; error: string } {
  const choices = (Array.isArray(raw) ? [...new Set(raw)] : [raw]).filter(Boolean);
  if (choices.length === 0 || !choices.every((id) => allowedIds.includes(id))) {
    return { ok: false, error: 'Invalid option.' };
  }
  if (choices.includes('TACKLE')) {
    return choices.length > 1
      ? { ok: false, error: 'Tackle cannot be combined with interception guesses.' }
      : { ok: true, choices };
  }
  if (choices.length > maxGuesses) {
    return { ok: false, error: `Pick up to ${maxGuesses} guess(es).` };
  }
  return { ok: true, choices };
}

export function getPossessionOptionIds(duel: DuelState): string[] {
  switch (duel.kind) {
    case 'MID_VS_MID':
      return ['DRIBBLE', 'PASS_TO_ATK', duel.keepUpgrade === 'THROUGH_PASS_TO_DEF' ? 'THROUGH_PASS_TO_DEF' : 'KEEP', 'PASS_TO_DEF'];
    case 'MID_VS_DEF':
      return ['DRIBBLE', 'LONG_SHOT', 'KEEP', 'PASS_BACK'];
    case 'ATK_VS_DEF':
      return ['DRIBBLE', 'LONG_SHOT', duel.keepUpgrade === 'TIMED_SHOT' ? 'TIMED_SHOT' : 'KEEP', 'PASS_BACK'];
    case 'DEF_VS_ATK':
      return ['DRIBBLE', 'PASS_TO_MID', 'LONG_PASS_TO_ATK', duel.keepUpgrade === 'STEAM_THROUGH' ? 'STEAM_THROUGH' : 'KEEP'];
    case 'DEF_MIDFIELD_VS_MID':
      return ['DRIBBLE', 'PASS_TO_ATK', 'KEEP', 'PASS_BACK'];
    case 'DEF_ATTACKING_VS_DEF':
      return ['DRIBBLE', 'LONG_SHOT', 'KEEP', 'PASS_BACK'];
    case 'DEF_THROUGH_VS_DEF':
      return ['HOLD_BALL', 'WHIP_CROSS', 'FIRST_TIME_SHOT'];
    case 'DEF_VS_DEF':
      return ['DRIBBLE', 'PASS_TO_MID', 'LONG_PASS_TO_ATK', 'PASS_BACK'];
    case 'MID_DEFENSE_RECOVERY':
      return ['DRIBBLE', 'PASS_TO_DEF', 'LONG_PASS_TO_ATK', 'KEEP'];
    case 'CORNER_INTERCEPT_ATK_VS_DEF':
      return ['DRIBBLE', 'LONG_SHOT'];
  }
}

export function resolveTakeoverDuelKind(
  kind: DuelKind,
  zone: 'DEFENSIVE' | 'MIDFIELD' | 'ATTACKING',
  effectiveFacingRole: Position,
  isEmergencyCover: boolean,
): DuelKind {
  if (isEmergencyCover || (effectiveFacingRole === 'MID' && zone === 'DEFENSIVE')) return 'MID_DEFENSE_RECOVERY';
  if (kind === 'DEF_VS_DEF') return 'DEF_ATTACKING_VS_DEF';
  if (effectiveFacingRole === 'DEF') return 'DEF_VS_ATK';
  if (effectiveFacingRole === 'MID') return 'MID_VS_MID';
  return 'ATK_VS_DEF';
}

export function resolvePossessionForfeitTimeout(
  match: MatchState,
  zone: 'DEFENSIVE' | 'MIDFIELD' | 'ATTACKING',
  posSlot: PlayerSlot,
  facSlot: PlayerSlot,
  effectiveFacingRole: Position,
  isEmergencyCover: boolean,
  now: number,
): EngineResult {
  const duel = match.duel!;
  const possTeam = duel.possessingTeam;
  const defTeam = oppositeTeam(possTeam);
  const min = formatShortClockMinute(match);
  const events: string[] = [];

  match.possessionTurns ??= { 1: 0, 2: 0 };
  match.possessionTurns[possTeam] += 1;
  match.stats[facSlot.userId]!.possessionWon += 1;
  match.stats[posSlot.userId]!.possessionLost += 1;
  match.lastPasserUserId = null;
  match.lastPasserTeam = null;

  const nextKind = resolveTakeoverDuelKind(duel.kind, zone, effectiveFacingRole, isEmergencyCover);
  transitionToDuel(match, nextKind, defTeam, null, facSlot.slot);
  pushEvent(
    match,
    events,
    `⏰ (${min}) **Possession Forfeited (AFK)!** **${posSlot.displayName}** timed out — **${facSlot.displayName}** wins possession!`,
  );
  const forfeitGif =
    posSlot.position === 'DEF' || zone === 'DEFENSIVE'
      ? 'possession_forfeited_def'
      : 'possession_forfeited_atk';
  return { ...finalizeTurnProgress(match, events, now, null, null, forfeitGif), actorUserId: facSlot.userId };
}
