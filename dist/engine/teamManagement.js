import { SLOT_MAPPING, oppositeTeam } from './constants.js';
import { getNextSlotMeta5v5, getRequiredPlayerCount, is5v5Match } from './fiveVfiveEngine.js';
import { ensureStats, getActorCaptainTeam, getPlayerCount, getSlot, getTeamCaptain, pushEvent, resolveSlotByNumberOrPos, } from './matchUtils.js';
export function resetTeamHalftimeReady(match, teamId) {
    if (match.status !== 'HALFTIME')
        return;
    match.halfTimeReady ??= {};
    match.halfTimeReady[teamId] = getTeamCaptain(match, teamId).userId.startsWith('bot_');
}
export function isUserActiveInCurrentPhase(match, userId) {
    if (match.status === 'IN_PROGRESS') {
        if (match.subPhase === 'KICKOFF' && match.kickoffTeam)
            return getSlot(match, match.kickoffTeam, 'ATK').userId === userId;
        if (match.subPhase === 'DUEL' && match.duel) {
            const defTeam = oppositeTeam(match.duel.possessingTeam);
            const defOut = match.duel.facingRole === 'DEF' && match.teams[defTeam].defReturningTurns > 0;
            const facRole = defOut ? 'MID' : match.duel.facingRole;
            const posSlot = resolveSlotByNumberOrPos(match, match.duel.possessingTeam, match.duel.possessionRole, match.duel.possessionSlot);
            const facSlot = resolveSlotByNumberOrPos(match, defTeam, facRole, defOut ? undefined : match.duel.facingSlot);
            return posSlot.userId === userId || facSlot.userId === userId;
        }
        if (match.subPhase === 'SET_PIECE_CAPTAIN_PICK' && match.captainPick) {
            return getTeamCaptain(match, match.captainPick.team).userId === userId;
        }
        if (match.subPhase === 'SHOOTING' && match.shooting)
            return match.shooting.shooterUserId === userId;
        if (match.subPhase === 'SAVING' && match.saving)
            return match.saving.saverUserId === userId;
        if (match.subPhase === 'CORNER_PASS' && match.cornerPass)
            return match.cornerPass.takerUserId === userId;
        if (match.subPhase === 'CORNER_INTERCEPT' && match.cornerIntercept) {
            const ci = match.cornerIntercept;
            return resolveSlotByNumberOrPos(match, oppositeTeam(ci.attackingTeam), ci.currentRole, ci.currentSlot).userId === userId;
        }
    }
    if (match.status === 'PENALTY_SHOOTOUT' && match.shootout) {
        const so = match.shootout;
        if (so.stage === 'CAPTAIN_PICK')
            return getTeamCaptain(match, so.kickingTeam).userId === userId;
        if (so.stage === 'STRIKER_PICK')
            return so.shooterUserId === userId;
        if (so.stage === 'DEF_PICK')
            return getSlot(match, oppositeTeam(so.kickingTeam), 'DEF').userId === userId;
    }
    return false;
}
export function syncActiveUserIdsAfterRosterChange(match) {
    if (match.duel) {
        if (match.duel.possessionSlot)
            match.duel.possessionSlot = match.slots[match.duel.possessionSlot]?.slot;
        if (match.duel.facingSlot)
            match.duel.facingSlot = match.slots[match.duel.facingSlot]?.slot;
    }
    if (match.shooting) {
        const sl = match.shooting.shooterSlot ? match.slots[match.shooting.shooterSlot] : undefined;
        match.shooting.shooterUserId = (sl ?? getSlot(match, match.shooting.shootingTeam, match.shooting.shooterRole)).userId;
    }
    if (match.saving) {
        const sh = match.saving.shooterSlot ? match.slots[match.saving.shooterSlot] : undefined;
        const sv = match.saving.saverSlot ? match.slots[match.saving.saverSlot] : undefined;
        match.saving.shooterUserId = (sh ?? getSlot(match, match.saving.shootingTeam, match.saving.shooterRole)).userId;
        match.saving.saverUserId = (sv ?? getSlot(match, oppositeTeam(match.saving.shootingTeam), match.saving.saverRole)).userId;
    }
    if (match.cornerPass) {
        const tk = match.cornerPass.takerSlot ? match.slots[match.cornerPass.takerSlot] : undefined;
        match.cornerPass.takerUserId = (tk ?? getSlot(match, match.cornerPass.attackingTeam, match.cornerPass.takerRole)).userId;
    }
    if (match.cornerIntercept) {
        const tk = match.cornerIntercept.takerSlot ? match.slots[match.cornerIntercept.takerSlot] : undefined;
        match.cornerIntercept.takerUserId = (tk ?? getSlot(match, match.cornerIntercept.attackingTeam, match.cornerIntercept.takerRole)).userId;
    }
    if (match.shootout?.shooterRole) {
        const soSl = match.shootout.shooterSlot ? match.slots[match.shootout.shooterSlot] : undefined;
        match.shootout.shooterUserId = (soSl ?? getSlot(match, match.shootout.kickingTeam, match.shootout.shooterRole)).userId;
    }
}
export function swapPlayers(match, actorId, slotA, slotB, isOwner = false) {
    if (match.status === 'IN_PROGRESS') {
        return {
            ok: false,
            error: 'Players cannot change positions mid-game! Swaps are only allowed pre-match or during the 2-minute Half-Time break.',
            events: [],
        };
    }
    const isPreMatch = match.status === 'LOBBY' || match.status === 'READY';
    if (!isPreMatch && match.status !== 'HALFTIME') {
        return { ok: false, error: 'Swaps are only allowed pre-match (Lobby / Ready) or during Half-Time.', events: [] };
    }
    const req = getRequiredPlayerCount(match);
    if (slotA < 1 || slotA > req || slotB < 1 || slotB > req) {
        return { ok: false, error: `Pick valid slots between 1 and ${req}.`, events: [] };
    }
    if (slotA === slotB) {
        return { ok: false, error: 'Select two different player slots to swap.', events: [] };
    }
    const pA = match.slots[slotA];
    const pB = match.slots[slotB];
    if (!pA && !pB)
        return { ok: false, error: 'At least one selected slot must have a player.', events: [] };
    if (!isPreMatch && (!pA || !pB))
        return { ok: false, error: 'At half-time, both slots must be occupied.', events: [] };
    const slotMeta = (sn) => is5v5Match(match)
        ? getNextSlotMeta5v5(match, sn)
        : { ...SLOT_MAPPING[sn], role5v5: undefined };
    const mA = slotMeta(slotA);
    const mB = slotMeta(slotB);
    const isHost = actorId === match.hostId || isOwner;
    const captainTeam = getActorCaptainTeam(match, actorId);
    const sameTeam = mA.team === mB.team;
    if (!isHost && (!captainTeam || !sameTeam || mA.team !== captainTeam)) {
        return { ok: false, error: 'Only the host (any) or a team captain (own team only) can swap.', events: [] };
    }
    if (!sameTeam && !isPreMatch) {
        return { ok: false, error: 'At half-time, inter-team swaps are not allowed.', events: [] };
    }
    const aWasCap = pA ? match.teams[mA.team].captainPosition === mA.position : false;
    const bWasCap = pB ? match.teams[mB.team].captainPosition === mB.position : false;
    if (pB)
        match.slots[slotA] = { ...pB, slot: slotA, team: mA.team, position: mA.position, role5v5: mA.role5v5 };
    else
        delete match.slots[slotA];
    if (pA)
        match.slots[slotB] = { ...pA, slot: slotB, team: mB.team, position: mB.position, role5v5: mB.role5v5 };
    else
        delete match.slots[slotB];
    if (sameTeam) {
        if (aWasCap && !bWasCap)
            match.teams[mA.team].captainPosition = mB.position;
        else if (bWasCap && !aWasCap)
            match.teams[mB.team].captainPosition = mA.position;
    }
    else {
        if (pA)
            ensureStats(match, { id: pA.userId, username: pA.username, displayName: pA.displayName }, mB.team);
        if (pB)
            ensureStats(match, { id: pB.userId, username: pB.username, displayName: pB.displayName }, mA.team);
    }
    syncActiveUserIdsAfterRosterChange(match);
    if (aWasCap || bWasCap || !sameTeam) {
        resetTeamHalftimeReady(match, mA.team);
        resetTeamHalftimeReady(match, mB.team);
    }
    const events = [];
    const label = pA && pB
        ? `🔄 Swapped **${pA.displayName}** ↔ **${pB.displayName}**`
        : pA
            ? `🔄 Moved **${pA.displayName}** (#${slotA} → #${slotB})`
            : `🔄 Moved **${pB.displayName}** (#${slotB} → #${slotA})`;
    pushEvent(match, events, label);
    return { ok: true, events };
}
export function changeCaptain(match, actorId, teamId, position, isOwner = false) {
    if (actorId !== match.hostId && !isOwner)
        return { ok: false, error: 'Host only.', events: [] };
    const req = getRequiredPlayerCount(match);
    if (getPlayerCount(match) < req || match.status === 'LOBBY') {
        return { ok: false, error: `Wait for ${req} players first.`, events: [] };
    }
    const target = getSlot(match, teamId, position);
    match.teams[teamId].captainPosition = position;
    resetTeamHalftimeReady(match, teamId);
    const events = [];
    pushEvent(match, events, `🧢 **${target.displayName}** is now ${match.teams[teamId].name} captain`);
    return { ok: true, events, refreshActivePrompt: match.status === 'HALFTIME' };
}
export function changeHost(match, actorId, target, isServerAdmin = false) {
    if (match.status === 'FINISHED' || match.status === 'YEETED') {
        return { ok: false, error: 'Cannot change host on a completed match.', events: [] };
    }
    if (actorId !== match.hostId && !isServerAdmin) {
        return { ok: false, error: 'Only the current Host or a Bot Admin can run `/ch`.', events: [] };
    }
    if (target.id === match.hostId) {
        return { ok: false, error: `**${target.displayName}** is already the match host.`, events: [] };
    }
    match.hostId = target.id;
    const events = [];
    pushEvent(match, events, `👑 **${target.displayName}** is now the match host!`);
    return { ok: true, events };
}
export function changeTeamName(match, actorId, teamId, rawName, isOwner = false) {
    const name = rawName.trim();
    if (!name || name.length > 32) {
        return { ok: false, error: 'Team name must be 1–32 characters.', events: [] };
    }
    const isHost = actorId === match.hostId || isOwner;
    const captainTeam = getActorCaptainTeam(match, actorId);
    if (!isHost && captainTeam !== teamId) {
        return { ok: false, error: 'Only the host or that team’s captain can rename it.', events: [] };
    }
    match.teams[teamId].name = name;
    const events = [];
    pushEvent(match, events, `🏷️ Team ${teamId} renamed to **${name}**`);
    return { ok: true, events };
}
export { confirmSubstitution, requestSubstitution, substitutePlayer } from './substitutionEngine.js';
