import type { GifEventKey, Position, ShotContextKind, SlotNumber, TeamId } from '../types/match.js';

export const TOTAL_TURNS = 28;
export const HALFTIME_TURN = 14;
export const EXTRA_TIME_HALF_TURN = 32;
export const TOTAL_EXTRA_TIME_TURNS = 36;
export const CASUAL_TURN_TIMEOUT_SECONDS = 30;
export const SHOOTOUT_WINDOW_SECONDS = 30;
export const ARCADE_TURN_TIMEOUT_SECONDS = 20;
export const MIN_MINIGAME_BET_BFC = 10_000;
export const MAX_MINIGAME_BET_BFC = 50_000;
export const MINIGAME_WIN_PAYOUT_RATE = 0.8;
export const MINIGAME_DRAW_PAYOUT_RATE = 0.4;

export const SLOT_MAPPING: Record<1 | 2 | 3 | 4 | 5 | 6, { team: TeamId; position: Position }> = {
  1: { team: 1, position: 'ATK' },
  2: { team: 1, position: 'MID' },
  3: { team: 1, position: 'DEF' },
  4: { team: 2, position: 'ATK' },
  5: { team: 2, position: 'MID' },
  6: { team: 2, position: 'DEF' },
};

export const POSITION_SLOT_OFFSET: Record<Position, number> = {
  ATK: 0,
  MID: 1,
  DEF: 2,
};

export function getSlotNumber(team: TeamId, position: Position): SlotNumber {
  const base = team === 1 ? 1 : 4;
  return (base + POSITION_SLOT_OFFSET[position]) as SlotNumber;
}

export function oppositeTeam(team: TeamId): TeamId {
  return team === 1 ? 2 : 1;
}

export const BASE_FIVE_SHOTS = [
  'Top Right',
  'Bottom Right',
  'Top Left',
  'Bottom Left',
  'Centre',
] as const;

export const FIRST_TIME_SHOTS = [
  'Top Right',
  'Bottom Right',
  'Top Left',
  'Bottom Left',
] as const;

export const SIX_SHOTS = [...BASE_FIVE_SHOTS, 'Chip'] as const;

export const SEVEN_SHOTS_ATK_LONG = [
  ...BASE_FIVE_SHOTS,
  'Chip',
  'Finesse',
] as const;

export const TEN_SHOTS_ATK_DRIBBLE = [
  ...BASE_FIVE_SHOTS,
  'Chip',
  'Nutmeg GK',
  'Finesse',
  'Outside Foot',
  'Flair',
] as const;

export const FREE_KICK_SHOTS = [
  'Curve',
  'Knuckle',
  'Low Driven',
  'Power',
] as const;

export const HEADER_SHOTS = [
  'Power Header',
  'Diving Header',
  'Glancing Header',
  'Looping Header',
  'Near Post Flick',
  'Backwards Header',
  'Downward Header',
] as const;

export const FIVE_HEADER_SHOTS = [
  'Power Header',
  'Diving Header',
  'Glancing Header',
  'Looping Header',
  'Near Post Flick',
] as const;

export const SIX_HEADER_SHOTS = [
  'Power Header',
  'Diving Header',
  'Glancing Header',
  'Looping Header',
  'Near Post Flick',
  'Backwards Header',
] as const;

export const PENALTY_SHOTS = [
  'Placement',
  'Power',
  'Panenka',
  'Stutter Step',
  'Rabona',
  'Slow Roll',
  'Straight Run Up',
  'Curved Run Up',
] as const;

export const SHOT_CATALOG: Record<ShotContextKind, readonly string[]> = {
  MID_DRIBBLE: SIX_SHOTS,
  MID_LONG_SHOT: BASE_FIVE_SHOTS,
  ATK_DRIBBLE: TEN_SHOTS_ATK_DRIBBLE,
  ATK_LONG_SHOT: SEVEN_SHOTS_ATK_LONG,
  ATK_TIMED_SHOT: BASE_FIVE_SHOTS,
  DEF_DRIBBLE: SIX_SHOTS,
  DEF_LONG_SHOT: FIRST_TIME_SHOTS,
  DEF_FIRST_TIME_SHOT: FIRST_TIME_SHOTS,
  FREE_KICK: FREE_KICK_SHOTS,
  INDIRECT_FK_HEADER: SIX_HEADER_SHOTS,
  CORNER_HEADER: HEADER_SHOTS,
  CROSS_HEADER: FIVE_HEADER_SHOTS,
  PENALTY: PENALTY_SHOTS,
};

