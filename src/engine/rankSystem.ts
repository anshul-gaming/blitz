import type { CareerStatsRow } from '../storage/types.js';

export type RankTrackId = 'global' | 'champions';

export interface RankTierDef {
  id: 'bronze' | 'silver' | 'pro' | 'platinum' | 'diamond' | 'elite' | 'champion' | 'legend';
  name: string;
  minPoints: number;
  emoji: string;
  rewardBsc: number;
  palette: readonly [string, string];
  accent: string;
}

export type SeasonRankId = RankTierDef['id'];

interface TierMeta {
  id: SeasonRankId;
  name: string;
  globalMin: number;
  championsMin: number;
  emoji: string;
  rewardBsc: number;
  palette: readonly [string, string];
  accent: string;
}

const TIER_CATALOG: readonly TierMeta[] = [
  { id: 'legend', name: 'Legend', globalMin: 1500, championsMin: 550, emoji: '<:bf_rank_legend:1586836705481326692>', rewardBsc: 50000, palette: ['#047857', '#064e3b'], accent: '#34d399' },
  { id: 'champion', name: 'Champion', globalMin: 1250, championsMin: 400, emoji: '<:bf_rank_champion:1586836702800908460>', rewardBsc: 32000, palette: ['#dc2626', '#7f1d1d'], accent: '#f87171' },
  { id: 'elite', name: 'Elite', globalMin: 1000, championsMin: 275, emoji: '<:bf_rank_elite:1586837947896828054>', rewardBsc: 20000, palette: ['#9333ea', '#4c1d95'], accent: '#c084fc' },
  { id: 'diamond', name: 'Diamond', globalMin: 700, championsMin: 175, emoji: '<:bf_rank_diamond:1586836697235193988>', rewardBsc: 12500, palette: ['#2563eb', '#1e3a8a'], accent: '#60a5fa' },
  { id: 'platinum', name: 'Platinum', globalMin: 500, championsMin: 100, emoji: '<:bf_rank_platinum:1586836694681002244>', rewardBsc: 8000, palette: ['#0d9488', '#134e4a'], accent: '#2dd4bf' },
  { id: 'pro', name: 'Pro', globalMin: 300, championsMin: 50, emoji: '<:bf_rank_pro:1586836691887591504>', rewardBsc: 4500, palette: ['#d97706', '#78350f'], accent: '#fbbf24' },
  { id: 'silver', name: 'Silver', globalMin: 200, championsMin: 20, emoji: '<:bf_rank_silver:1586836689131671562>', rewardBsc: 2000, palette: ['#64748b', '#334155'], accent: '#cbd5e1' },
  { id: 'bronze', name: 'Bronze', globalMin: 0, championsMin: 0, emoji: '<:bf_rank_bronze:1586836685696798830>', rewardBsc: 0, palette: ['#9a5a3a', '#432818'], accent: '#fb923c' },
] as const;

function buildTrackTiers(track: RankTrackId): RankTierDef[] {
  return TIER_CATALOG.map((m) => ({
    id: m.id,
    name: m.name,
    minPoints: track === 'champions' ? m.championsMin : m.globalMin,
    emoji: m.emoji,
    rewardBsc: m.rewardBsc,
    palette: m.palette,
    accent: m.accent,
  }));
}

/** Global Division (All Matches: 0 -> 200 -> 300 -> 500 -> 700 -> 1000 -> 1250 -> 1500). */
export const GLOBAL_RANK_TIERS: readonly RankTierDef[] = buildTrackTiers('global');
export const GLOBAL_RANK_TIERS_ASC: readonly RankTierDef[] = [...GLOBAL_RANK_TIERS].reverse();

/** Champions Division (Official Tournaments: 0 -> 20 -> 50 -> 100 -> 175 -> 275 -> 400 -> 550). */
export const CHAMPIONS_RANK_TIERS: readonly RankTierDef[] = buildTrackTiers('champions');
export const CHAMPIONS_RANK_TIERS_ASC: readonly RankTierDef[] = [...CHAMPIONS_RANK_TIERS].reverse();

export const RANK_TIERS = GLOBAL_RANK_TIERS;
export const RANK_TIERS_ASC = GLOBAL_RANK_TIERS_ASC;

