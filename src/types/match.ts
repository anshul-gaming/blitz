import type { Formation5v5, MatchVenueInfo, MatchWeatherCycle, PendingSubstitution, Role5v5, TeamSize } from './fiveVfive.js';
import type { Solo1v1Meta } from './minigame.js';
import type { TwoLegState } from './twoLeg.js';
export type { BotImageKey, GifEventKey, PendingSubstitution, Solo1v1Meta, TwoLegState };
import type { BotImageKey, GifEventKey } from './gifKeys.js';
export type TeamId = 1 | 2; export type Position = 'ATK' | 'MID' | 'DEF';
export type SlotNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;
export type GameMode = 'Classic' | 'Knockout' | 'Tournament'; export type MatchType = 'Casual' | 'Tournament';
export type DesignTheme = 'modern' | 'legacy'; export type ViewMode = 'pc' | 'mobile';
export type ShootoutDirection = 'LEFT' | 'CENTRE' | 'RIGHT';
export type ShootoutStage = 'CAPTAIN_PICK' | 'STRIKER_PICK' | 'DEF_PICK';

export interface ShootoutKickRecord {
  round: number;
  team: TeamId;
  shooterId: string;
  shooterName: string;
  saverId: string;
  scored: boolean;
  shotDir: ShootoutDirection;
  diveDir: ShootoutDirection;
  afkOutcome?: 'STRIKER_AFK' | 'DEF_AFK';
}

export interface ShootoutState {
  round: number;
  kicksInRound: 0 | 1;
  firstTeam: TeamId;
  kickingTeam: TeamId;
  stage: ShootoutStage;
  shooterRole: Position | null;
  shooterSlot?: SlotNumber | null;
  shooterUserId: string | null;
  chosenDirection: ShootoutDirection | null;
  usedRolesThisCycle: Record<TeamId, Position[]>;
  usedSlotsThisCycle?: Record<TeamId, SlotNumber[]>;
  scores: Record<TeamId, number>;
  kicksTaken: Record<TeamId, number>;
  history: ShootoutKickRecord[];
  winnerTeam: TeamId | null;
}

export interface MatchTimelineEvent {
  minute: number;
  minuteLabel?: string;
  kind: 'GOAL' | 'PENALTY_GOAL' | 'CARD' | 'SUB';
  team: TeamId;
  userId: string;
  displayName: string;
  secondaryName?: string;
  shotName?: string;
}

export type MatchStatus =
  | 'LOBBY'
  | 'READY'
  | 'IN_PROGRESS'
  | 'HALFTIME'
  | 'PENALTY_SHOOTOUT'
  | 'FINISHED'
  | 'YEETED';

export type SubPhase =
  | 'KICKOFF'
  | 'DUEL'
  | 'SET_PIECE_CAPTAIN_PICK'
  | 'SHOOTING'
  | 'SAVING'
  | 'CORNER_PASS'
  | 'CORNER_INTERCEPT';

export type DuelKind =
  | 'MID_VS_MID'
  | 'MID_VS_DEF'
  | 'ATK_VS_DEF'
  | 'DEF_VS_ATK'
  | 'DEF_MIDFIELD_VS_MID'
  | 'DEF_ATTACKING_VS_DEF'
  | 'DEF_THROUGH_VS_DEF'
  | 'DEF_VS_DEF'
  | 'MID_DEFENSE_RECOVERY'
  | 'CORNER_INTERCEPT_ATK_VS_DEF';

export type KeepChainType = 'TIMED_SHOT' | 'THROUGH_PASS_TO_DEF' | 'STEAM_THROUGH';
export type SetPieceKind = 'FREE_KICK' | 'CORNER_KICK' | 'PENALTY';

export type ShotContextKind =
  | 'MID_DRIBBLE'
  | 'MID_LONG_SHOT'
  | 'ATK_DRIBBLE'
  | 'ATK_LONG_SHOT'
  | 'ATK_TIMED_SHOT'
  | 'DEF_DRIBBLE'
  | 'DEF_LONG_SHOT'
  | 'DEF_FIRST_TIME_SHOT'
  | 'FREE_KICK'
  | 'INDIRECT_FK_HEADER'
  | 'CORNER_HEADER'
  | 'CROSS_HEADER'
  | 'PENALTY';

export interface PlayerSlot {
  slot: SlotNumber;
  team: TeamId;
  position: Position;
  role5v5?: Role5v5;
  userId: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
  warningCard: boolean;
  wasSubbedIn: boolean;
}

export interface PlayerMatchStats {
  userId: string;
  username: string;
  team: TeamId;
  goals: number;
  assists: number;
  shotsTaken: number;
  successfulDribbles: number;
  passesCompleted: number;
  possessionWon: number;
  possessionLost: number;
  saves: number;
  interceptions: number;
  tacklesWon: number;
  foulsCommitted: number;
  foulsEarned: number;
  penaltiesWon: number;
  penaltiesLost: number;
  penaltyGoals: number;
  penaltySaves: number;
}

export interface TeamState {
  id: TeamId;
  name: string;
  score: number;
  captainPosition: Position;
  defReturningTurns: number;
}