export interface CornerPassOption {
  label: string;
  receiver: Position;
}

export const CORNER_PASS_BY_ROLE: Record<Position, readonly CornerPassOption[]> = {
  ATK: [
    { label: 'Ground Pass to MID', receiver: 'MID' },
    { label: 'Lob Pass to MID', receiver: 'MID' },
    { label: 'Ground Pass to DEF', receiver: 'DEF' },
    { label: 'Lob Pass to DEF', receiver: 'DEF' },
  ],
  MID: [
    { label: 'Ground Pass to ATK', receiver: 'ATK' },
    { label: 'Lob Pass to ATK', receiver: 'ATK' },
    { label: 'Ground Pass to DEF', receiver: 'DEF' },
    { label: 'Lob Pass to DEF', receiver: 'DEF' },
  ],
  DEF: [
    { label: 'Ground Pass to ATK', receiver: 'ATK' },
    { label: 'Lob Pass to ATK', receiver: 'ATK' },
    { label: 'Ground Pass to MID', receiver: 'MID' },
    { label: 'Lob Pass to MID', receiver: 'MID' },
  ],
};

export const GIF_EVENT_CHOICES: ReadonlyArray<{ name: string; value: GifEventKey }> = [
  { name: 'Kick-Off (Match / 2nd Half)', value: 'kickoff' },
  { name: 'Kick-Off: Pass to MID', value: 'kickoff_mid' },
  { name: 'Kick-Off: Pass to DEF', value: 'kickoff_def' },
  { name: 'Dribble', value: 'dribble' },
  { name: 'Keep Possession', value: 'keep' },
  { name: 'Hold Ball (5v5)', value: 'keep_hold' },
  { name: 'Steam Through (DEF Upgrade)', value: 'steam_through' },
  { name: 'Pass to ATK', value: 'pass_to_atk' },
  { name: 'Pass to MID', value: 'pass_to_mid' },
  { name: 'Pass to DEF', value: 'pass_to_def' },
  { name: 'Long Pass to ATK', value: 'long_pass_to_atk' },
  { name: 'Through Pass', value: 'through_pass' },
  { name: 'Through Pass to DEF', value: 'through_pass_to_def' },
  { name: 'Pass Back', value: 'pass_back' },
  { name: 'Pass Right (5v5)', value: 'pass_right' },
  { name: 'Pass Left (5v5)', value: 'pass_left' },
  { name: 'Whip a Cross (5v5)', value: 'whip_cross' },
  { name: 'Shot Clear (5v5)', value: 'shot_clear' },
  { name: 'Generic Pass (Fallback)', value: 'pass' },
  { name: 'Clean Tackle', value: 'tackle_win' },
  { name: 'Foul & Warning Card', value: 'foul_card' },
  { name: 'Interception (Duel)', value: 'interception' },
  { name: 'Corner Interception', value: 'corner_interception' },
  { name: 'Possession Forfeited (DEF)', value: 'possession_forfeited_def' },
  { name: 'Possession Forfeited (ATK)', value: 'possession_forfeited_atk' },
  { name: 'Longshot / Timed Saved (1st/2nd Try)', value: 'longshot_save' },
  { name: 'Shot Taken / Kicking (All Shots)', value: 'kicking' },
  { name: 'Free Kick Taken', value: 'free_kick_taken' },
  { name: 'Free Kick Cross (Indirect)', value: 'free_kick_cross' },
  { name: 'Free Kick Cross Cleared (Indirect)', value: 'free_kick_cross_cleared' },
  { name: 'Free Kick Save', value: 'free_kick_save' },
  { name: 'Free Kick Goal', value: 'free_kick' },
  { name: 'Free Kick Header Goal', value: 'free_kick_header_goal' },
  { name: 'Penalty (Goal)', value: 'penalty' },
  { name: 'Penalty (Save)', value: 'penalty_save' },
  { name: 'Shootout Step-Up', value: 'shootout_kick' },
  { name: 'Shootout Goal (Generic)', value: 'shootout_goal' },
  { name: 'Shootout Save (Generic)', value: 'shootout_save' },
  { name: 'Shootout Left Goal', value: 'shootout_left_goal' },
  { name: 'Shootout Left Miss/Save', value: 'shootout_left_miss' },
  { name: 'Shootout Centre Goal', value: 'shootout_centre_goal' },
  { name: 'Shootout Centre Miss/Save', value: 'shootout_centre_miss' },
  { name: 'Shootout Right Goal', value: 'shootout_right_goal' },
  { name: 'Shootout Right Miss/Save', value: 'shootout_right_miss' },
  { name: 'Corner Kick', value: 'corner' },
  { name: 'Corner Crossed', value: 'corner_crossed' },
  { name: 'Corner Cleared', value: 'corner_cleared' },
  { name: 'Corner Header Goal', value: 'corner_header' },
  { name: 'Dribble Shot Saved (1st/2nd Try)', value: 'save' },
  { name: 'Longshot / Timed to Corner Save (3rd Try)', value: 'corner_save' },
  { name: 'Dribble Shot to Corner Save (3rd Try)', value: 'dribble_shot_corner' },
  { name: 'Dribble Goal Scored', value: 'goal' },
  { name: 'Long Shot Goal Scored', value: 'long_shot_goal' },
  { name: 'Timed Shot Goal Scored', value: 'timed_shot_goal' },
  { name: 'Half-Time', value: 'halftime' },
  { name: 'Full-Time', value: 'fulltime' },
  { name: 'Coin Toss', value: 'toss' },
  { name: 'Substitution', value: 'sub' },
  { name: 'Match Yeeted / Cancelled', value: 'yeet' },
  { name: 'Shot Missed / Timed Out (AFK)', value: 'shot_missed' },
  { name: 'Corner / FK Overhit (AFK)', value: 'corner_wasted' },
  { name: 'Shootout Miss (Kicker AFK)', value: 'shootout_afk_miss' },
  { name: 'Shootout Goal (Keeper AFK)', value: 'shootout_afk_goal' },
];

