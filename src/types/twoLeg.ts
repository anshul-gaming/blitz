import type { TeamId } from './match.js';

export interface TwoLegState {
  leg1MatchId: string;
  leg1Score: Record<TeamId, number>;
  leg1TeamNames?: Record<TeamId, string>;
  flipHomeAway?: boolean;
}

export interface MatchHistoryRecord {
  id: string;
  guildId: string;
  channelId: string;
  team1Name: string;
  team2Name: string;
  team1Score: number;
  team2Score: number;
  winnerTeam: number | null;
  finishedAt: number;
}
