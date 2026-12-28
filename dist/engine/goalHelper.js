import { formatShortClockMinute, turnToMinute } from './clock.js';
import { CORNER_PASS_BY_ROLE, oppositeTeam } from './constants.js';
import { enterShooting, finalizeTurnProgress, getSlot, pushEvent, resolveSlotByNumberOrPos, transitionToDuel, } from './matchUtils.js';
import { formatCasualShotSummary, isTournamentMatch } from './matchVisibility.js';
export function resolveGoalScored(match, shooter, shotName, events, now, isPenalty) {
    const scoringTeam = shooter.team;
    match.teams[scoringTeam].score += 1;
    match.stats[shooter.userId].goals += 1;
    if (isPenalty)
        match.stats[shooter.userId].penaltyGoals += 1;
    let assistId = null;
    let assistName;
    if (match.lastPasserTeam === scoringTeam && match.lastPasserUserId && match.lastPasserUserId !== shooter.userId) {
        assistId = match.lastPasserUserId;
        const assistStat = match.stats[assistId];
        if (assistStat)
            assistStat.assists += 1;
        assistName = assistStat?.username;
        for (const sl of Object.values(match.slots)) {
            if (sl?.userId === assistId)
                assistName = sl.displayName;
        }
    }
    (match.timeline ??= []).push({
        minute: turnToMinute(match.turn, match.teamSize),
        minuteLabel: formatShortClockMinute(match),
        kind: isPenalty ? 'PENALTY_GOAL' : 'GOAL',
        team: scoringTeam,
        userId: shooter.userId,
        displayName: shooter.displayName,
        secondaryName: assistName,
        shotName,
    });
    const shotContext = match.saving?.context;
    const gkGuesses = match.saving?.triedOptions ? [...match.saving.triedOptions] : [];
    match.lastPasserUserId = null;
    match.lastPasserTeam = null;
    match.saving = null;
    const summaryLine = !isTournamentMatch(match) && gkGuesses.length > 0
        ? `\n\n${formatCasualShotSummary(shotName, gkGuesses)}`
        : '';
    pushEvent(match, events, `⚽🔥 **GOAL!!** **${shooter.displayName}** (**${shotName}**)\n• ${match.teams[1].name} ${match.teams[1].score}-${match.teams[2].score} ${match.teams[2].name}${summaryLine}`);
    const goalGif = shotContext === 'FREE_KICK'
        ? 'free_kick'
        : shotContext === 'INDIRECT_FK_HEADER'
            ? 'free_kick_header_goal'
            : shotContext === 'PENALTY'
                ? 'penalty'
                : shotContext === 'CORNER_HEADER' || shotContext === 'CROSS_HEADER'
                    ? 'corner_header'
                    : shotContext === 'ATK_TIMED_SHOT'
                        ? 'timed_shot_goal'
                        : shotContext === 'ATK_LONG_SHOT' || shotContext === 'MID_LONG_SHOT' || shotContext === 'DEF_LONG_SHOT' || shotContext === 'DEF_FIRST_TIME_SHOT'
                            ? 'long_shot_goal'
                            : 'goal';
    const progress = finalizeTurnProgress(match, events, now, oppositeTeam(scoringTeam), null, goalGif);
    return {
        ...progress,
        gifEvent: goalGif,
        actorUserId: shooter.userId,
        triggeredGoal: { scoringTeam, scorerId: shooter.userId, assistId, shotName },
    };
}
const NEXT_CORNER_ROLE = {
    ATK: 'MID',
    MID: 'DEF',
    DEF: null,
};
export function resolveSequentialCornerGuess(match, actorId, guess, now) {
    const ci = match.cornerIntercept;
    const defendingTeam = oppositeTeam(ci.attackingTeam);
    const activeRole = ci.currentRole;
    const activeSlot = resolveSlotByNumberOrPos(match, defendingTeam, activeRole, ci.currentSlot);
    const activeRoleTag = activeSlot.role5v5 ?? activeRole;
    if (actorId !== activeSlot.userId) {
        return {
            ok: false,
            error: `Waiting on **${activeSlot.displayName}** (${activeRoleTag}) to guess first.`,
            events: [],
        };
    }
    if (!ci.options.includes(guess) || ci.triedOptions.includes(guess)) {
        return { ok: false, error: 'Pick an untried corner delivery option.', events: [] };
    }
    const events = [];
    const isIndirectFk = ci.kind === 'INDIRECT_FK';
    ci.triedOptions.push(guess);
    if (guess === ci.chosenPass) {
        const taker = resolveSlotByNumberOrPos(match, ci.attackingTeam, ci.takerRole, ci.takerSlot);
        match.stats[activeSlot.userId].interceptions += 1;
        match.stats[activeSlot.userId].possessionWon += 1;
        match.stats[taker.userId].possessionLost += 1;
        match.lastPasserUserId = null;
        match.lastPasserTeam = null;
        match.cornerIntercept = null;
        const posReceiver = isIndirectFk && activeRole !== 'DEF'
            ? getSlot(match, defendingTeam, 'DEF')
            : activeSlot;
        const nextKind = isIndirectFk || activeRole === 'DEF'
            ? 'DEF_VS_ATK'
            : activeRole === 'MID'
                ? 'MID_VS_MID'
                : 'ATK_VS_DEF';
        transitionToDuel(match, nextKind, defendingTeam, null, posReceiver.slot);
        const receiverTag = posReceiver.role5v5 ?? posReceiver.position;
        const clearText = isIndirectFk
            ? posReceiver.slot !== activeSlot.slot
                ? `🧱 **Free Kick Cross Cleared** by **${activeSlot.displayName}** (${activeRoleTag}) — **${posReceiver.displayName}** (${receiverTag}) takes possession!`
                : `🧱 **Free Kick Cross Cleared** by **${activeSlot.displayName}** (${activeRoleTag})!`
            : `🧱 **Corner Intercepted** by **${activeSlot.displayName}** (${activeRoleTag})!`;
        pushEvent(match, events, clearText);
        return {
            ...finalizeTurnProgress(match, events, now, null, null, isIndirectFk ? 'free_kick_cross_cleared' : 'corner_interception'),
            actorUserId: activeSlot.userId,
        };
    }
    if (ci.queueSlots && ci.currentSlot) {
        const idx = ci.queueSlots.indexOf(ci.currentSlot);
        const nextSlotNum = idx >= 0 ? ci.queueSlots[idx + 1] : undefined;
        const nextSlot = nextSlotNum ? match.slots[nextSlotNum] : undefined;
        if (nextSlot) {
            ci.currentSlot = nextSlot.slot;
            ci.currentRole = nextSlot.position;
            const nextTag = nextSlot.role5v5 ?? nextSlot.position;
            pushEvent(match, events, `❌ **${activeSlot.displayName}** (${activeRoleTag}) missed **${guess}** → **${nextTag}** guesses next!`);
            return { ok: true, events, phaseChanged: false };
        }
    }
    else {
        const nextRole = NEXT_CORNER_ROLE[activeRole];
        if (nextRole) {
            ci.currentRole = nextRole;
            pushEvent(match, events, `❌ **${activeSlot.displayName}** (${activeRoleTag}) missed **${guess}** → **${nextRole}** guesses next!`);
            return { ok: true, events, phaseChanged: false };
        }
    }
    // All 3 missed -> Receiver attempts Header Shot!
    const targetSlotNum = ci.targetSlots?.[ci.chosenPass];
    const receiverRole = targetSlotNum && match.slots[targetSlotNum]
        ? match.slots[targetSlotNum].position
        : (CORNER_PASS_BY_ROLE[ci.takerRole].find((o) => o.label === ci.chosenPass)?.receiver ?? 'ATK');
    const taker = resolveSlotByNumberOrPos(match, ci.attackingTeam, ci.takerRole, ci.takerSlot);
    const receiver = resolveSlotByNumberOrPos(match, ci.attackingTeam, receiverRole, targetSlotNum);
    match.stats[taker.userId].passesCompleted += 1;
    match.lastPasserUserId = taker.userId;
    match.lastPasserTeam = ci.attackingTeam;
    match.cornerIntercept = null;
    enterShooting(match, isIndirectFk ? 'INDIRECT_FK_HEADER' : 'CORNER_HEADER', ci.attackingTeam, receiver.position, receiver.slot);
    pushEvent(match, events, isIndirectFk
        ? `🎯 **${receiver.displayName}** meets **${taker.displayName}**'s free kick pass for a **Header**!`
        : `🎯 **${receiver.displayName}** rises for a **Header**!`);
    return { ok: true, events, gifEvent: isIndirectFk ? 'free_kick_cross' : 'corner_crossed', actorUserId: receiver.userId, phaseChanged: true };
}
