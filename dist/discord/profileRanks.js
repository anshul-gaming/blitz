import { RANK_TIERS, RANK_TRACKS, getChampionsRankPoints, getGlobalRankPoints, resolveRankTier, } from '../engine/rankSystem.js';
import { findAnyBadgeDef, getOrderedUnlockedBadgeIds } from '../engine/hiddenBadges.js';
import { computeUnlockedMilestoneBadgeIds } from '../engine/shopCatalog.js';
export function computeSeasonRankTier(stats) {
    const points = getGlobalRankPoints(stats);
    const tier = resolveRankTier(points, 'global');
    return { ...tier, label: `${tier.emoji} **${tier.name}** (${points})`, points };
}
export function computeTournamentRankTier(stats) {
    const points = getChampionsRankPoints(stats);
    const tier = resolveRankTier(points, 'champions');
    return { ...tier, label: `${tier.emoji} **${tier.name}** (${points})`, points };
}
export function computeSeasonRank(stats) {
    const global = computeSeasonRankTier(stats);
    const champ = computeTournamentRankTier(stats);
    return `${RANK_TRACKS.global.icon} ${RANK_TRACKS.global.name}: ${global.label}\n${RANK_TRACKS.champions.icon} ${RANK_TRACKS.champions.name}: ${champ.label}`;
}
export { RANK_TIERS };
export function computeBadges(stats, extraBadgeIds = []) {
    const unlockedSet = new Set([...extraBadgeIds, ...computeUnlockedMilestoneBadgeIds(stats)]);
    const badges = getOrderedUnlockedBadgeIds(unlockedSet)
        .map((id) => findAnyBadgeDef(id))
        .filter((b) => Boolean(b))
        .map((b) => `${b.emoji} ${b.label}`);
    if (badges.length === 0) {
        return ['🌱 Debutant'];
    }
    return badges;
}
