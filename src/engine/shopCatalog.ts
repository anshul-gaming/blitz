import type { CareerStatsRow } from '../storage/types.js';
import type { CardTierId, ShopCatalogItem } from '../types/economy.js';

export const BSC_EMOJI = '<:bsc_coin:1586781491692830943>';
export const TOKEN_EMOJI = '<:bs_token:1586412180306137252>';
export const ATK_EMOJI = '<:bs_atk:1586679887534760018>';
export const MID_EMOJI = '<:bs_mid:1586679892768989308>';
export const DEF_EMOJI = '<:bs_def:1586679899165433951>';
export const GOAL_EMOJI = '<:bs_goal:1586679909517099069>';
export const ASSIST_EMOJI = '<:bs_assist:1586679914067923036>';
export const DAILY_REWARD_BSC = 1500;
export const WEEKLY_REWARD_BSC = 7500;
export const MONTHLY_REWARD_BSC = 25000;

export function normalizeShopItemKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

export const SHOP_CATALOG: readonly ShopCatalogItem[] = [
  {
    kind: 'celeb',
    key: 'goal_celeb',
    name: 'Goal Celebration',
    priceBsc: 150000,
    description: 'Displays a custom GIF whenever you score a goal.',
  },
  {
    kind: 'hattrick_celeb',
    key: 'hattrick_celeb',
    name: 'Hattrick Celebration',
    priceBsc: 200000,
    description: 'Displays a special GIF when you hit a hat-trick (3 goals).',
  },
  {
    kind: 'save_celeb',
    key: 'save_celeb',
    name: 'Save Celebration',
    priceBsc: 150000,
    description: 'Displays a custom GIF whenever you make a save.',
  },
];

export interface BadgeDef {
  id: string;
  label: string;
  emoji: string;
  category: 'staff' | 'milestone';
}

export const BADGE_DEFS: readonly BadgeDef[] = [
  { id: 'owner', label: 'Owner', emoji: '<:bs_owner:1586412201806135398>', category: 'staff' },
  { id: 'co_owner', label: 'Co Owner', emoji: '<:bs_co_owner:1586412186543194262>', category: 'staff' },
  { id: 'developer', label: 'Developer', emoji: '<:bs_developer:1586412189198065755>', category: 'staff' },
  { id: 'admin', label: 'Admin', emoji: '<:bs_admin:1586412150841417738>', category: 'staff' },
  { id: 'beta_tester', label: 'Beta Tester', emoji: '<:bs_beta_tester:1586412169480634523>', category: 'staff' },
  { id: 'blitz_artist', label: 'Blitz Artist', emoji: '<:bs_blitz_artist:1586412183497998396>', category: 'staff' },
  { id: 's1_winner', label: 'Season 1 Winner', emoji: '<:bs_s1_winner:1586412225055162398>', category: 'staff' },
  { id: 'goals_100', label: '100 Goals', emoji: '<:bs_goals_100:1586412191928811583>', category: 'milestone' },
  { id: 'goals_300', label: '300 Goals', emoji: '<:bs_goals_300:1586412194998784173>', category: 'milestone' },
  { id: 'goals_600', label: '600 Goals', emoji: '<:bs_goals_600:1586412197855109231>', category: 'milestone' },
  { id: 'assists_100', label: '100 Assists', emoji: '<:bs_assists_100:1586412160060362772>', category: 'milestone' },
  { id: 'assists_300', label: '300 Assists', emoji: '<:bs_assists_300:1586412163436646400>', category: 'milestone' },
  { id: 'assists_600', label: '600 Assists', emoji: '<:bs_assists_600:1586412166461001739>', category: 'milestone' },
  { id: 'poss_200', label: '200 Possession Won', emoji: '<:bs_poss_200:1586412204838756457>', category: 'milestone' },
  { id: 'poss_500', label: '500 Possession Won', emoji: '<:bs_poss_500:1586412215521640449>', category: 'milestone' },
  { id: 'poss_800', label: '800 Possession Won', emoji: '<:bs_poss_800:1586412222123606118>', category: 'milestone' },
  { id: 'saves_300', label: '300 Saves', emoji: '<:bs_saves_300:1586412229413179392>', category: 'milestone' },
  { id: 'veteran_100', label: '100 Matches', emoji: '<:bs_veteran_100:1586412238032347156>', category: 'milestone' },
];

