/** Descending list of tiers for fast rank lookup. */
export const RANK_TIERS = [
    { id: 'legend', name: 'Legend', minPoints: 550, emoji: '<:bs_rank_legend:1586836705481326692>', rewardBsc: 50000, palette: ['#047857', '#064e3b'], accent: '#34d399' },
    { id: 'champion', name: 'Champion', minPoints: 400, emoji: '<:bs_rank_champion:1586836702800908460>', rewardBsc: 32000, palette: ['#dc2626', '#7f1d1d'], accent: '#f87171' },
    { id: 'elite', name: 'Elite', minPoints: 275, emoji: '<:bs_rank_elite:1586837947896828054>', rewardBsc: 20000, palette: ['#9333ea', '#4c1d95'], accent: '#c084fc' },
    { id: 'diamond', name: 'Diamond', minPoints: 175, emoji: '<:bs_rank_diamond:1586836697235193988>', rewardBsc: 12500, palette: ['#2563eb', '#1e3a8a'], accent: '#60a5fa' },
    { id: 'platinum', name: 'Platinum', minPoints: 100, emoji: '<:bs_rank_platinum:1586836694681002244>', rewardBsc: 8000, palette: ['#0d9488', '#134e4a'], accent: '#2dd4bf' },
    { id: 'pro', name: 'Pro', minPoints: 50, emoji: '<:bs_rank_pro:1586836691887591504>', rewardBsc: 4500, palette: ['#d97706', '#78350f'], accent: '#fbbf24' },
    { id: 'silver', name: 'Silver', minPoints: 20, emoji: '<:bs_rank_silver:1586836689131671562>', rewardBsc: 2000, palette: ['#64748b', '#334155'], accent: '#cbd5e1' },
    { id: 'bronze', name: 'Bronze', minPoints: 0, emoji: '<:bs_rank_bronze:1586836685696798830>', rewardBsc: 0, palette: ['#9a5a3a', '#432818'], accent: '#fb923c' },
];
/** Ascending list of tiers for the slanted season ladder card (left-to-right). */
export const RANK_TIERS_ASC = [...RANK_TIERS].reverse();
export const RANK_TRACKS = {
    global: { id: 'global', name: 'Global Division', subtitle: 'All Matches', icon: '🌐' },
    champions: { id: 'champions', name: 'Champions Division', subtitle: 'Official Tournaments', icon: '🏆' },
};
/**
 * Convert single-match Impact Points into Rank Points delta:
 * scaled = impactPoints / 10, rounded half-away-from-zero (and normalized away from -0).
 * Examples: 68 -> +7 (6.8), 64 -> +6 (6.4 < 6.5), -9.8 -> -1 (-0.98), -4.9 -> 0 (-0.49).
 */
export function computeMatchRankDelta(impactPoints) {
    const scaled = impactPoints / 10;
    const rounded = Math.sign(scaled) * Math.round(Math.abs(scaled));
    return rounded === 0 ? 0 : rounded;
}
export function getGlobalRankPoints(stats) {
    if (!stats)
        return 0;
    if (typeof stats.rankPoints === 'number' && Number.isFinite(stats.rankPoints)) {
        return Math.max(0, Math.trunc(stats.rankPoints));
    }
    return Math.max(0, computeMatchRankDelta(stats.impactPoints));
}
export function getChampionsRankPoints(stats) {
    if (!stats)
        return 0;
    if (typeof stats.tournamentRankPoints === 'number' && Number.isFinite(stats.tournamentRankPoints)) {
        return Math.max(0, Math.trunc(stats.tournamentRankPoints));
    }
    return 0;
}
export function resolveRankTier(points) {
    const safePts = Math.max(0, Math.trunc(points));
    return RANK_TIERS.find((t) => safePts >= t.minPoints) ?? RANK_TIERS[RANK_TIERS.length - 1];
}
export function getHighestRankTier(globalPts, championsPts) {
    const gTier = resolveRankTier(globalPts);
    const cTier = resolveRankTier(championsPts);
    const gIdx = RANK_TIERS_ASC.findIndex((t) => t.id === gTier.id);
    const cIdx = RANK_TIERS_ASC.findIndex((t) => t.id === cTier.id);
    return cIdx > gIdx ? cTier : gTier;
}
export function computeUnlockableRankRewards(globalPts, championsPts, claimed) {
    const claimedSet = new Set(claimed.map((c) => `${c.track}:${c.tierId}`));
    const grants = [];
    const trackPts = { global: globalPts, champions: championsPts };
    for (const track of ['global', 'champions']) {
        const pts = trackPts[track];
        for (const tier of RANK_TIERS_ASC) {
            if (tier.rewardBsc <= 0 || pts < tier.minPoints)
                continue;
            if (claimedSet.has(`${track}:${tier.id}`))
                continue;
            grants.push({ track, tierId: tier.id, tierName: tier.name, rewardBsc: tier.rewardBsc });
        }
    }
    return grants;
}
