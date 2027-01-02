import { CASUAL_TURN_TIMEOUT_SECONDS, CORNER_PASS_BY_ROLE, oppositeTeam } from './constants.js';
import { get212DualDefSavers } from './fiveVfiveEngine.js';
import { resolveGoalScored } from './goalHelper.js';
import {
  enterShooting, finalizeTurnProgress, getSlot, getTeamCaptain, pushEvent, resolveSlotByNumberOrPos, transitionToDuel,
} from './matchUtils.js';
import { isTournamentMatch } from './matchVisibility.js';
import type { EngineResult, GifEventKey, MatchState, PlayerSlot, Position, ShootoutDirection, ShootoutKickRecord, TeamId } from '../types/match.js';

const NEXT_CORNER_ROLE: Record<Position, Position | null> = { ATK: 'MID', MID: 'DEF', DEF: null };

export function getMatchTurnTimeoutSeconds(
  match: Pick<MatchState, 'mode' | 'matchType' | 'tournamentKind' | 'tournamentName'>,
  configuredSeconds: number,
): number {
  if (configuredSeconds < 10) return configuredSeconds;
  return isTournamentMatch(match) ? configuredSeconds : Math.min(configuredSeconds, CASUAL_TURN_TIMEOUT_SECONDS);
}

export function getMatchWarningTiming(totalSec: number): { warnAfterSec: number; remainingSec: number } | null {
  if (totalSec < 30) return null;
  const warnAfterSec = totalSec <= 35 ? Math.max(10, Math.floor(totalSec / 2)) : Math.min(40, Math.max(10, totalSec - 20));
  return { warnAfterSec, remainingSec: totalSec - warnAfterSec };
}

export function recordPlayerAfk(match: MatchState, teamId: TeamId, userId: string, events: string[]): void {
  if (!userId || userId.startsWith('bot_')) return;
  match.afkCounts ??= {};
  const count = (match.afkCounts[userId] ?? 0) + 1;
  match.afkCounts[userId] = count;
  if (count >= 2) {
    const slot = Object.values(match.slots).find((s) => s?.userId === userId);
    const name = slot?.displayName ?? match.stats[userId]?.username ?? 'Player';
    const cap = getTeamCaptain(match, teamId);
    const capRef = cap.userId.startsWith('bot_') ? `**${cap.displayName}**` : `<@${cap.userId}>`;
    pushEvent(match, events, `⚠️ **${name}** has gone AFK **${count} times** — ${capRef} may want to \`/sub\`.`);
  }
}

export function handleShootingAfkTimeout(match: MatchState, now = Date.now()): EngineResult {
  const sh = match.shooting!;
  const shooter = resolveSlotByNumberOrPos(match, sh.shootingTeam, sh.shooterRole, sh.shooterSlot);
  const defTeam = oppositeTeam(sh.shootingTeam);
  const defender = getSlot(match, defTeam, 'DEF');
  match.shooting = null;
  match.lastPasserUserId = null;
  match.lastPasserTeam = null;
  match.stats[shooter.userId]!.possessionLost += 1;
  match.stats[defender.userId]!.possessionWon += 1;
  transitionToDuel(match, 'DEF_VS_ATK', defTeam, null, defender.slot);
  const events: string[] = [];
  pushEvent(match, events, `⏰💨 **Shot Missed (AFK)!** **${shooter.displayName}** timed out — ball rolls wide to **${defender.displayName}**!`);
  recordPlayerAfk(match, sh.shootingTeam, shooter.userId, events);
  return { ...finalizeTurnProgress(match, events, now, null, null, 'shot_missed'), actorUserId: shooter.userId };
}

export function handleCornerPassAfkTimeout(match: MatchState, now = Date.now()): EngineResult {
  const cp = match.cornerPass!;
  const taker = resolveSlotByNumberOrPos(match, cp.attackingTeam, cp.takerRole, cp.takerSlot);
  const defTeam = oppositeTeam(cp.attackingTeam);
  const defender = getSlot(match, defTeam, 'DEF');
  const label = cp.kind === 'INDIRECT_FK' ? 'Free Kick' : 'Corner';
  match.cornerPass = null;
  match.lastPasserUserId = null;
  match.lastPasserTeam = null;
  match.stats[taker.userId]!.possessionLost += 1;
  match.stats[defender.userId]!.possessionWon += 1;
  transitionToDuel(match, 'DEF_VS_ATK', defTeam, null, defender.slot);
  const events: string[] = [];
  pushEvent(match, events, `⏰💨 **${label} Overhit (AFK)!** **${taker.displayName}** timed out — Goal Kick to **${defender.displayName}**!`);
  recordPlayerAfk(match, cp.attackingTeam, taker.userId, events);
  return { ...finalizeTurnProgress(match, events, now, null, null, 'corner_wasted'), actorUserId: taker.userId };
}

