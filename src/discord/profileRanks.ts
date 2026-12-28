import { findHiddenBadgeDef } from '../engine/hiddenBadges.js';
import { BADGE_DEFS, computeUnlockedMilestoneBadgeIds } from '../engine/shopCatalog.js';
import type { CareerStatsRow } from '../storage/types.js';

const RANK_TIERS = [
  { id: 'legend', name: 'Legend', minScore: 600, label: '<:bs_rank_legend:1586836705481326692> **Legend**' },
  { id: 'champion', name: 'Champion', minScore: 400, label: '<:bs_rank_champion:1586836702800908460> **Champion**' },
  { id: 'elite', name: 'Elite', minScore: 260, label: '<:bs_rank_elite:1586837947896828054> **Elite**' },
  { id: 'diamond', name: 'Diamond', minScore: 160, label: '<:bs_rank_diamond:1586836697235193988> **Diamond**' },
  { id: 'platinum', name: 'Platinum', minScore: 90, label: '<:bs_rank_platinum:1586836694681002244> **Platinum**' },
  { id: 'pro', name: 'Pro', minScore: 45, label: '<:bs_rank_pro:1586836691887591504> **Pro**' },
  { id: 'silver', name: 'Silver', minScore: 20, label: '<:bs_rank_silver:1586836689131671562> **Silver**' },
  { id: 'bronze', name: 'Bronze', minScore: 0, label: '<:bs_rank_bronze:1586836685696798830> **Bronze**' },
] as const;

export type SeasonRankId = (typeof RANK_TIERS)[number]['id'];

export function computeSeasonRankTier(stats: CareerStatsRow) {
  const rankScore = stats.wins * 3 + stats.draws + stats.goals + stats.mvps * 4 + Math.floor(stats.saves / 2);
  return RANK_TIERS.find((tier) => rankScore >= tier.minScore) ?? RANK_TIERS[RANK_TIERS.length - 1]!;
}

export function computeSeasonRank(stats: CareerStatsRow): string {
  return computeSeasonRankTier(stats).label;
}

export function computeBadges(stats: CareerStatsRow, extraBadgeIds: string[] = []): string[] {
  const ids = [...new Set([...extraBadgeIds, ...computeUnlockedMilestoneBadgeIds(stats)])];
  const badges = ids
    .map((id) => BADGE_DEFS.find((b) => b.id === id) ?? findHiddenBadgeDef(id))
    .flatMap((b) => (b ? [`${b.emoji} ${b.label}`] : []));

  if (badges.length === 0) {
    return ['🌱 Debutant'];
  }
  return badges;
}
