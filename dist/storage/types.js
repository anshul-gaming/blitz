import { computeMatchMvp } from '../engine/matchStats.js';
export const GLOBAL_SCOPE_ID = '__global__';
export function toGlobalScope(_guildId) {
    return GLOBAL_SCOPE_ID;
}
export function normalizeTournamentName(raw) {
    const name = raw.trim().replace(/\s+/g, ' ');
    return { key: name.toLowerCase(), name };
}
export const ALL_BOT_PERMISSIONS = [
    'coins',
    'shop',
    'gifs',
    'images',
    'blacklist',
    'community',
    'moderation',
    'fillbots',
    'limit',
    'gift',
];
export function normalizeBotPermissions(raw) {
    let arr = [];
    if (Array.isArray(raw))
        arr = raw;
    else if (typeof raw === 'string') {
        try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed))
                arr = parsed;
        }
        catch { /* ignore invalid json */ }
    }
    const allowed = new Set();
    for (const v of arr) {
        if (typeof v === 'string' && ALL_BOT_PERMISSIONS.includes(v)) {
            allowed.add(v);
        }
    }
    return ALL_BOT_PERMISSIONS.filter((p) => allowed.has(p));
}
export const METRIC_COLUMNS = {
    impact: 'impact_points',
    rank_points: 'rank_points',
    tournament_rank_points: 'tournament_rank_points',
    matches_played: 'matches_played',
    goals: 'goals',
    assists: 'assists',
    saves: 'saves',
    wins: 'wins',
    interceptions: 'interceptions',
    tackles_won: 'tackles_won',
    mvps: 'mvps',
    tournament_goals: 'tournament_goals',
    tournament_assists: 'tournament_assists',
    tournament_saves: 'tournament_saves',
};
export function computeMvpUserId(match, _winnerTeam) {
    return computeMatchMvp(match)?.stats.userId ?? null;
}
