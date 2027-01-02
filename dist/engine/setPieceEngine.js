import { CORNER_PASS_BY_ROLE, oppositeTeam } from './constants.js';
import { forceResolveDuelTimeout } from './duelEngine.js';
import { build5v5CornerInterceptorQueue, build5v5CornerPassSetup, get212DualDefSavers, getTeamSlots5v5, is5v5Match, } from './fiveVfiveEngine.js';
import { resolveFreeKickCaptainChoice, selectFreeKickMode } from './freeKickHelper.js';
import { shouldRainSpillSaveToCorner } from './weatherEngine.js';
import { resolveGoalScored, resolveSequentialCornerGuess } from './goalHelper.js';
import { submitKickoff } from './lobbyEngine.js';
import { enterShooting, finalizeTurnProgress, getSlot, getTeamCaptain, pushEvent, resolveSlotByNumberOrPos, transitionToDuel, } from './matchUtils.js';
import { formatCasualShotSummary, isTournamentMatch } from './matchVisibility.js';
export function pickSetPiecePlayer(match, actorId, roleOrSlot) {
    if (match.status !== 'IN_PROGRESS' || match.subPhase !== 'SET_PIECE_CAPTAIN_PICK' || !match.captainPick) {
        return { ok: false, error: 'No set-piece taker selection is active.', events: [] };
    }
    const pick = match.captainPick;
    const captain = getTeamCaptain(match, pick.team);
    if (actorId !== captain.userId) {
        return { ok: false, error: `Only **${captain.displayName}** can pick the taker.`, events: [] };
    }
    const chosen = roleOrSlot.startsWith('SLOT:')
        ? resolveSlotByNumberOrPos(match, pick.team, 'ATK', Number(roleOrSlot.slice(5)))
        : getSlot(match, pick.team, roleOrSlot);
    const roleTag = chosen.role5v5 ?? chosen.position;
    const events = [];
    match.captainPick = null;
    if (pick.kind === 'FREE_KICK') {
        return resolveFreeKickCaptainChoice(match, pick.team, pick.freeKickMode ?? 'DIRECT', chosen, events);
    }
    if (pick.kind === 'PENALTY') {
        match.lastPasserUserId = null;
        match.lastPasserTeam = null;
        enterShooting(match, 'PENALTY', pick.team, chosen.position, chosen.slot);
        pushEvent(match, events, `🥅 **${chosen.displayName}** (${roleTag}) places the ball on the **Penalty** spot!`);
        return { ok: true, events, actorUserId: chosen.userId, phaseChanged: true };
    }
    const setup = is5v5Match(match)
        ? build5v5CornerPassSetup(match, pick.team, chosen.slot)
        : { options: CORNER_PASS_BY_ROLE[chosen.position].map((o) => o.label), targetSlots: undefined };
    match.subPhase = 'CORNER_PASS';
    match.cornerPass = {
        attackingTeam: pick.team,
        takerRole: chosen.position,
        takerSlot: chosen.slot,
        takerUserId: chosen.userId,
        options: setup.options,
        targetSlots: setup.targetSlots,
    };
    pushEvent(match, events, `🚩 **${chosen.displayName}** (${roleTag}) takes the **Corner Kick**!`);
    return { ok: true, events, gifEvent: 'corner', actorUserId: chosen.userId, phaseChanged: true };
}
export function submitShotChoice(match, actorId, shotName) {
    if (match.status !== 'IN_PROGRESS' || match.subPhase !== 'SHOOTING' || !match.shooting) {
        return { ok: false, error: 'No shot is waiting for selection.', events: [] };
    }
    const sh = match.shooting;
    if (actorId !== sh.shooterUserId)
        return { ok: false, error: 'Only the shooter can choose.', events: [] };
    if (!sh.options.includes(shotName))
        return { ok: false, error: 'Invalid shot choice.', events: [] };
    const defendingTeam = oppositeTeam(sh.shootingTeam);
    const defOut = !['FREE_KICK', 'PENALTY', 'INDIRECT_FK_HEADER'].includes(sh.context) && match.teams[defendingTeam].defReturningTurns > 0;
    const saverRole = defOut ? 'MID' : 'DEF';
    const dualSavers = !defOut && sh.context !== 'PENALTY' ? get212DualDefSavers(match, defendingTeam) : [];
    const saver = dualSavers[0] ?? getSlot(match, defendingTeam, saverRole);
    const isDualGk = dualSavers.length >= 2;
    match.shooting = null;
    match.subPhase = 'SAVING';
    match.saving = {
        context: sh.context,
        shootingTeam: sh.shootingTeam,
        shooterRole: sh.shooterRole,
        shooterSlot: sh.shooterSlot,
        shooterUserId: sh.shooterUserId,
        chosenShot: shotName,
        options: sh.options,
        attempt: 1,
        maxAttempts: defOut ? 2 : isDualGk ? 4 : 3,
        triedOptions: [],
        saverRole,
        saverSlot: saver.slot,
        saverUserId: saver.userId,
    };
    const shooter = resolveSlotByNumberOrPos(match, sh.shootingTeam, sh.shooterRole, sh.shooterSlot);
    const events = [];
    pushEvent(match, events, isDualGk
        ? `👟 **${shooter.displayName}** shoots! Dual-GK (**${dualSavers[0].displayName}** & **${dualSavers[1].displayName}**) get 2 tries each.`
        : `👟 **${shooter.displayName}** shoots! **${saver.displayName}** gets ${match.saving.maxAttempts} tries.`);
    const shotGif = sh.context === 'FREE_KICK' ? 'free_kick_taken' : 'kicking';
    return { ok: true, events, gifEvent: shotGif, actorUserId: shooter.userId, phaseChanged: true };
}
export function submitSaveAttempt(match, actorId, guess, now = Date.now(), rng = Math.random) {
    if (match.status !== 'IN_PROGRESS' || match.subPhase !== 'SAVING' || !match.saving) {
        return { ok: false, error: 'No save attempt is active.', events: [] };
    }
    const sv = match.saving;
    if (actorId !== sv.saverUserId)
        return { ok: false, error: 'Only the defending saver can guess.', events: [] };
    if (!sv.options.includes(guess) || sv.triedOptions.includes(guess)) {
        return { ok: false, error: 'Pick an untried option.', events: [] };
    }
    const defendingTeam = oppositeTeam(sv.shootingTeam);
    const shooter = resolveSlotByNumberOrPos(match, sv.shootingTeam, sv.shooterRole, sv.shooterSlot);
    const saver = resolveSlotByNumberOrPos(match, defendingTeam, sv.saverRole, sv.saverSlot);
    const isTourney = isTournamentMatch(match);
    const events = [];
    sv.triedOptions.push(guess);
    if (guess === sv.chosenShot) {
        match.stats[saver.userId].saves += 1;
        if (sv.context === 'PENALTY') {
            match.stats[saver.userId].penaltySaves += 1;
            match.stats[shooter.userId].penaltiesLost += 1;
        }
        const is5v5Corner = is5v5Match(match) && sv.context === 'CORNER_HEADER';
        const rainSpill = !is5v5Corner && shouldRainSpillSaveToCorner(match, sv.attempt, sv.context);
        if (sv.attempt < sv.maxAttempts && !rainSpill) {
            let skipDec = null;
            if (sv.context === 'DEF_LONG_SHOT' || sv.context === 'DEF_FIRST_TIME_SHOT') {
                match.teams[sv.shootingTeam].defReturningTurns = 2;
                skipDec = sv.shootingTeam;
            }
            match.stats[saver.userId].possessionWon += 1;
            match.stats[shooter.userId].possessionLost += 1;
            match.lastPasserUserId = null;
            match.lastPasserTeam = null;
            const nextKind = sv.saverRole === 'MID' ? 'MID_DEFENSE_RECOVERY' : 'DEF_VS_ATK';
            match.saving = null;
            transitionToDuel(match, nextKind, defendingTeam, null, saver.slot);
            const saveGif = sv.context === 'PENALTY'
                ? 'penalty_save'
                : sv.context === 'FREE_KICK'
                    ? 'free_kick_save'
                    : sv.context === 'INDIRECT_FK_HEADER' || sv.context === 'CORNER_HEADER'
                        ? 'corner_cleared'
                        : sv.context === 'ATK_LONG_SHOT' || sv.context === 'MID_LONG_SHOT' || sv.context === 'DEF_LONG_SHOT' || sv.context === 'ATK_TIMED_SHOT' || sv.context === 'DEF_FIRST_TIME_SHOT'
                            ? 'longshot_save'
                            : 'save';
            const saveMsg = isTourney
                ? `🧤 **Saved (#${sv.attempt})!** **${saver.displayName}** makes the save!`
                : `🧤 **Saved (#${sv.attempt})!** **${saver.displayName}** caught **${guess}**!\n\n${formatCasualShotSummary(sv.chosenShot, sv.triedOptions)}`;
            pushEvent(match, events, saveMsg);
            return { ...finalizeTurnProgress(match, events, now, null, skipDec, saveGif), actorUserId: saver.userId };
        }
        if (is5v5Corner) {
            match.saving = null;
            match.stats[saver.userId].possessionWon += 1;
            match.stats[shooter.userId].possessionLost += 1;
            match.lastPasserUserId = null;
            match.lastPasserTeam = null;
            transitionToDuel(match, sv.saverRole === 'MID' ? 'MID_DEFENSE_RECOVERY' : 'DEF_VS_ATK', defendingTeam, null, saver.slot);
            const hdrMsg = isTourney
                ? `🧤 **Header Saved (#${sv.attempt})!** **${saver.displayName}** claims the ball cleanly!`
                : `🧤 **Header Saved (#${sv.attempt})!** **${saver.displayName}** claims the ball cleanly!\n\n${formatCasualShotSummary(sv.chosenShot, sv.triedOptions)}`;
            pushEvent(match, events, hdrMsg);
            return { ...finalizeTurnProgress(match, events, now, null, null, 'corner_cleared'), actorUserId: saver.userId };
        }
        const atkTeam = sv.shootingTeam;
        const isDribbleCorner = sv.context === 'ATK_DRIBBLE' || sv.context === 'MID_DRIBBLE' || sv.context === 'DEF_DRIBBLE';
        const cornerLine = rainSpill && sv.attempt < sv.maxAttempts
            ? `🌧️🧤 **Slippery Gloves (#${sv.attempt})!** **${saver.displayName}** spills the wet ball for a **Corner Kick**!`
            : `🧤 **Tipped wide (#${sv.attempt})!** **${saver.displayName}** concedes a **Corner Kick**!`;
        const tipMsg = isTourney ? cornerLine : `${cornerLine}\n\n${formatCasualShotSummary(sv.chosenShot, sv.triedOptions)}`;
        match.saving = null;
        match.lastPasserUserId = null;
        match.lastPasserTeam = null;
        match.teams[1].defReturningTurns = 0;
        match.teams[2].defReturningTurns = 0;
        match.subPhase = 'SET_PIECE_CAPTAIN_PICK';
        match.captainPick = { kind: 'CORNER_KICK', team: atkTeam, reason: 'Tipped over on final try' };
        pushEvent(match, events, tipMsg);
        return { ok: true, events, gifEvent: isDribbleCorner ? 'dribble_shot_corner' : 'corner_save', actorUserId: saver.userId, phaseChanged: true };
    }
    if (sv.attempt < sv.maxAttempts) {
        sv.attempt = (sv.attempt + 1);
        const missPrefix = isTourney ? '❌ Missed' : `❌ Missed (**${guess}**)`;
        if (sv.maxAttempts === 4 && sv.attempt === 3) {
            const dualSavers = get212DualDefSavers(match, defendingTeam);
            if (dualSavers[1]) {
                sv.saverSlot = dualSavers[1].slot;
                sv.saverUserId = dualSavers[1].userId;
                pushEvent(match, events, `${missPrefix} — switching to 2nd defender **${dualSavers[1].displayName}** (2 tries)!`);
                return { ok: true, events, phaseChanged: false };
            }
        }
        const left = sv.maxAttempts - sv.attempt + 1;
        pushEvent(match, events, `${missPrefix} — ${left} ${left === 1 ? 'try' : 'tries'} left!`);
        return { ok: true, events, phaseChanged: false };
    }
    return resolveGoalScored(match, shooter, sv.chosenShot, events, now, sv.context === 'PENALTY');
}
export function submitCornerPass(match, actorId, passLabel) {
    if (match.status !== 'IN_PROGRESS' || match.subPhase !== 'CORNER_PASS' || !match.cornerPass) {
        return { ok: false, error: 'No corner pass active.', events: [] };
    }
    const cp = match.cornerPass;
    if (actorId !== cp.takerUserId)
        return { ok: false, error: 'Only the corner taker can choose.', events: [] };
    if (!cp.options.includes(passLabel))
        return { ok: false, error: 'Invalid option.', events: [] };
    const defTeam = oppositeTeam(cp.attackingTeam);
    const queueSlots = is5v5Match(match) ? build5v5CornerInterceptorQueue(match, defTeam) : undefined;
    const firstSlot = queueSlots?.[0] ? match.slots[queueSlots[0]] : undefined;
    const firstRole = firstSlot?.position ?? 'ATK';
    match.cornerPass = null;
    match.subPhase = 'CORNER_INTERCEPT';
    match.cornerIntercept = {
        kind: cp.kind, attackingTeam: cp.attackingTeam, takerRole: cp.takerRole, takerSlot: cp.takerSlot,
        takerUserId: cp.takerUserId, chosenPass: passLabel, options: cp.options, targetSlots: cp.targetSlots,
        queueSlots, currentSlot: firstSlot?.slot, currentRole: firstRole, triedOptions: [],
    };
    const taker = resolveSlotByNumberOrPos(match, cp.attackingTeam, cp.takerRole, cp.takerSlot);
    const events = [];
    const isIndirectFk = cp.kind === 'INDIRECT_FK';
    const firstTag = firstSlot?.role5v5 ?? firstRole;
    pushEvent(match, events, isIndirectFk ? `⚡ **${taker.displayName}** plays the **Indirect Free Kick** pass! **${firstTag}** guesses first.` : `🚩 **${taker.displayName}** delivers the corner! **${firstTag}** guesses first.`);
    return { ok: true, events, gifEvent: isIndirectFk ? 'free_kick_cross' : 'corner', phaseChanged: true };
}
export function submitCornerInterceptChoice(match, actorId, guess, now = Date.now()) {
    if (match.status !== 'IN_PROGRESS' || match.subPhase !== 'CORNER_INTERCEPT' || !match.cornerIntercept) {
        return { ok: false, error: 'No corner interception active.', events: [] };
    }
    return resolveSequentialCornerGuess(match, actorId, guess, now);
}
export function forceResolveCornerInterceptTimeout(match, now = Date.now()) {
    if (match.status !== 'IN_PROGRESS' || match.subPhase !== 'CORNER_INTERCEPT' || !match.cornerIntercept) {
        return { ok: false, error: 'No corner interception active.', events: [] };
    }
    const ci = match.cornerIntercept;
    const defendingTeam = oppositeTeam(ci.attackingTeam);
    const activeSlot = resolveSlotByNumberOrPos(match, defendingTeam, ci.currentRole, ci.currentSlot);
    const fallback = ci.options.find((o) => !ci.triedOptions.includes(o)) ?? ci.options[0];
    return resolveSequentialCornerGuess(match, activeSlot.userId, fallback, now);
}
export function forceResolveActivePhaseTimeout(match, now = Date.now()) {
    if (match.status !== 'IN_PROGRESS')
        return { ok: false, error: 'Match not in progress.', events: [] };
    switch (match.subPhase) {
        case 'KICKOFF':
            return submitKickoff(match, getSlot(match, match.kickoffTeam, 'ATK').userId, 'PASS_TO_MID');
        case 'DUEL':
            return forceResolveDuelTimeout(match, now);
        case 'SET_PIECE_CAPTAIN_PICK': {
            const pick = match.captainPick;
            const capId = getTeamCaptain(match, pick.team).userId;
            if (pick.kind === 'FREE_KICK' && !pick.freeKickMode)
                selectFreeKickMode(match, capId, 'DIRECT');
            const fallbackArg = is5v5Match(match) ? `SLOT:${getTeamSlots5v5(match, pick.team)[0].slot}` : 'ATK';
            return pickSetPiecePlayer(match, capId, fallbackArg);
        }
        case 'SHOOTING':
            return submitShotChoice(match, match.shooting.shooterUserId, match.shooting.options[0]);
        case 'SAVING': {
            const sv = match.saving;
            const next = sv.options.find((o) => !sv.triedOptions.includes(o)) ?? sv.options[0];
            return submitSaveAttempt(match, sv.saverUserId, next, now);
        }
        case 'CORNER_PASS':
            return submitCornerPass(match, match.cornerPass.takerUserId, match.cornerPass.options[0]);
        case 'CORNER_INTERCEPT':
            return forceResolveCornerInterceptTimeout(match, now);
        default:
            return { ok: false, error: 'No active phase.', events: [] };
    }
}