export function handleCornerInterceptAfkTimeout(match: MatchState): EngineResult {
  const ci = match.cornerIntercept!;
  const defendingTeam = oppositeTeam(ci.attackingTeam);
  const activeSlot = resolveSlotByNumberOrPos(match, defendingTeam, ci.currentRole, ci.currentSlot);
  const activeTag = activeSlot.role5v5 ?? ci.currentRole;
  const remaining = `${ci.options.length - ci.triedOptions.length}/${ci.options.length}`;
  const isIndirectFk = ci.kind === 'INDIRECT_FK';
  const events: string[] = [];
  recordPlayerAfk(match, defendingTeam, activeSlot.userId, events);

  if (ci.queueSlots && ci.currentSlot) {
    const idx = ci.queueSlots.indexOf(ci.currentSlot);
    const nextSlotNum = idx >= 0 ? ci.queueSlots[idx + 1] : undefined;
    const nextSlot = nextSlotNum ? match.slots[nextSlotNum] : undefined;
    if (nextSlot) {
      ci.currentSlot = nextSlot.slot;
      ci.currentRole = nextSlot.position;
      const nextTag = nextSlot.role5v5 ?? nextSlot.position;
      const msg = `⏰ **${activeSlot.displayName}** (${activeTag}) was AFK (skipped — **${remaining}** choices left) → **${nextTag}** guesses next!`;
      const combined = [msg, ...events];
      match.eventLog = [...combined];
      return { ok: true, events: combined, gifEvent: 'corner_afk_skip', actorUserId: activeSlot.userId, phaseChanged: false };
    }
  } else {
    const nextRole = NEXT_CORNER_ROLE[ci.currentRole];
    if (nextRole) {
      ci.currentRole = nextRole;
      const msg = `⏰ **${activeSlot.displayName}** (${activeTag}) was AFK (skipped — **${remaining}** choices left) → **${nextRole}** guesses next!`;
      const combined = [msg, ...events];
      match.eventLog = [...combined];
      return { ok: true, events: combined, gifEvent: 'corner_afk_skip', actorUserId: activeSlot.userId, phaseChanged: false };
    }
  }

  const targetSlotNum = ci.targetSlots?.[ci.chosenPass];
  const receiverRole = targetSlotNum && match.slots[targetSlotNum]
    ? match.slots[targetSlotNum]!.position
    : (CORNER_PASS_BY_ROLE[ci.takerRole].find((o) => o.label === ci.chosenPass)?.receiver ?? 'ATK');
  const taker = resolveSlotByNumberOrPos(match, ci.attackingTeam, ci.takerRole, ci.takerSlot);
  const receiver = resolveSlotByNumberOrPos(match, ci.attackingTeam, receiverRole, targetSlotNum);
  match.stats[taker.userId]!.passesCompleted += 1;
  match.lastPasserUserId = taker.userId;
  match.lastPasserTeam = ci.attackingTeam;
  match.cornerIntercept = null;
  enterShooting(match, isIndirectFk ? 'INDIRECT_FK_HEADER' : 'CORNER_HEADER', ci.attackingTeam, receiver.position, receiver.slot);
  const headerMsg = `⏰ **${activeSlot.displayName}** (${activeTag}) was AFK — 🎯 **${receiver.displayName}** rises uncontested for a **Header**!`;
  const combined = [headerMsg, ...events];
  match.eventLog = [...combined];
  return { ok: true, events: combined, gifEvent: isIndirectFk ? 'free_kick_cross' : 'corner_crossed', actorUserId: receiver.userId, phaseChanged: true };
}

function buildSaveAfkResult(
  match: MatchState,
  saver: PlayerSlot,
  events: string[],
  msg: string,
  embedFooterNote: string,
): EngineResult {
  const combined = [msg, ...events];
  match.eventLog = [...combined];
  return { ok: true, events: combined, actorUserId: saver.userId, phaseChanged: false, embedFooterNote };
}

