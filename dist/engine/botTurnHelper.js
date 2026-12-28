import { oppositeTeam } from './constants.js';
import { getDuelOptionSet, submitDuelChoice } from './duelEngine.js';
import { getEligibleShootoutRoles, getEligibleShootoutSlots, pickShootoutTaker, submitShootoutSave, submitShootoutShot, } from './knockoutEngine.js';
import { chooseTossOption, submitKickoff } from './lobbyEngine.js';
import { getSlot, getTeamCaptain, resolveSlotByNumberOrPos } from './matchUtils.js';
import { selectFreeKickMode } from './freeKickHelper.js';
import { pickSetPiecePlayer, submitCornerInterceptChoice, submitCornerPass, submitSaveAttempt, submitShotChoice, } from './setPieceEngine.js';
import { getTeamSlots5v5 } from './fiveVfiveEngine.js';
export function isBotUserId(userId) {
    return Boolean(userId?.startsWith('bot_'));
}
function pickRandom(arr, rng) {
    const idx = Math.min(arr.length - 1, Math.max(0, Math.floor(rng() * arr.length)));
    return arr[idx];
}
export function maybeAutoPickBotToss(match, rng = Math.random) {
    if (match.status !== 'READY' || !match.toss.winnerTeam || match.toss.choice !== null)
        return null;
    const cap = getTeamCaptain(match, match.toss.winnerTeam);
    if (!isBotUserId(cap.userId))
        return null;
    return chooseTossOption(match, cap.userId, rng() < 0.5 ? 'CENTRE' : 'SIDE');
}
function pickBotPossessionChoice(match, optSet, rng) {
    const pool = match.duel?.kind === 'DEF_MIDFIELD_VS_MID'
        ? optSet.possessionOptions.filter((o) => o.id !== 'KEEP')
        : optSet.possessionOptions;
    return pickRandom(pool.length > 0 ? pool : optSet.possessionOptions, rng).id;
}
function pickBotFacingChoice(optSet, rng) {
    if (optSet.facingMaxGuesses <= 1)
        return pickRandom(optSet.facingOptions, rng).id;
    const canTackle = optSet.facingOptions.some((o) => o.id === 'TACKLE');
    if (canTackle && rng() < 0.15)
        return 'TACKLE';
    const first = pickRandom(optSet.possessionOptions, rng).id;
    const secondPool = optSet.possessionOptions.filter((o) => o.id !== first);
    return secondPool.length > 0 ? [first, pickRandom(secondPool, rng).id] : [first];
}
export function prelockBotDuelSidesIfMixed(match, rng = Math.random) {
    if (match.status !== 'IN_PROGRESS' || match.subPhase !== 'DUEL' || !match.duel)
        return false;
    const optSet = getDuelOptionSet(match);
    const posBot = isBotUserId(optSet.possessionSlot.userId);
    const facBot = isBotUserId(optSet.effectiveFacingSlot.userId);
    if (posBot === facBot)
        return false;
    if (posBot && !match.duel.possessionChoice) {
        submitDuelChoice(match, optSet.possessionSlot.userId, 'POSSESSION', pickBotPossessionChoice(match, optSet, rng));
        return true;
    }
    if (facBot && !match.duel.facingChoice) {
        submitDuelChoice(match, optSet.effectiveFacingSlot.userId, 'FACING', pickBotFacingChoice(optSet, rng));
        return true;
    }
    return false;
}
export function getBotTurnStepKey(match) {
    const tag = `${match.id}:${match.status}:${match.turn}:${match.subPhase}:` +
        `${match.saving?.attempt ?? 0}:${match.cornerIntercept?.triedOptions.length ?? 0}:` +
        `${match.shootout?.round ?? 0}:${match.shootout?.kicksInRound ?? 0}:${match.shootout?.stage ?? ''}`;
    if (match.status === 'IN_PROGRESS') {
        if (match.subPhase === 'KICKOFF' && match.kickoffTeam) {
            return isBotUserId(getSlot(match, match.kickoffTeam, 'ATK').userId) ? tag : null;
        }
        if (match.subPhase === 'DUEL' && match.duel) {
            const optSet = getDuelOptionSet(match);
            const needPos = !match.duel.possessionChoice;
            const needFac = !match.duel.facingChoice;
            const posWaitBot = needPos && isBotUserId(optSet.possessionSlot.userId);
            const facWaitBot = needFac && isBotUserId(optSet.effectiveFacingSlot.userId);
            const posWaitHuman = needPos && !isBotUserId(optSet.possessionSlot.userId);
            const facWaitHuman = needFac && !isBotUserId(optSet.effectiveFacingSlot.userId);
            return (posWaitBot || facWaitBot) && !posWaitHuman && !facWaitHuman ? tag : null;
        }
        if (match.subPhase === 'SET_PIECE_CAPTAIN_PICK' && match.captainPick) {
            return isBotUserId(getTeamCaptain(match, match.captainPick.team).userId) ? tag : null;
        }
        if (match.subPhase === 'SHOOTING' && match.shooting) {
            return isBotUserId(match.shooting.shooterUserId) ? tag : null;
        }
        if (match.subPhase === 'SAVING' && match.saving) {
            return isBotUserId(match.saving.saverUserId) ? tag : null;
        }
        if (match.subPhase === 'CORNER_PASS' && match.cornerPass) {
            return isBotUserId(match.cornerPass.takerUserId) ? tag : null;
        }
        if (match.subPhase === 'CORNER_INTERCEPT' && match.cornerIntercept) {
            const ci = match.cornerIntercept;
            const slot = resolveSlotByNumberOrPos(match, oppositeTeam(ci.attackingTeam), ci.currentRole, ci.currentSlot);
            return isBotUserId(slot.userId) ? tag : null;
        }
    }
    if (match.status === 'PENALTY_SHOOTOUT' && match.shootout) {
        const so = match.shootout;
        if (so.stage === 'CAPTAIN_PICK')
            return isBotUserId(getTeamCaptain(match, so.kickingTeam).userId) ? tag : null;
        if (so.stage === 'STRIKER_PICK')
            return isBotUserId(so.shooterUserId) ? tag : null;
        if (so.stage === 'DEF_PICK')
            return isBotUserId(getSlot(match, oppositeTeam(so.kickingTeam), 'DEF').userId) ? tag : null;
    }
    return null;
}
export function stepBotTurn(match, rng = Math.random, now = Date.now()) {
    if (match.status === 'IN_PROGRESS') {
        if (match.subPhase === 'KICKOFF' && match.kickoffTeam) {
            const atk = getSlot(match, match.kickoffTeam, 'ATK');
            if (isBotUserId(atk.userId))
                return submitKickoff(match, atk.userId, rng() < 0.5 ? 'PASS_TO_MID' : 'PASS_TO_DEF');
        }
        if (match.subPhase === 'DUEL' && match.duel) {
            const optSet = getDuelOptionSet(match);
            let res = null;
            if (!match.duel.possessionChoice && isBotUserId(optSet.possessionSlot.userId)) {
                res = submitDuelChoice(match, optSet.possessionSlot.userId, 'POSSESSION', pickBotPossessionChoice(match, optSet, rng), now);
            }
            if (match.subPhase === 'DUEL' && match.duel && !match.duel.facingChoice && isBotUserId(optSet.effectiveFacingSlot.userId)) {
                res = submitDuelChoice(match, optSet.effectiveFacingSlot.userId, 'FACING', pickBotFacingChoice(optSet, rng), now);
            }
            return res;
        }
        if (match.subPhase === 'SET_PIECE_CAPTAIN_PICK' && match.captainPick) {
            const pick = match.captainPick;
            const cap = getTeamCaptain(match, pick.team);
            if (isBotUserId(cap.userId)) {
                if (pick.kind === 'FREE_KICK' && !pick.freeKickMode) {
                    selectFreeKickMode(match, cap.userId, rng() < 0.5 ? 'DIRECT' : 'INDIRECT');
                }
                const arg = match.teamSize === '5v5'
                    ? `SLOT:${pickRandom(getTeamSlots5v5(match, pick.team), rng).slot}`
                    : pickRandom(['ATK', 'MID', 'DEF'], rng);
                return pickSetPiecePlayer(match, cap.userId, arg);
            }
        }
        if (match.subPhase === 'SHOOTING' && match.shooting && isBotUserId(match.shooting.shooterUserId)) {
            return submitShotChoice(match, match.shooting.shooterUserId, pickRandom(match.shooting.options, rng));
        }
        if (match.subPhase === 'SAVING' && match.saving && isBotUserId(match.saving.saverUserId)) {
            const sv = match.saving;
            const avail = sv.options.filter((o) => !sv.triedOptions.includes(o));
            return submitSaveAttempt(match, sv.saverUserId, pickRandom(avail.length ? avail : sv.options, rng), now);
        }
        if (match.subPhase === 'CORNER_PASS' && match.cornerPass && isBotUserId(match.cornerPass.takerUserId)) {
            return submitCornerPass(match, match.cornerPass.takerUserId, pickRandom(match.cornerPass.options, rng));
        }
        if (match.subPhase === 'CORNER_INTERCEPT' && match.cornerIntercept) {
            const ci = match.cornerIntercept;
            const slot = resolveSlotByNumberOrPos(match, oppositeTeam(ci.attackingTeam), ci.currentRole, ci.currentSlot);
            if (isBotUserId(slot.userId)) {
                const avail = ci.options.filter((o) => !ci.triedOptions.includes(o));
                return submitCornerInterceptChoice(match, slot.userId, pickRandom(avail.length ? avail : ci.options, rng), now);
            }
        }
    }
    if (match.status === 'PENALTY_SHOOTOUT' && match.shootout) {
        const so = match.shootout;
        const dirs = ['LEFT', 'CENTRE', 'RIGHT'];
        if (so.stage === 'CAPTAIN_PICK') {
            const cap = getTeamCaptain(match, so.kickingTeam);
            if (isBotUserId(cap.userId)) {
                const arg = match.teamSize === '5v5'
                    ? `SLOT:${pickRandom(getEligibleShootoutSlots(match, so.kickingTeam), rng)}`
                    : pickRandom(getEligibleShootoutRoles(match, so.kickingTeam), rng);
                return pickShootoutTaker(match, cap.userId, arg);
            }
        }
        if (so.stage === 'STRIKER_PICK' && so.shooterUserId && isBotUserId(so.shooterUserId)) {
            return submitShootoutShot(match, so.shooterUserId, pickRandom(dirs, rng));
        }
        if (so.stage === 'DEF_PICK') {
            const saver = getSlot(match, oppositeTeam(so.kickingTeam), 'DEF');
            if (isBotUserId(saver.userId))
                return submitShootoutSave(match, saver.userId, pickRandom(dirs, rng), now);
        }
    }
    return null;
}
