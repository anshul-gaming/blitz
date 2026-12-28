import { ATK_EMOJI, DEF_EMOJI, MID_EMOJI } from './shopCatalog.js';
import type { Formation5v5, Role5v5 } from '../types/fiveVfive.js';
import type { Position, SlotNumber, TeamId } from '../types/match.js';

export const FIVE_V_FIVE_TOTAL_TURNS = 44;
export const FIVE_V_FIVE_HALFTIME_TURN = 22;
export const FIVE_V_FIVE_ET_HALF_TURN = 48;
export const FIVE_V_FIVE_TOTAL_ET_TURNS = 52;

export const FORMATION_ROLES: Record<Formation5v5, readonly Role5v5[]> = {
  '2-1-2': ['LW', 'RW', 'CM', 'LB', 'RB'],
  '2-2-1': ['LW', 'RW', 'LM', 'RM', 'CB'],
};

export const ROLE5V5_TO_BASE_POS: Record<Role5v5, Position> = {
  LW: 'ATK',
  RW: 'ATK',
  CM: 'MID',
  LM: 'MID',
  RM: 'MID',
  CB: 'DEF',
  LB: 'DEF',
  RB: 'DEF',
};

export const ROLE5V5_DISPLAY: Record<Role5v5, string> = {
  LW: `${ATK_EMOJI} Left Wing (LW)`,
  RW: `${ATK_EMOJI} Right Wing (RW)`,
  CM: `${MID_EMOJI} Centre Mid (CM)`,
  LM: `${MID_EMOJI} Left Mid (LM)`,
  RM: `${MID_EMOJI} Right Mid (RM)`,
  CB: `${DEF_EMOJI} Centre Back (CB)`,
  LB: `${DEF_EMOJI} Left Back (LB)`,
  RB: `${DEF_EMOJI} Right Back (RB)`,
};

export const FIVE_V_FIVE_OPTION_META: Record<string, { label: string; description: string }> = {
  DRIBBLE: { label: 'Dribble', description: 'Beat your direct marker' },
  PASS_RIGHT: { label: 'Pass Right', description: 'Lateral switch to right flank' },
  PASS_LEFT: { label: 'Pass Left', description: 'Lateral switch to left flank' },
  WHIP_CROSS: { label: 'Whip a Cross', description: 'Driven cross for far-post header' },
  PASS_TO_ATK: { label: 'Pass to Forward', description: 'Vertical ball into attackers' },
  PASS_TO_MID: { label: 'Pass to Midfield', description: 'Feed the engine room' },
  PASS_TO_DEF: { label: 'Pass to Defender', description: 'Play ball back to defense' },
  LONG_PASS_TO_ATK: { label: 'Long Pass to ATK', description: 'Direct ball over the top' },
  PASS_BACK: { label: 'Pass Back', description: 'Recycle possession safely' },
  KEEP: { label: 'Keep', description: 'Shield ball / set up upgrade' },
  TIMED_SHOT: { label: 'Timed Shot', description: 'Composed timed shot (5 options)' },
  THROUGH_PASS_TO_DEF: { label: 'Through Pass to DEF', description: 'Through ball to overlapping DEF' },
  HOLD_BALL: { label: 'Hold the Ball', description: 'Hold up play and move the ball to ATK' },
  FIRST_TIME_SHOT: { label: 'First Time Shot', description: 'Direct 4-option shot on goal' },
  STEAM_THROUGH: { label: 'Steam Through', description: 'DEF bursts past midfield' },
  CLEAR: { label: 'Clear', description: 'Safety clearance (25% finds striker)' },
  LONG_SHOT: { label: 'Long Shot', description: 'Strike from range' },
  TACKLE: { label: 'Tackle', description: 'Hard challenge (risks foul)' },
};

export const SEVEN_HEADER_OPTIONS_BETWEEN_DEFS = [
  'Power Header',
  'Diving Header',
  'Glancing Header',
  'Looping Header',
  'Near Post Flick',
  'Downward Header',
  'Shoot Between the Defenders',
] as const;

export const FIVE_V_FIVE_DUAL_GK_SHOT_EXTRA = 'Shoot Between the Defenders';

export function get5v5SlotMapping(
  formationT1: Formation5v5,
  formationT2: Formation5v5,
  slot: SlotNumber,
): { team: TeamId; role5v5: Role5v5; position: Position } {
  const team: TeamId = slot <= 5 ? 1 : 2;
  const idx = slot <= 5 ? slot - 1 : slot - 6;
  const form = team === 1 ? formationT1 : formationT2;
  const roles = FORMATION_ROLES[form];
  const role5v5 = roles[idx] ?? roles[0]!;
  return { team, role5v5, position: ROLE5V5_TO_BASE_POS[role5v5] };
}

export function get5v5CornerPriorityRoles(formation: Formation5v5): Role5v5[] {
  if (formation === '2-1-2') {
    return ['LB', 'RB', 'CM', 'LW', 'RW'];
  }
  return ['CB', 'LM', 'RM', 'LW', 'RW'];
}

export function getPairedWingRole(role?: Role5v5): Role5v5 | null {
  switch (role) {
    case 'LW':
      return 'RW';
    case 'RW':
      return 'LW';
    case 'LM':
      return 'RM';
    case 'RM':
      return 'LM';
    case 'LB':
      return 'RB';
    case 'RB':
      return 'LB';
    default:
      return null;
  }
}

export function getVerticalPartnerRole(role: Role5v5 | undefined, targetPos: Position): Role5v5 | null {
  if (targetPos === 'ATK') {
    if (role === 'RM' || role === 'RB') return 'RW';
    return 'LW';
  }
  if (targetPos === 'MID') {
    if (role === 'RW' || role === 'RB') return 'RM';
    return 'LM';
  }
  if (role === 'RW' || role === 'RM') return 'RB';
  return 'LB';
}
