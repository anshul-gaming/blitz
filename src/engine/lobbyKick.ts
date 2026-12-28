import { getRequiredPlayerCount } from './fiveVfiveEngine.js';
import { findPlayerSlot, getPlayerCount, pushEvent } from './matchUtils.js';
import type { EngineResult, MatchState, PlayerSlot, SlotNumber } from '../types/match.js';

export interface KickTargetInput {
  userId?: string;
  slot?: number;
}

/** Remove a player or practice bot from an unstarted match lobby (Host or Moderation Admin). */
export function kickPlayer(
  match: MatchState,
  actorId: string,
  target: KickTargetInput,
  isServerAdmin = false,
): EngineResult {
  if (match.status === 'FINISHED' || match.status === 'YEETED') {
    return { ok: false, error: 'Cannot kick players from a finished match.', events: [] };
  }
  if (match.status !== 'LOBBY' && match.status !== 'READY') {
    return { ok: false, error: 'Cannot kick after kickoff. Ask a captain to use `/sub` or cancel with `/yeet`.', events: [] };
  }
  if (actorId !== match.hostId && !isServerAdmin) {
    return { ok: false, error: 'Only the match host or a moderation admin can run `/kick`.', events: [] };
  }

  const req = getRequiredPlayerCount(match);
  if (target.slot !== undefined && (!Number.isInteger(target.slot) || target.slot < 1 || target.slot > req)) {
    return { ok: false, error: `Pick a valid slot between 1 and ${req}.`, events: [] };
  }
  if (!target.userId && target.slot === undefined) {
    return { ok: false, error: 'Select either a `@player` or a `slot` number to kick.', events: [] };
  }

  let slotObj: PlayerSlot | undefined;
  if (target.slot !== undefined) {
    slotObj = match.slots[target.slot as SlotNumber];
    if (!slotObj) return { ok: false, error: `Slot #${target.slot} is already empty.`, events: [] };
    if (target.userId && slotObj.userId !== target.userId) {
      return { ok: false, error: `Slot #${target.slot} belongs to **${slotObj.displayName}**, not the selected user.`, events: [] };
    }
  } else {
    slotObj = findPlayerSlot(match, target.userId!) ?? undefined;
    if (!slotObj) return { ok: false, error: 'That player is not in this match.', events: [] };
  }

  if (slotObj.userId === match.hostId) {
    return { ok: false, error: 'The match host cannot be kicked. Use `/ch` to transfer host or `/yeet` to cancel.', events: [] };
  }

  const wasReady = match.status === 'READY';
  delete match.slots[slotObj.slot];
  if (match.turn === 0) delete match.stats[slotObj.userId];
  match.status = 'LOBBY';
  match.livescoreMessageId = null;
  match.toss = { winnerTeam: null, choice: null, firstHalfKickoffTeam: null, secondHalfKickoffTeam: null };

  const events: string[] = [];
  pushEvent(match, events, `👢 **${slotObj.displayName}** was kicked from #${slotObj.slot} (${getPlayerCount(match)}/${req})`);
  return { ok: true, events, phaseChanged: wasReady };
}
