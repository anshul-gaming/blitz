export const MAX_MATCH_IMPACT_POINTS = 100;
/**
 * Exact LeagueMaster Blitz Impact Points formula, capped at 100 per match:
 * FP = min(100, 20*G + 5.2*A + 0.4*ST + 5*SD + 5*P + 5.2*PW - 4.8*PL - 5*F + 5*FE + 5.4*S)
 */
export function calculateImpactPoints(s) {
    const fp = 20 * (s.goals || 0) +
        5.2 * (s.assists || 0) +
        0.4 * (s.shotsTaken || 0) +
        5.0 * (s.successfulDribbles || 0) +
        5.0 * (s.passesCompleted || 0) +
        5.2 * (s.possessionWon || 0) -
        4.8 * (s.possessionLost || 0) -
        5.0 * (s.foulsCommitted || 0) +
        5.0 * (s.foulsEarned || 0) +
        5.4 * (s.saves || 0);
    return Math.min(MAX_MATCH_IMPACT_POINTS, Math.round(fp * 100) / 100);
}
/** Single-match rating on LeagueMaster's 1.0–10.0 scale. */
export function calculateMatchRating(impactPoints) {
    return Math.max(1.0, Math.round((6.0 + Math.min(4.0, impactPoints / 25)) * 10) / 10);
}
/** Career average rating matching LeagueMaster's Blitz Profile service. */
export function calculateAverageRating(totalImpact, gamesPlayed) {
    if (gamesPlayed <= 0)
        return '7.0';
    return Math.max(1.0, Math.round((6.0 + Math.min(4.0, totalImpact / gamesPlayed / 25)) * 10) / 10).toFixed(1);
}
export function getMatchWinnerTeam(match) {
    if (match.shootout?.winnerTeam)
        return match.shootout.winnerTeam;
    const s1 = match.teams[1].score;
    const s2 = match.teams[2].score;
    return s1 > s2 ? 1 : s2 > s1 ? 2 : null;
}
export function getParticipatingPlayerStats(match) {
    const participantIds = new Set(match.subbedOutUserIds ?? []);
    for (const sl of Object.values(match.slots)) {
        if (sl?.userId)
            participantIds.add(sl.userId);
    }
    return participantIds.size > 0
        ? Object.values(match.stats).filter((s) => participantIds.has(s.userId))
        : Object.values(match.stats);
}
export function pruneNonSlotStats(match) {
    const activeIds = new Set(match.subbedOutUserIds ?? []);
    for (const sl of Object.values(match.slots)) {
        if (sl?.userId)
            activeIds.add(sl.userId);
    }
    for (const uid of Object.keys(match.stats)) {
        if (!activeIds.has(uid))
            delete match.stats[uid];
    }
}
export function buildMatchPlayerReportEntries(match) {
    const winnerTeam = getMatchWinnerTeam(match);
    return getParticipatingPlayerStats(match)
        .map((stats) => {
        const impactPoints = calculateImpactPoints(stats);
        return { stats, impactPoints, rating: calculateMatchRating(impactPoints) };
    })
        .sort((a, b) => {
        if (b.impactPoints !== a.impactPoints)
            return b.impactPoints - a.impactPoints;
        const winDiff = (winnerTeam === b.stats.team ? 1 : 0) - (winnerTeam === a.stats.team ? 1 : 0);
        if (winDiff !== 0)
            return winDiff;
        if (b.stats.goals !== a.stats.goals)
            return b.stats.goals - a.stats.goals;
        if (b.stats.assists !== a.stats.assists)
            return b.stats.assists - a.stats.assists;
        if (b.stats.saves !== a.stats.saves)
            return b.stats.saves - a.stats.saves;
        return b.stats.passesCompleted - a.stats.passesCompleted;
    });
}
export function computeMatchMvp(match) {
    return buildMatchPlayerReportEntries(match)[0] ?? null;
}
export function formatRawBlitzStatsBlock(entries) {
    const ordered = entries
        .slice()
        .sort((a, b) => (a.stats.team !== b.stats.team ? a.stats.team - b.stats.team : b.impactPoints - a.impactPoints));
    const lines = ordered.map(({ stats: s }) => `${s.userId} ${s.goals} ${s.assists} ${s.shotsTaken} ${s.successfulDribbles} ${s.passesCompleted} ${s.possessionWon} ${s.possessionLost} ${s.foulsCommitted} ${s.foulsEarned} ${s.saves}`);
    return ['```text', 'Raw statistics for the match :', 'USERID G A ST SD P PW PL F FE S', '-------------------------------', ...lines, '```'].join('\n');
}
export function formatMatchReportStamp(epochMs) {
    const d = new Date(epochMs);
    const pad = (n) => String(n).padStart(2, '0');
    const y = d.getUTCFullYear();
    const m = pad(d.getUTCMonth() + 1);
    const day = pad(d.getUTCDate());
    const hh = pad(d.getUTCHours());
    const mm = pad(d.getUTCMinutes());
    const ss = pad(d.getUTCSeconds());
    return {
        id: `MATCH_${y}${m}${day}_${hh}${mm}${ss}`,
        dateStr: `${day}-${m}-${y} ${hh}:${mm} UTC`,
    };
}