export function computeUnlockedMilestoneBadgeIds(stats: CareerStatsRow | null): string[] {
  if (!stats) return [];
  const unlocked: string[] = [];
  if (stats.goals >= 100) unlocked.push('goals_100');
  if (stats.goals >= 300) unlocked.push('goals_300');
  if (stats.goals >= 600) unlocked.push('goals_600');
  if (stats.assists >= 100) unlocked.push('assists_100');
  if (stats.assists >= 300) unlocked.push('assists_300');
  if (stats.assists >= 600) unlocked.push('assists_600');
  if (stats.possessionWon >= 200) unlocked.push('poss_200');
  if (stats.possessionWon >= 500) unlocked.push('poss_500');
  if (stats.possessionWon >= 800) unlocked.push('poss_800');
  if (stats.saves >= 300) unlocked.push('saves_300');
  if (stats.matchesPlayed >= 100) unlocked.push('veteran_100');
  return unlocked;
}

export interface PlayerCardRatings {
  ovr: number;
  tier: CardTierId;
  pos: string;
  pac: number;
  sho: number;
  pas: number;
  dri: number;
  def: number;
  phy: number;
}

const clampStat = (v: number) => Math.max(45, Math.min(99, Math.round(v)));

export function computePlayerCardRatings(stats: CareerStatsRow | null): PlayerCardRatings {
  const mp = stats?.matchesPlayed ?? 0;
  // Smooth small sample sizes (prior of 6 matches) so 1 match cannot inflate stats straight to 99
  const denom = mp + 6;
  const s = stats;
  const gPer = (s?.goals ?? 0) / denom;
  const aPer = (s?.assists ?? 0) / denom;
  const svPer = (s?.saves ?? 0) / denom;
  const driPer = (s?.successfulDribbles ?? 0) / denom;
  const passPer = (s?.passesCompleted ?? 0) / denom;
  const defPer = ((s?.interceptions ?? 0) + (s?.tacklesWon ?? 0)) / denom;
  const pwPer = (s?.possessionWon ?? 0) / denom;
  const winRate = (s?.wins ?? 0) / denom;

  const pac = clampStat(60 + driPer * 11 + winRate * 12);
  const sho = clampStat(58 + gPer * 24 + ((s?.shotsTaken ?? 0) / denom) * 5);
  const pas = clampStat(59 + aPer * 20 + passPer * 8);
  const dri = clampStat(60 + driPer * 14 + aPer * 6);
  const def = clampStat(55 + defPer * 18 + svPer * 12);
  const phy = clampStat(59 + pwPer * 9 + Math.min(18, mp * 0.15));

  const ovr = clampStat((pac + sho + pas + dri + def + phy) / 6 + Math.min(6, (s?.mvps ?? 0) * 0.35));
  const tier: CardTierId =
    ovr >= 93 ? 'TOTY' : ovr >= 89 ? 'ICON' : ovr >= 85 ? 'HERO' : ovr >= 80 ? 'TOTW' : ovr >= 75 ? 'GOLD' : ovr >= 65 ? 'SILVER' : 'BRONZE';

  const pos = svPer >= gPer && svPer >= aPer && mp > 0 && svPer >= 0.4 ? 'GK' : def > sho && def > pas ? 'DEF' : aPer >= gPer && pas > sho ? 'MID' : 'FW';

  return { ovr, tier, pos, pac, sho, pas, dri, def, phy };
}