export const RANK_TRACKS: Record<RankTrackId, { id: RankTrackId; name: string; subtitle: string; icon: string }> = {
  global: { id: 'global', name: 'Global Division', subtitle: 'All Matches', icon: '🌐' },
  champions: { id: 'champions', name: 'Champions Division', subtitle: 'Official Tournaments', icon: '🏆' },
};

export function getTiersForTrack(track: RankTrackId): readonly RankTierDef[] {
  return track === 'champions' ? CHAMPIONS_RANK_TIERS : GLOBAL_RANK_TIERS;
}

export function getAscendingTiersForTrack(track: RankTrackId): readonly RankTierDef[] {
  return track === 'champions' ? CHAMPIONS_RANK_TIERS_ASC : GLOBAL_RANK_TIERS_ASC;
}

export function getTierById(id: string, track: RankTrackId = 'global'): RankTierDef {
  const list = getTiersForTrack(track);
  return list.find((t) => t.id === id) ?? list[list.length - 1]!;
}

/**
 * Convert single-match Impact Points into Rank Points delta:
 * scaled = impactPoints / 10, rounded half-away-from-zero (and normalized away from -0).
 * Examples: 68 -> +7 (6.8), 64 -> +6 (6.4 < 6.5), -9.8 -> -1 (-0.98), -4.9 -> 0 (-0.49).
 */
export function computeMatchRankDelta(impactPoints: number): number {
  const scaled = impactPoints / 10;
  const rounded = Math.sign(scaled) * Math.round(Math.abs(scaled));
  return rounded === 0 ? 0 : rounded;
}

export function getGlobalRankPoints(stats?: CareerStatsRow | null): number {
  if (!stats) return 0;
  if (typeof stats.rankPoints === 'number' && Number.isFinite(stats.rankPoints)) {
    return Math.max(0, Math.trunc(stats.rankPoints));
  }
  return Math.max(0, computeMatchRankDelta(stats.impactPoints));
}

export function getChampionsRankPoints(stats?: CareerStatsRow | null): number {
  if (!stats) return 0;
  if (typeof stats.tournamentRankPoints === 'number' && Number.isFinite(stats.tournamentRankPoints)) {
    return Math.max(0, Math.trunc(stats.tournamentRankPoints));
  }
  return 0;
}

export function resolveRankTier(points: number, track: RankTrackId = 'global'): RankTierDef {
  const safePts = Math.max(0, Math.trunc(points));
  const list = getTiersForTrack(track);
  return list.find((t) => safePts >= t.minPoints) ?? list[list.length - 1]!;
}

export function getHighestRankTier(globalPts: number, championsPts: number): RankTierDef {
  const gTier = resolveRankTier(globalPts, 'global');
  const cTier = resolveRankTier(championsPts, 'champions');
  const gIdx = GLOBAL_RANK_TIERS_ASC.findIndex((t) => t.id === gTier.id);
  const cIdx = CHAMPIONS_RANK_TIERS_ASC.findIndex((t) => t.id === cTier.id);
  return cIdx > gIdx ? cTier : gTier;
}

export interface RankRewardGrantItem {
  track: RankTrackId;
  tierId: SeasonRankId;
  tierName: string;
  rewardBsc: number;
}

export function computeUnlockableRankRewards(
  globalPts: number,
  championsPts: number,
  claimed: ReadonlyArray<{ track: string; tierId: string }>,
): RankRewardGrantItem[] {
  const claimedSet = new Set(claimed.map((c) => `${c.track}:${c.tierId}`));
  const grants: RankRewardGrantItem[] = [];
  const trackPts: Record<RankTrackId, number> = { global: globalPts, champions: championsPts };

  for (const track of ['global', 'champions'] as const) {
    const pts = trackPts[track];
    for (const tier of getAscendingTiersForTrack(track)) {
      if (tier.rewardBsc <= 0 || pts < tier.minPoints) continue;
      if (claimedSet.has(`${track}:${tier.id}`)) continue;
      grants.push({ track, tierId: tier.id, tierName: tier.name, rewardBsc: tier.rewardBsc });
    }
  }
  return grants;
}