export function handleSavingAfkTimeout(match: MatchState, now = Date.now()): EngineResult {
  const sv = match.saving!;
  const defendingTeam = oppositeTeam(sv.shootingTeam);
  const shooter = resolveSlotByNumberOrPos(match, sv.shootingTeam, sv.shooterRole, sv.shooterSlot);
  const saver = resolveSlotByNumberOrPos(match, defendingTeam, sv.saverRole, sv.saverSlot);
  const events: string[] = [];
  sv.afkTimeouts = (sv.afkTimeouts ?? 0) + 1;
  recordPlayerAfk(match, defendingTeam, saver.userId, events);

  if (sv.maxAttempts === 4 && sv.attempt <= 2) {
    if (sv.attempt === 1) {
      sv.attempt = 2;
      return buildSaveAfkResult(
        match, saver, events,
        `GK **${saver.displayName}** was AFK smh smh — **1 guess left** before 2nd defender!`,
        'Note: If he goes AFK again then 2nd defender takes tries 3-4!',
      );
    }
    const dualSavers = get212DualDefSavers(match, defendingTeam);
    if (dualSavers[1]) {
      sv.attempt = 3;
      sv.saverSlot = dualSavers[1].slot;
      sv.saverUserId = dualSavers[1].userId;
      sv.afkTimeouts = 0;
      return buildSaveAfkResult(
        match, saver, events,
        `GK **${saver.displayName}** was AFK smh smh — switching to **${dualSavers[1].displayName}** (**2 guesses left**)!`,
        'Note: If 2nd defender goes AFK again twice then Goal!',
      );
    }
  }

  if (sv.afkTimeouts < 2 && sv.attempt < sv.maxAttempts) {
    sv.attempt = (sv.attempt + 1) as 1 | 2 | 3;
    const left = sv.maxAttempts - sv.attempt + 1;
    return buildSaveAfkResult(
      match, saver, events,
      `GK **${saver.displayName}** was AFK smh smh — **${left} ${left === 1 ? 'guess' : 'guesses'} left**`,
      'Note: If he goes AFK again then Goal!',
    );
  }

  const goalEvents = [`⏰💨 **Goalkeeper AFK!** **${saver.displayName}** failed to react in time!`, ...events];
  return resolveGoalScored(match, shooter, sv.chosenShot, goalEvents, now, sv.context === 'PENALTY');
}

export function resolveShootoutAfkTimeout(
  match: MatchState,
  now: number,
  completeKick: (
    match: MatchState,
    scored: boolean,
    shotDir: ShootoutDirection,
    diveDir: ShootoutDirection,
    now: number,
    opts?: { afkOutcome?: ShootoutKickRecord['afkOutcome']; shooterSlot?: PlayerSlot; saverSlot?: PlayerSlot; extraEvents?: string[] },
  ) => EngineResult,
): EngineResult {
  const so = match.shootout!;
  const events: string[] = [];
  if (so.stage === 'STRIKER_PICK') {
    const shooter = resolveSlotByNumberOrPos(match, so.kickingTeam, so.shooterRole!, so.shooterSlot ?? undefined);
    const saver = getSlot(match, oppositeTeam(so.kickingTeam), 'DEF');
    recordPlayerAfk(match, so.kickingTeam, shooter.userId, events);
    return completeKick(match, false, 'CENTRE', 'CENTRE', now, {
      afkOutcome: 'STRIKER_AFK', shooterSlot: shooter, saverSlot: saver, extraEvents: events,
    });
  }
  const shooter = resolveSlotByNumberOrPos(match, so.kickingTeam, so.shooterRole!, so.shooterSlot ?? undefined);
  const defTeam = oppositeTeam(so.kickingTeam);
  const saver = getSlot(match, defTeam, 'DEF');
  recordPlayerAfk(match, defTeam, saver.userId, events);
  return completeKick(match, true, so.chosenDirection!, 'CENTRE', now, {
    afkOutcome: 'DEF_AFK', shooterSlot: shooter, saverSlot: saver, extraEvents: events,
  });
}

export function formatShootoutKickHeadline(
  scored: boolean,
  shooterName: string,
  saverName: string,
  shotDir: ShootoutDirection,
  diveDir: ShootoutDirection,
  isTourney: boolean,
  afkOutcome?: ShootoutKickRecord['afkOutcome'],
): string {
  if (afkOutcome === 'STRIKER_AFK') return `⏰ **MISSED (AFK)!** **${shooterName}** timed out on the penalty!`;
  if (afkOutcome === 'DEF_AFK') return `⏰ **SCORED (GK AFK)!** **${saverName}** timed out — **${shooterName}** converts!`;
  if (isTourney) return scored ? `⚽ **SCORED!** **${shooterName}** converts the penalty!` : `🧤 **SAVED!** **${saverName}** saves the penalty!`;
  return scored
    ? `⚽ **SCORED!** **${shooterName}** placed **${shotDir}** (GK dived **${diveDir}**)!`
    : `🧤 **SAVED!** **${saverName}** saved **${shotDir}** (GK dived **${diveDir}**)!`;
}

export function resolveShootoutOutcomeGifKey(
  isTourney: boolean,
  scored: boolean,
  shotDir: ShootoutDirection,
  afkOutcome?: ShootoutKickRecord['afkOutcome'],
): GifEventKey {
  if (afkOutcome === 'STRIKER_AFK') return 'shootout_afk_miss';
  if (afkOutcome === 'DEF_AFK') return 'shootout_afk_goal';
  if (isTourney) return scored ? 'shootout_goal' : 'shootout_save';
  return `shootout_${shotDir.toLowerCase()}_${scored ? 'goal' : 'miss'}` as GifEventKey;
}
