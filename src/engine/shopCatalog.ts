import type { CareerStatsRow } from '../storage/types.js';
import type { ShopCatalogItem } from '../types/economy.js';

export const BFC_EMOJI = '<:bfc_coin:1587195666386518410>';
export const BSC_EMOJI = BFC_EMOJI;
export const TOKEN_EMOJI = '<:bf_token:1586412180306137252>';
export const ATK_EMOJI = '<:bf_atk:1586679887534760018>';
export const MID_EMOJI = '<:bf_mid:1586679892768989308>';
export const DEF_EMOJI = '<:bf_def:1586679899165433951>';
export const GOAL_EMOJI = '<:bf_goal:1586679909517099069>';
export const ASSIST_EMOJI = '<:bf_assist:1586679914067923036>';
export const CORRECT_EMOJI = '<:bf_correct:1587504608002183228>';
export const WRONG_EMOJI = '<:bf_wrong:1587504610699116598>';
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
  { id: 'owner', label: 'Owner', emoji: '<:bf_owner:1586412201806135398>', category: 'staff' },
  { id: 'co_owner', label: 'Co Owner', emoji: '<:bf_co_owner:1586412186543194262>', category: 'staff' },
  { id: 'developer', label: 'Developer', emoji: '<:bf_developer:1586412189198065755>', category: 'staff' },
  { id: 'admin', label: 'Admin', emoji: '<:bf_admin:1586412150841417738>', category: 'staff' },
  { id: 'beta_tester', label: 'Beta Tester', emoji: '<:bf_beta_tester:1586412169480634523>', category: 'staff' },
  { id: 'blitz_artist', label: 'Blitz Artist', emoji: '<:bf_blitz_artist:1586412183497998396>', category: 'staff' },
  { id: 's1_winner', label: 'Season 1 Winner', emoji: '<:bf_s1_winner:1587195668966015179>', category: 'staff' },
  { id: 'goals_100', label: '100 Goals', emoji: '<:bf_goals_100:1586412191928811583>', category: 'milestone' },
  { id: 'goals_300', label: '300 Goals', emoji: '<:bf_goals_300:1586412194998784173>', category: 'milestone' },
  { id: 'goals_600', label: '600 Goals', emoji: '<:bf_goals_600:1586412197855109231>', category: 'milestone' },
  { id: 'assists_100', label: '100 Assists', emoji: '<:bf_assists_100:1586412160060362772>', category: 'milestone' },
  { id: 'assists_300', label: '300 Assists', emoji: '<:bf_assists_300:1586412163436646400>', category: 'milestone' },
  { id: 'assists_600', label: '600 Assists', emoji: '<:bf_assists_600:1586412166461001739>', category: 'milestone' },
  { id: 'poss_200', label: '200 Possession Won', emoji: '<:bf_poss_200:1586412204838756457>', category: 'milestone' },
  { id: 'poss_500', label: '500 Possession Won', emoji: '<:bf_poss_500:1586412215521640449>', category: 'milestone' },
  { id: 'poss_800', label: '800 Possession Won', emoji: '<:bf_poss_800:1586412222123606118>', category: 'milestone' },
  { id: 'saves_300', label: '300 Saves', emoji: '<:bf_saves_300:1586412229413179392>', category: 'milestone' },
  { id: 'veteran_100', label: '100 Matches', emoji: '<:bf_veteran_100:1586412238032347156>', category: 'milestone' },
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
