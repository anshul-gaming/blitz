import type { Position, TeamId } from './match.js';

export type TeamSize = '3v3' | '5v5';
export type Formation5v5 = '2-1-2' | '2-2-1';
export type Role5v5 = 'LW' | 'RW' | 'CM' | 'LM' | 'RM' | 'CB' | 'LB' | 'RB';
export type Slot5v5Number = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

export interface MatchVenueInfo {
  stadium: string;
  pitch: string;
  weather: string;
  tempC: number;
  referee: string;
}

export interface MatchWeatherCycle {
  initialWeather: string;
  initialTempC: number;
  rainStartTurn: number | null;
  rainEndTurn: number | null;
  rainOccurred?: boolean;
}

export interface FiveVFiveTeamState {
  formation: Formation5v5;
  lastActionSidePass: boolean;
  gkSavesUsed: Record<string, number>;
}

export interface MatchFiveVFiveMeta {
  teamSize: TeamSize;
  formations: Record<TeamId, Formation5v5>;
  lastSidePassTeam?: TeamId | null;
  gkSavesUsed?: Record<string, number>;
  roleMap?: Partial<Record<TeamId, Record<number, Position | Role5v5>>>;
}

export interface PendingSubstitution {
  team: TeamId;
  slot: Slot5v5Number;
  position: Position;
  outgoingUserId: string;
  outgoingDisplayName: string;
  incoming: { id: string; username: string; displayName: string; avatarUrl?: string };
  requestedByUserId: string;
  requestedAt: number;
}
