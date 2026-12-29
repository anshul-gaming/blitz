import { pushEvent } from './matchUtils.js';
export function getAggregateScores(match) {
    if (!match.twoLeg)
        return null;
    return {
        1: match.twoLeg.leg1Score[1] + match.teams[1].score,
        2: match.twoLeg.leg1Score[2] + match.teams[2].score,
    };
}
export function getTwoLegWinnerTeam(match) {
    if (match.shootout?.winnerTeam)
        return match.shootout.winnerTeam;
    const agg = getAggregateScores(match);
    if (!agg)
        return null;
    return agg[1] > agg[2] ? 1 : agg[2] > agg[1] ? 2 : null;
}
export function attachSecondLegTie(match, params) {
    if (match.status !== 'LOBBY' && match.status !== 'READY') {
        return { ok: false, error: 'Cannot link a 2-legged tie after kickoff.', events: [] };
    }
    const flip = Boolean(params.flipHomeAway);
    const leg1Score = flip
        ? { 1: params.leg1Team2Score, 2: params.leg1Team1Score }
        : { 1: params.leg1Team1Score, 2: params.leg1Team2Score };
    const leg1TeamNames = flip
        ? { 1: params.leg1Team2Name, 2: params.leg1Team1Name }
        : { 1: params.leg1Team1Name, 2: params.leg1Team2Name };
    match.mode = 'Knockout';
    match.matchType = 'Tournament';
    if (params.tournamentName) {
        match.tournamentKind = 'official';
        match.tournamentName = params.tournamentName;
    }
    else if (!match.tournamentKind || match.tournamentKind === 'casual') {
        match.tournamentKind = 'official';
    }
    match.twoLeg = {
        leg1MatchId: params.leg1MatchId,
        leg1Score,
        leg1TeamNames,
        flipHomeAway: flip,
    };
    if (params.applyTeamNames !== false) {
        if (leg1TeamNames[1].trim())
            match.teams[1].name = leg1TeamNames[1].trim().slice(0, 32);
        if (leg1TeamNames[2].trim())
            match.teams[2].name = leg1TeamNames[2].trim().slice(0, 32);
    }
    return {
        ok: true,
        events: [
            `🔁 Linked **2nd Leg Knockout** to Leg 1 (\`${params.leg1MatchId}\`) — Leg 1 score: **${match.teams[1].name} ${leg1Score[1]} - ${leg1Score[2]} ${match.teams[2].name}**. Tied aggregate at 90' goes straight to Penalties!`,
        ],
    };
}
export function resolveTwoLegFulltimeOrShootout(match, events, now, actionGifEvent, startPenaltyShootoutFn) {
    const agg = getAggregateScores(match);
    if (agg[1] === agg[2]) {
        const headline = `🥅 **90' Aggregate Tie (${agg[1]}-${agg[2]} Agg | Leg 2: ${match.teams[1].score}-${match.teams[2].score})!** Best-of-5 **Penalty Shootout** will begin!`;
        return startPenaltyShootoutFn(match, events, headline, actionGifEvent);
    }
    match.status = 'FINISHED';
    match.subPhase = null;
    match.duel = null;
    match.finishedAt = now;
    const winner = agg[1] > agg[2] ? 1 : 2;
    pushEvent(match, events, `🏁 **Full Time (90' • 2nd Leg)** • Leg 2: **${match.teams[1].name} ${match.teams[1].score} - ${match.teams[2].score} ${match.teams[2].name}**\n🏆 **${match.teams[winner].name}** wins **${agg[1]}-${agg[2]}** on Aggregate!`);
    return { ok: true, events, gifEvent: actionGifEvent ?? 'fulltime', triggeredFulltime: true, phaseChanged: true };
}
export function formatTwoLegBannerLine(match) {
    const agg = getAggregateScores(match);
    if (!agg || !match.twoLeg)
        return null;
    const l1 = match.twoLeg.leg1Score[1];
    const l2 = match.twoLeg.leg1Score[2];
    return `🔁 **2nd Leg** *(Leg 1: ${l1}-${l2})* • **Aggregate: ${match.teams[1].name} ${agg[1]} - ${agg[2]} ${match.teams[2].name}**`;
}
