import { SHOOTOUT_WINDOW_SECONDS, oppositeTeam } from '../engine/constants.js';
import { LOBBY_TIMEOUT_MS, LOBBY_WARNING_MS, getBotTurnStepKey, getDuelOptionSet, getMatchTurnTimeoutSeconds, getMatchWarningTiming, getSlot, getTeamCaptain, resolveSlotByNumberOrPos, } from '../engine/stateMachine.js';
export function getPendingTurnUserIds(match) {
    const ids = [];
    if (match.status === 'IN_PROGRESS') {
        if (match.subPhase === 'KICKOFF' && match.kickoffTeam) {
            ids.push(getSlot(match, match.kickoffTeam, 'ATK').userId);
        }
        else if (match.subPhase === 'DUEL' && match.duel) {
            const optSet = getDuelOptionSet(match);
            if (!match.duel.possessionChoice)
                ids.push(optSet.possessionSlot.userId);
            if (!match.duel.facingChoice)
                ids.push(optSet.effectiveFacingSlot.userId);
        }
        else if (match.subPhase === 'SET_PIECE_CAPTAIN_PICK' && match.captainPick) {
            ids.push(getTeamCaptain(match, match.captainPick.team).userId);
        }
        else if (match.subPhase === 'SHOOTING' && match.shooting) {
            ids.push(match.shooting.shooterUserId);
        }
        else if (match.subPhase === 'SAVING' && match.saving) {
            ids.push(match.saving.saverUserId);
        }
        else if (match.subPhase === 'CORNER_PASS' && match.cornerPass) {
            ids.push(match.cornerPass.takerUserId);
        }
        else if (match.subPhase === 'CORNER_INTERCEPT' && match.cornerIntercept) {
            const ci = match.cornerIntercept;
            const slot = resolveSlotByNumberOrPos(match, oppositeTeam(ci.attackingTeam), ci.currentRole, ci.currentSlot);
            ids.push(slot.userId);
        }
    }
    else if (match.status === 'PENALTY_SHOOTOUT' && match.shootout) {
        const so = match.shootout;
        if (so.stage === 'CAPTAIN_PICK')
            ids.push(getTeamCaptain(match, so.kickingTeam).userId);
        else if (so.stage === 'STRIKER_PICK' && so.shooterUserId)
            ids.push(so.shooterUserId);
        else if (so.stage === 'DEF_PICK')
            ids.push(getSlot(match, oppositeTeam(so.kickingTeam), 'DEF').userId);
    }
    return [...new Set(ids)].filter((id) => !id.startsWith('bot_'));
}
export class MatchTimerManager {
    config;
    cb;
    timers = new Map();
    warningTimers = new Map();
    tokens = new Map();
    constructor(config, cb) {
        this.config = config;
        this.cb = cb;
    }
    clearTimer(channelId) {
        this.tokens.set(channelId, (this.tokens.get(channelId) ?? 0) + 1);
        const t = this.timers.get(channelId);
        if (t) {
            clearTimeout(t);
            this.timers.delete(channelId);
        }
        const wt = this.warningTimers.get(channelId);
        if (wt) {
            clearTimeout(wt);
            this.warningTimers.delete(channelId);
        }
    }
    scheduleGuarded(channelId, token, delayMs, run) {
        return setTimeout(() => void this.cb.enqueue(channelId, async () => {
            if (this.tokens.get(channelId) !== token)
                return;
            await run();
        }), delayMs);
    }
    clearAll() {
        for (const id of [...this.timers.keys()])
            this.clearTimer(id);
    }
    schedule(match) {
        this.clearTimer(match.channelId);
        const ch = match.channelId;
        const token = this.tokens.get(ch) ?? 1;
        const botStepKey = getBotTurnStepKey(match);
        if (botStepKey) {
            this.timers.set(ch, this.scheduleGuarded(ch, token, 1100, () => this.cb.onBotTurn(ch, match.id, botStepKey)));
            return;
        }
        if (match.status === 'IN_PROGRESS') {
            const totalSec = getMatchTurnTimeoutSeconds(match, this.config.TURN_TIMEOUT_SECONDS);
            const warnTiming = getMatchWarningTiming(totalSec);
            if (warnTiming) {
                const expTurn = match.turn;
                const expSub = match.subPhase;
                this.warningTimers.set(ch, this.scheduleGuarded(ch, token, warnTiming.warnAfterSec * 1000, () => this.cb.onTurnWarning(ch, match.id, expTurn, expSub, warnTiming.remainingSec)));
            }
            this.timers.set(ch, this.scheduleGuarded(ch, token, totalSec * 1000, () => this.cb.onPhaseTimeout(ch, match.id)));
            return;
        }
        if (match.status === 'HALFTIME') {
            const remainingMs = match.halfTimeEndsAt
                ? Math.max(1000, match.halfTimeEndsAt - Date.now())
                : this.config.HALFTIME_SECONDS * 1000;
            this.timers.set(ch, this.scheduleGuarded(ch, token, remainingMs, () => this.cb.onHalftimeExpiry(ch, match.id)));
            return;
        }
        if (match.status === 'PENALTY_SHOOTOUT') {
            const expStage = match.shootout?.stage ?? null;
            this.warningTimers.set(ch, this.scheduleGuarded(ch, token, 20_000, () => this.cb.onTurnWarning(ch, match.id, match.turn, expStage, SHOOTOUT_WINDOW_SECONDS - 20)));
            this.timers.set(ch, this.scheduleGuarded(ch, token, SHOOTOUT_WINDOW_SECONDS * 1000, () => this.cb.onShootoutTimeout(ch, match.id)));
            return;
        }
        if (match.status === 'LOBBY' || match.status === 'READY') {
            const elapsed = Date.now() - match.createdAt;
            if (!match.lobbyWarnedAt && elapsed < LOBBY_WARNING_MS) {
                this.timers.set(ch, this.scheduleGuarded(ch, token, LOBBY_WARNING_MS - elapsed, () => this.cb.onLobbyWarning(ch, match.id)));
            }
            else if (elapsed < LOBBY_TIMEOUT_MS) {
                this.timers.set(ch, this.scheduleGuarded(ch, token, LOBBY_TIMEOUT_MS - elapsed, () => this.cb.onLobbyTimeout(ch, match.id)));
            }
            else {
                this.timers.set(ch, this.scheduleGuarded(ch, token, 500, () => this.cb.onLobbyTimeout(ch, match.id)));
            }
        }
    }
}