export interface GifCategoryGroup {
  id: string;
  label: string;
  keys: readonly GifEventKey[];
}

export const GIF_EVENT_GROUPS: readonly GifCategoryGroup[] = [
  { id: 'kickoff', label: '⚽ Kick-Off & Dribbles', keys: ['kickoff', 'kickoff_mid', 'kickoff_def', 'dribble', 'keep', 'keep_hold', 'steam_through'] },
  { id: 'passes', label: '🎯 Passes', keys: ['pass', 'through_pass', 'through_pass_to_def', 'pass_to_atk', 'pass_to_mid', 'pass_to_def', 'long_pass_to_atk', 'pass_back'] },
  { id: 'wing_fouls', label: '⚡ 5v5 Wing Actions & Fouls', keys: ['pass_right', 'pass_left', 'whip_cross', 'shot_clear', 'tackle_win', 'foul_card', 'interception', 'corner_interception', 'possession_forfeited_def', 'possession_forfeited_atk'] },
  {
    id: 'set_pieces',
    label: '🥅 Set Pieces',
    keys: [
      'free_kick_taken',
      'free_kick_cross',
      'free_kick_cross_cleared',
      'free_kick_save',
      'free_kick',
      'free_kick_header_goal',
      'penalty',
      'penalty_save',
      'corner',
      'corner_crossed',
      'corner_cleared',
      'corner_header',
    ],
  },
  { id: 'shootout', label: '🎯 Shootout', keys: ['shootout_kick', 'shootout_goal', 'shootout_save', 'shootout_left_goal', 'shootout_left_miss', 'shootout_centre_goal', 'shootout_centre_miss', 'shootout_right_goal', 'shootout_right_miss'] },
  { id: 'shots_saves', label: '🧤 Shots & Saves', keys: ['kicking', 'save', 'longshot_save', 'corner_save', 'dribble_shot_corner'] },
  { id: 'goals_flow', label: '🏆 Goals & Match Flow', keys: ['goal', 'long_shot_goal', 'timed_shot_goal', 'halftime', 'fulltime', 'toss', 'sub', 'yeet'] },
  {
    id: 'afk_misses',
    label: '⏰ Misses & AFK Timeouts',
    keys: ['shot_missed', 'corner_wasted', 'shootout_afk_miss', 'shootout_afk_goal'],
  },
];

export const OFFICIAL_TEST_GUILD_ID = '1586305180650053645';
export type LockModeKey = 'pen' | 'arcade' | '1v1' | '5v5';
export type LockFeatureKey = 'vote' | 'fantasy' | 'give_limit';
export type LockTargetKey = LockModeKey | LockFeatureKey;
export type LockState = 'unlock' | 'test' | 'lock';
