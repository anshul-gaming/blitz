import { SLOT_MAPPING } from './constants.js';
import { createMatch } from './lobbyEngine.js';
import { ensureStats, pushEvent, type UserIdentity } from './matchUtils.js';
import type { GameMode, MatchState } from '../types/match.js';

export function createSolo1v1Match(params: {
  id: string;
  guildId: string;
  channelId: string;
  channelName?: string;
  player1: UserIdentity;
  player2: UserIdentity;
  mode?: GameMode;
  betPerPlayer?: number;
  now?: number;
}): MatchState {
  const mode: GameMode = params.mode === 'Knockout' ? 'Knockout' : 'Classic';
  const match = createMatch({
    id: params.id,
    guildId: params.guildId,
    channelId: params.channelId,
    channelName: params.channelName,
    hostId: params.player1.id,
    mode,
    matchType: 'Casual',
    teamSize: '3v3',
    design: 'modern',
    now: params.now,
  });

  match.solo1v1 = {
    player1Id: params.player1.id,
    player2Id: params.player2.id,
    challengerId: params.player1.id,
    betPerPlayer: params.betPerPlayer ?? 0,
    settled: false,
  };
  match.teams[1].name = params.player1.displayName.slice(0, 32) || 'Player 1';
  match.teams[2].name = params.player2.displayName.slice(0, 32) || 'Player 2';

  for (const num of [1, 2, 3, 4, 5, 6] as const) {
    const meta = SLOT_MAPPING[num];
    const user = meta.team === 1 ? params.player1 : params.player2;
    match.slots[num] = {
      slot: num,
      team: meta.team,
      position: meta.position,
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      warningCard: false,
      wasSubbedIn: false,
    };
  }
  ensureStats(match, params.player1, 1);
  ensureStats(match, params.player2, 2);
  match.status = 'READY';
  const events: string[] = [];
  pushEvent(match, events, `⚔️ **1v1 Full Match Ready!** ${params.player1.displayName} vs ${params.player2.displayName} — run \`/toss\` to begin!`);
  return match;
}
