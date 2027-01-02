import type { UserIdentity } from '../engine/matchUtils.js';

export type MinigameMode = 'penalty' | 'arcade' | 'full1v1';

export interface Solo1v1Meta {
  player1Id: string;
  player2Id: string;
  challengerId: string;
  betPerPlayer: number;
  settled?: boolean;
}

export interface MinigameStatsRow {
  guildId: string;
  userId: string;
  username: string;
  arcadeWins: number;
  arcadeLosses: number;
  arcadeGoals: number;
  full1v1Wins: number;
  full1v1Draws: number;
  full1v1Losses: number;
  full1v1Goals: number;
  full1v1Saves: number;
  penWins: number;
  penLosses: number;
  penGoals: number;
  penSaves: number;
  wagersWon: number;
  wagersTotal: number;
  wagerNetBfc: number;
}

export interface MinigameOutcomeUpdate {
  userId: string;
  username: string;
  mode: MinigameMode;
  outcome: 'win' | 'draw' | 'loss';
  goals?: number;
  saves?: number;
  betPerPlayer?: number;
  netBfc?: number;
}

export type MinigameWagerEscrowResult =
  | { ok: true; totalPot: number; cashByUser: Record<string, number> }
  | { ok: false; error: string; poorUserId?: string };

export interface MinigameWagerSettleResult {
  totalPot: number;
  payouts: Array<{ userId: string; amount: number }>;
  sunkBfc: number;
}

export type ArcadeApproachMove = 'DRIBBLE' | 'SKILL_MOVE' | 'QUICK_STRIKE';
export type ArcadeDefenseMove = 'HARD_TACKLE' | 'JOCKEY' | 'CLOSE_DOWN';
export type ArcadeStage = 'ACCEPT' | 'TOSS_ORDER' | 'DUEL_PICK' | 'SHOOT_PICK' | 'SAVE_PICK';
export type ArcadeStatus = 'PENDING_ACCEPT' | 'ACTIVE' | 'FINISHED' | 'CANCELLED';

export interface ArcadeDuelState {
  id: string;
  guildId: string;
  channelId: string;
  challenger: UserIdentity;
  opponent: UserIdentity;
  betPerPlayer: number;
  status: ArcadeStatus;
  stage: ArcadeStage;
  tossWinnerSlot: 1 | 2 | null;
  firstAttackerSlot: 1 | 2 | null;
  attackingSlot: 1 | 2;
  attacksTaken: Record<1 | 2, number>;
  scores: Record<1 | 2, number>;
  duelPicks: { atk: ArcadeApproachMove | null; def: ArcadeDefenseMove | null };
  shotOptions: readonly string[];
  chosenShot: string | null;
  isPenaltyShot: boolean;
  saveAttempt: 1 | 2;
  triedSaves: string[];
  afkWarningsInSave: number;
  winnerSlot: 1 | 2 | null;
  settled?: boolean;
  createdAt: number;
  expiresAt: number;
  activeMessageId?: string | null;
}
