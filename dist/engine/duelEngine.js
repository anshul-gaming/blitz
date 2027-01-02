import { recordPlayerAfk } from './afkTimeoutHelper.js';
import { formatShortClockMinute } from './clock.js';
import { oppositeTeam } from './constants.js';
import { DUEL_CONFIG, SHOT_TRIGGER_MAP, formatFacingGuessNote, getPossessionOptionIds, getSuccessTransition, resolvePossessionForfeitTimeout, resolveTakeoverDuelKind, validateFacingChoices } from './duelTables.js';
import { FIVE_V_FIVE_OPTION_META } from './fiveVfiveTables.js';
import { apply5v5SpecialOutcome, format5v5OptionDefs, get5v5DuelPossessionIds, is5v5Match, resolve5v5DuelTransitionSlots, } from './fiveVfiveEngine.js';
import { DUEL_ROLES, OPTION_META, enterShooting, finalizeTurnProgress, pushEvent, resolveSlotByNumberOrPos, toOptionDefs, transitionToDuel, } from './matchUtils.js';
export function getDuelOptionSet(match) {
    const duel = match.duel;
    if (!duel)
        throw new Error('No active duel.');
    const defendingTeam = oppositeTeam(duel.possessingTeam);
    const defOut = duel.facingRole === 'DEF' && match.teams[defendingTeam].defReturningTurns > 0;
    const effectiveFacingRole = defOut ? 'MID' : duel.facingRole;
    const possessionSlot = resolveSlotByNumberOrPos(match, duel.possessingTeam, duel.possessionRole, duel.possessionSlot);
    const effectiveFacingSlot = resolveSlotByNumberOrPos(match, defendingTeam, effectiveFacingRole, defOut ? undefined : duel.facingSlot);
    const cfg = DUEL_CONFIG[duel.kind];
    if (is5v5Match(match)) {
        const posIds = get5v5DuelPossessionIds(match);
        const facingIds = cfg.allowTackle && !effectiveFacingSlot.warningCard ? [...posIds, 'TACKLE'] : [...posIds];
        return {
            zone: cfg.zone,
            possessionOptions: format5v5OptionDefs(posIds),
            facingOptions: format5v5OptionDefs(facingIds),
            facingMaxGuesses: posIds.length >= 5 ? 2 : 1,
            possessionSlot,
            effectiveFacingRole,
            effectiveFacingSlot,
            isEmergencyCover: defOut,
        };
    }
    const posIds = getPossessionOptionIds(duel);
    const facingIds = cfg.allowTackle && !effectiveFacingSlot.warningCard ? [...posIds, 'TACKLE'] : [...posIds];
    return {
        zone: cfg.zone,
        possessionOptions: toOptionDefs(posIds),
        facingOptions: toOptionDefs(facingIds),
        facingMaxGuesses: 1,
        possessionSlot,
        effectiveFacingRole,
        effectiveFacingSlot,
        isEmergencyCover: defOut,
    };
}
export function submitDuelChoice(match, actorId, side, optionIdOrIds, now = Date.now()) {
    if (match.status !== 'IN_PROGRESS' || match.subPhase !== 'DUEL' || !match.duel) {
        return { ok: false, error: 'No active duel.', events: [] };
    }
    const duel = match.duel;
    const optSet = getDuelOptionSet(match);
    const posSlot = optSet.possessionSlot;
    const facSlot = optSet.effectiveFacingSlot;
    if (side === 'POSSESSION') {
        const optionId = Array.isArray(optionIdOrIds) ? optionIdOrIds[0] : optionIdOrIds;
        if (actorId !== posSlot.userId)
            return { ok: false, error: `Menu is for **${posSlot.displayName}** only.`, events: [] };
        if (duel.possessionChoice)
            return { ok: false, error: 'Your choice is already locked in and cannot be changed.', events: [] };
        if (!optionId || !optSet.possessionOptions.some((o) => o.id === optionId))
            return { ok: false, error: 'Invalid option.', events: [] };
        duel.possessionChoice = optionId;
    }
    else {
        if (actorId !== facSlot.userId)
            return { ok: false, error: `Menu is for **${facSlot.displayName}** only.`, events: [] };
        if (duel.facingChoice)
            return { ok: false, error: 'Your choice is already locked in and cannot be changed.', events: [] };
        const checked = validateFacingChoices(optionIdOrIds, optSet.facingOptions.map((o) => o.id), optSet.facingMaxGuesses);
        if (!checked.ok)
            return { ok: false, error: checked.error, events: [] };
        duel.facingChoices = checked.choices;
        duel.facingChoice = checked.choices[0];
    }
    if (!duel.possessionChoice || !duel.facingChoice)
        return { ok: true, events: [], phaseChanged: false };
    return resolveDuel(match, optSet, posSlot, facSlot, now);
}
export function forceResolveDuelTimeout(match, now = Date.now()) {
    if (match.status !== 'IN_PROGRESS' || match.subPhase !== 'DUEL' || !match.duel) {
        return { ok: false, error: 'No active duel.', events: [] };
    }
    const duel = match.duel;
    const optSet = getDuelOptionSet(match);
    if (!duel.possessionChoice) {
        const carrierTeam = duel.possessingTeam;
        const carrierId = optSet.possessionSlot.userId;
        const res = resolvePossessionForfeitTimeout(match, optSet.zone, optSet.possessionSlot, optSet.effectiveFacingSlot, optSet.effectiveFacingRole, optSet.isEmergencyCover, now);
        if (res.ok)
            recordPlayerAfk(match, carrierTeam, carrierId, res.events);
        return res;
    }
    const defTeam = oppositeTeam(duel.possessingTeam);
    const facUserId = optSet.effectiveFacingSlot.userId;
    const markerAfkForfeit = !duel.facingChoice && !(duel.facingChoices && duel.facingChoices.length > 0);
    const res = resolveDuel(match, optSet, optSet.possessionSlot, optSet.effectiveFacingSlot, now, markerAfkForfeit);
    if (res.ok && markerAfkForfeit)
        recordPlayerAfk(match, defTeam, facUserId, res.events);
    return res;
}
function resolveDuel(match, optSet, posSlot, facSlot, now, markerAfkForfeit = false) {
    const duel = match.duel;
    const posChoice = duel.possessionChoice;
    const facChoices = markerAfkForfeit ? [] : duel.facingChoices?.length ? duel.facingChoices : [duel.facingChoice];
    const facMeta = is5v5Match(match) ? FIVE_V_FIVE_OPTION_META : OPTION_META;
    const posLabel = OPTION_META[posChoice]?.label ?? FIVE_V_FIVE_OPTION_META[posChoice]?.label ?? posChoice;
    const possTeam = duel.possessingTeam;
    const defTeam = oppositeTeam(possTeam);
    match.possessionTurns ??= { 1: 0, 2: 0 };
    match.possessionTurns[possTeam] += 1;
    const min = formatShortClockMinute(match);
    const guessNote = markerAfkForfeit ? '' : formatFacingGuessNote(facChoices, facSlot.displayName, posChoice, facMeta);
    const numericMin = Number.parseInt(min, 10) || 0;
    const events = [];
    if (facChoices.includes('TACKLE')) {
        if (posChoice === 'DRIBBLE' || posChoice === 'KEEP' || posChoice === 'STEAM_THROUGH' || posChoice === 'HOLD_BALL') {
            match.stats[facSlot.userId].tacklesWon += 1;
            match.stats[facSlot.userId].possessionWon += 1;
            match.stats[posSlot.userId].possessionLost += 1;
            match.lastPasserUserId = null;
            match.lastPasserTeam = null;
            const nextKind = resolveTakeoverDuelKind(duel.kind, optSet.zone === 'DEFENSIVE' ? 'MIDFIELD' : optSet.zone, optSet.effectiveFacingRole, optSet.isEmergencyCover);
            const keepPosAsFacing = posSlot.position === DUEL_ROLES[nextKind].fac;
            transitionToDuel(match, nextKind, defTeam, null, facSlot.slot, keepPosAsFacing ? posSlot.slot : undefined);
            pushEvent(match, events, `🦶 (${min}) **${facSlot.displayName}** tackles **${posSlot.displayName}**!`);
            return { ...finalizeTurnProgress(match, events, now, null, null, 'tackle_win'), actorUserId: facSlot.userId };
        }
        facSlot.warningCard = true;
        match.stats[facSlot.userId].foulsCommitted += 1;
        match.stats[posSlot.userId].foulsEarned += 1;
        (match.timeline ??= []).push({
            minute: numericMin,
            minuteLabel: min,
            kind: 'CARD',
            team: facSlot.team,
            userId: facSlot.userId,
            displayName: facSlot.displayName,
        });
        const setPiece = optSet.zone === 'ATTACKING' ? 'PENALTY' : 'FREE_KICK';
        if (setPiece === 'PENALTY')
            match.stats[posSlot.userId].penaltiesWon += 1;
        match.duel = null;
        match.lastPasserUserId = null;
        match.lastPasserTeam = null;
        match.teams[1].defReturningTurns = 0;
        match.teams[2].defReturningTurns = 0;
        match.subPhase = 'SET_PIECE_CAPTAIN_PICK';
        match.captainPick = { kind: setPiece, team: possTeam, reason: `Foul by ${facSlot.displayName}` };
        pushEvent(match, events, `🟨 (${min}) **${facSlot.displayName}** Warning Card! **${setPiece === 'PENALTY' ? 'PENALTY' : 'FREE KICK'}** to ${match.teams[possTeam].name}!`);
        return { ok: true, events, gifEvent: 'foul_card', actorUserId: facSlot.userId, phaseChanged: true };
    }
    if (facChoices.includes(posChoice)) {
        match.stats[facSlot.userId].interceptions += 1;
        match.stats[facSlot.userId].possessionWon += 1;
        match.stats[posSlot.userId].possessionLost += 1;
        match.lastPasserUserId = null;
        match.lastPasserTeam = null;
        let skipDec = null;
        let nextKind;
        if ((duel.kind === 'DEF_ATTACKING_VS_DEF' && posChoice === 'LONG_SHOT') || (duel.kind === 'DEF_THROUGH_VS_DEF' && posChoice === 'FIRST_TIME_SHOT')) {
            match.teams[possTeam].defReturningTurns = 2;
            skipDec = possTeam;
            nextKind = optSet.isEmergencyCover ? 'MID_DEFENSE_RECOVERY' : 'DEF_VS_ATK';
        }
        else if (optSet.isEmergencyCover || (optSet.effectiveFacingRole === 'MID' && optSet.zone === 'DEFENSIVE')) {
            nextKind = 'MID_DEFENSE_RECOVERY';
        }
        else if (duel.kind === 'DEF_VS_DEF') {
            nextKind = 'DEF_ATTACKING_VS_DEF';
        }
        else if (optSet.effectiveFacingRole === 'DEF') {
            nextKind = 'DEF_VS_ATK';
        }
        else if (optSet.effectiveFacingRole === 'MID') {
            nextKind = 'MID_VS_MID';
        }
        else {
            nextKind = 'ATK_VS_DEF';
        }
        transitionToDuel(match, nextKind, defTeam, null, facSlot.slot);
        pushEvent(match, events, `🧱 (${min}) **${facSlot.displayName}** intercepts **${posLabel}**!${skipDec ? ' (DEF 2t return)' : ''}`);
        return { ...finalizeTurnProgress(match, events, now, null, skipDec, 'interception'), actorUserId: facSlot.userId };
    }
    const special5v5 = is5v5Match(match)
        ? apply5v5SpecialOutcome(match, posSlot, facSlot, posChoice, now)
        : null;
    if (special5v5) {
        if (!markerAfkForfeit)
            return special5v5;
        const forfeitMsg = `⏰ (${min}) **${facSlot.displayName}** was AFK — forfeited defense!`;
        return { ...special5v5, events: [forfeitMsg, ...special5v5.events], gifEvent: 'possession_forfeited_def' };
    }
    const shotTrigger = SHOT_TRIGGER_MAP[duel.kind]?.[posChoice];
    if (shotTrigger) {
        if (shotTrigger.isDribble)
            match.stats[posSlot.userId].successfulDribbles += 1;
        if (posChoice === 'WHIP_CROSS') {
            match.stats[posSlot.userId].passesCompleted += 1;
            match.lastPasserUserId = posSlot.userId;
            match.lastPasserTeam = possTeam;
        }
        const targetSlot = shotTrigger.role === posSlot.position ? posSlot.slot : undefined;
        enterShooting(match, shotTrigger.ctx, possTeam, shotTrigger.role, targetSlot);
        const shooterName = resolveSlotByNumberOrPos(match, possTeam, shotTrigger.role, targetSlot).displayName;
        const shotText = posChoice === 'WHIP_CROSS'
            ? `🎯 (${min}) **${posSlot.displayName}** whips a cross to **${shooterName}**!${guessNote}`
            : posChoice === 'FIRST_TIME_SHOT'
                ? `⚡ (${min}) **${posSlot.displayName}** winds up a **First Time Shot**!${guessNote}`
                : posChoice === 'DRIBBLE'
                    ? `⚡ (${min}) **${posSlot.displayName}** dribbles past cleanly!${guessNote}`
                    : `🎯 (${min}) **${posSlot.displayName}** lines up a **${posLabel}**!${guessNote}`;
        if (markerAfkForfeit)
            pushEvent(match, events, `⏰ (${min}) **${facSlot.displayName}** was AFK — forfeited defense!`);
        pushEvent(match, events, shotText);
        const gifEvent = markerAfkForfeit
            ? 'possession_forfeited_def'
            : posChoice === 'WHIP_CROSS'
                ? 'whip_cross'
                : posChoice === 'DRIBBLE'
                    ? 'dribble'
                    : undefined;
        return { ok: true, events, gifEvent, actorUserId: posSlot.userId, phaseChanged: true };
    }
    const tr = getSuccessTransition(duel.kind, posChoice, possTeam, defTeam);
    if (tr.isDribble)
        match.stats[posSlot.userId].successfulDribbles += 1;
    if (tr.passCredit) {
        match.stats[posSlot.userId].passesCompleted += 1;
        match.lastPasserUserId = posSlot.userId;
        match.lastPasserTeam = possTeam;
    }
    else if (tr.gifEvent.startsWith('pass') || tr.gifEvent === 'long_pass_to_atk' || tr.gifEvent === 'through_pass_to_def') {
        match.stats[posSlot.userId].passesCompleted += 1;
    }
    const nextTeam = tr.nextTeam ?? possTeam;
    const { posSlotNum, facSlotNum } = resolve5v5DuelTransitionSlots(match, tr.nextKind, nextTeam, posSlot, posChoice);
    transitionToDuel(match, tr.nextKind, nextTeam, tr.keepUpgrade ?? null, posSlotNum, facSlotNum);
    if (markerAfkForfeit)
        pushEvent(match, events, `⏰ (${min}) **${facSlot.displayName}** was AFK — forfeited defense!`);
    pushEvent(match, events, `⚡ (${min}) **${posSlot.displayName}** ${tr.note}${guessNote}`);
    const outcomeGif = markerAfkForfeit ? 'possession_forfeited_def' : tr.gifEvent;
    return { ...finalizeTurnProgress(match, events, now, null, null, outcomeGif), actorUserId: posSlot.userId };
}