export interface DuelState {
  kind: DuelKind;
  possessingTeam: TeamId;
  possessionRole: Position;
  facingRole: Position;
  possessionSlot?: SlotNumber;
  facingSlot?: SlotNumber;
  keepUpgrade: KeepChainType | null;
  possessionChoice: string | null;
  facingChoice: string | null;
  facingChoices?: string[];
}

export interface SetPieceCaptainPickState {
  kind: SetPieceKind;
  team: TeamId;
  reason: string;
  freeKickMode?: 'DIRECT' | 'INDIRECT';
}

export interface ShootingState {
  context: ShotContextKind;
  shootingTeam: TeamId;
  shooterRole: Position;
  shooterSlot?: SlotNumber;
  shooterUserId: string;
  options: readonly string[];
}

export interface SavingState {
  context: ShotContextKind;
  shootingTeam: TeamId;
  shooterRole: Position;
  shooterSlot?: SlotNumber;
  shooterUserId: string;
  chosenShot: string;
  options: readonly string[];
  attempt: 1 | 2 | 3;
  maxAttempts: number;
  triedOptions: string[];
  saverRole: Position;
  saverSlot?: SlotNumber;
  saverUserId: string;
  afkTimeouts?: number;
}

export interface CornerPassState {
  kind?: 'CORNER' | 'INDIRECT_FK';
  attackingTeam: TeamId;
  takerRole: Position;
  takerSlot?: SlotNumber;
  takerUserId: string;
  options: readonly string[];
  targetSlots?: Record<string, SlotNumber>;
}

export interface CornerInterceptState {
  kind?: 'CORNER' | 'INDIRECT_FK';
  attackingTeam: TeamId;
  takerRole: Position;
  takerSlot?: SlotNumber;
  takerUserId: string;
  chosenPass: string;
  options: readonly string[];
  targetSlots?: Record<string, SlotNumber>;
  queueSlots?: SlotNumber[];
  currentSlot?: SlotNumber;
  currentRole: Position;
  triedOptions: string[];
}

export interface TossState {
  winnerTeam: TeamId | null;
  choice: 'CENTRE' | 'SIDE' | null;
  firstHalfKickoffTeam: TeamId | null;
  secondHalfKickoffTeam: TeamId | null;
}

export interface MatchState {
  id: string;
  guildId: string;
  channelId: string;
  mode: GameMode;
  matchType?: MatchType;
  tournamentKind?: 'pending' | 'casual' | 'official';
  tournamentName?: string | null;
  twoLeg?: TwoLegState | null;
  teamSize?: TeamSize;
  formations?: Record<TeamId, Formation5v5>;
  design?: DesignTheme;
  viewMode?: ViewMode;
  hostId: string;
  status: MatchStatus;
  subPhase: SubPhase | null;
  slots: Partial<Record<SlotNumber, PlayerSlot>>;
  teams: Record<TeamId, TeamState>;
  toss: TossState;
  turn: number;
  maxTurns: number;
  addedTime?: { firstHalf: number; secondHalf: number };
  halfTimeTriggered: boolean;
  halfTimeKind?: 'HT' | 'ET_BREAK' | 'ET_HALFTIME';
  halfTimeReady?: Partial<Record<TeamId, boolean>>;
  halfTimeEndsAt?: number | null;
  kickoffTeam: TeamId | null;
  duel: DuelState | null;
  captainPick: SetPieceCaptainPickState | null;
  shooting: ShootingState | null;
  saving: SavingState | null;
  cornerPass: CornerPassState | null;
  cornerIntercept: CornerInterceptState | null;
  lastPasserUserId: string | null;
  lastPasserTeam: TeamId | null;
  lastSidePassTeam?: TeamId | null;
  gkSavesUsed?: Record<string, number>;
  possessionTurns?: Record<TeamId, number>;
  matchVenue?: MatchVenueInfo;
  weatherCycle?: MatchWeatherCycle;
  halftimeScore?: [number, number];
  afkCounts?: Record<string, number>;
  lobbyWarnedAt?: number;
  subbedOutUserIds: string[];
  pendingSubs?: Partial<Record<TeamId, PendingSubstitution>>;
  stats: Record<string, PlayerMatchStats>;
  eventLog: string[];
  timeline?: MatchTimelineEvent[];
  livescoreMessageId: string | null;
  activePromptMessageId: string | null;
  extraTime?: boolean;
  shootout?: ShootoutState | null;
  solo1v1?: Solo1v1Meta | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface EngineResult {
  ok: boolean;
  error?: string;
  events: string[];
  gifEvent?: GifEventKey;
  actorUserId?: string;
  triggeredGoal?: { scoringTeam: TeamId; scorerId: string; assistId: string | null; shotName: string };
  triggeredHalftime?: boolean;
  triggeredExtraTime?: boolean;
  triggeredShootout?: boolean;
  shootoutKickResult?: ShootoutKickRecord;
  triggeredFulltime?: boolean;
  triggeredLivescore?: boolean;
  phaseChanged?: boolean;
  refreshActivePrompt?: boolean;
  embedFooterNote?: string;
}
