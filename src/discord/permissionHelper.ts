import { ALL_BOT_PERMISSIONS, normalizeBotPermissions, type BotPermission, type IMatchStore } from '../storage/types.js';

export type BotAccessKey =
  | 'econ_shop'
  | 'gif_manager'
  | 'blacklist'
  | 'full_admin'
  | 'coins'
  | 'shop'
  | 'images'
  | 'community'
  | 'moderation'
  | 'fillbots'
  | 'limit'
  | 'gift';

export interface AccessPresetMeta {
  label: string;
  permissions: readonly BotPermission[];
  summary: string;
}

export const PERMISSION_LABELS: Record<BotPermission, string> = {
  coins: 'Coins (/econadmin balance)',
  shop: 'Shop (/shopadmin avatars/banners)',
  gifs: 'GIFs (/gif)',
  images: 'Images (/image)',
  blacklist: 'Blacklist (/econadmin blacklist)',
  community: 'Community (/profileadmin, /badgeadmin, /questadmin, /predictadmin, /voteadmin, /lock feature)',
  moderation: 'Moderation (/lock mode/give_limit, Yeet, CH, Kick)',
  fillbots: 'Fillbots (/botadmin fillbots)',
  limit: 'Give Limit Control (/lock feature give_limit)',
  gift: 'Gift Rewards (/giftcoins, /giftavatar)',
};

export const ACCESS_PRESETS: Record<BotAccessKey, AccessPresetMeta> = {
  econ_shop: {
    label: 'Economy & Shop (Coins + Avatars/Banners)',
    permissions: ['coins', 'shop'],
    summary: 'Mint/edit coins & tokens + add/remove coin shop avatars & banners',
  },
  gif_manager: {
    label: 'GIF Manager (/gif Only)',
    permissions: ['gifs'],
    summary: 'Change, remove & reset match interaction GIFs',
  },
  blacklist: {
    label: 'Blacklist Manager (/econadmin blacklist)',
    permissions: ['blacklist'],
    summary: 'Add, remove & view blacklisted users',
  },
  full_admin: {
    label: 'Full Admin (All Except Owner Controls)',
    permissions: ALL_BOT_PERMISSIONS,
    summary: 'All delegated powers except Bot Owner hierarchy & data reset',
  },
  coins: {
    label: 'Coins Only (/econadmin balance)',
    permissions: ['coins'],
    summary: 'Add, remove, or set player BFC cash & tokens',
  },
  shop: {
    label: 'Shop Only (Avatars & Banners)',
    permissions: ['shop'],
    summary: 'Add, remove, or clear coin shop avatars & banners',
  },
  images: {
    label: 'Image Manager (/image Only)',
    permissions: ['images'],
    summary: 'Replace or reset bot lobby, stadium & card images',
  },
  community: {
    label: 'Community & Staff (Badges/Quests/Vote/Profile)',
    permissions: ['community'],
    summary: 'Manage badges, quests, predictions, /lock feature (vote/fantasy) & presets',
  },
  moderation: {
    label: 'Moderation (Limits/Modes/Yeet/CH/Kick/Fillbots)',
    permissions: ['moderation', 'fillbots', 'limit'],
    summary: 'Use /lock mode, toggle give limit, force-manage lobbies & fillbots',
  },
  fillbots: {
    label: 'Fillbots Only (/botadmin fillbots)',
    permissions: ['fillbots'],
    summary: 'Fill open lobby slots with practice bots',
  },
  limit: {
    label: 'Give Limit Only (/lock feature give_limit)',
    permissions: ['limit'],
    summary: 'Toggle /give 30k transfer limit ON, Test Mode, or Unlimited',
  },
  gift: {
    label: 'Gift Rewards (/giftcoins, /giftavatar)',
    permissions: ['gift'],
    summary: 'Gift BFC coins, tokens & shop/custom avatars to players',
  },
};

export const BOT_ACCESS_CHOICES: ReadonlyArray<{ name: string; value: BotAccessKey }> = (
  Object.entries(ACCESS_PRESETS) as Array<[BotAccessKey, AccessPresetMeta]>
).map(([value, meta]) => ({ name: meta.label, value }));

/** Return true if userId belongs to the configured Bot Owner set. */
export function isBotOwner(userId: string, ownerIds: Set<string>): boolean {
  return ownerIds.has(userId);
}

/** Check whether a user is a Bot Owner or holds a specific delegated permission. */
export async function hasBotPermission(
  guildId: string,
  userId: string,
  required: BotPermission,
  store: IMatchStore,
  ownerIds: Set<string>,
): Promise<boolean> {
  if (ownerIds.has(userId)) return true;
  const perms = await store.getUserPermissions(guildId, userId);
  return perms.includes(required);
}

/** Check whether a user is a Bot Owner or holds any permission from the given list. */
export async function hasAnyBotPermission(
  guildId: string,
  userId: string,
  requiredAny: readonly BotPermission[],
  store: IMatchStore,
  ownerIds: Set<string>,
): Promise<boolean> {
  if (ownerIds.has(userId)) return true;
  const perms = await store.getUserPermissions(guildId, userId);
  return requiredAny.some((p) => perms.includes(p));
}

/** Check whether a user is a Bot Owner or holds at least one delegated staff permission. */
export async function hasAnyBotStaffAccess(
  guildId: string,
  userId: string,
  store: IMatchStore,
  ownerIds: Set<string>,
): Promise<boolean> {
  if (ownerIds.has(userId)) return true;
  const perms = await store.getUserPermissions(guildId, userId);
  return perms.length > 0;
}

/** Map a normalized set of permissions to a readable hierarchy tier title. */
export function resolveRoleTitle(perms: readonly BotPermission[]): string {
  const norm = normalizeBotPermissions(perms);
  if (norm.length === ALL_BOT_PERMISSIONS.length) return '🛡️ Full Admin';
  const nonBl = norm.filter((p) => p !== 'blacklist');
  if (nonBl.length === 2 && nonBl.includes('coins') && nonBl.includes('shop')) return '💰 Economy & Shop Manager';
  if (nonBl.length === 1 && nonBl[0] === 'gifs') return '🎞️ GIF Manager';
  if (norm.length === 1) {
    const single: Record<BotPermission, string> = {
      coins: '🪙 Coin Manager',
      shop: '🛒 Shop Manager',
      gifs: '🎞️ GIF Manager',
      images: '🖼️ Image Manager',
      blacklist: '🚫 Blacklist Manager',
      community: '🏅 Community Admin',
      moderation: '⚖️ Moderator',
      fillbots: '🤖 Fillbots Staff',
      limit: '🚦 Limit Manager',
      gift: '🎁 Gift Manager',
    };
    return single[norm[0]!];
  }
  return '⚙️ Custom Staff';
}

/** Format permission keys as concise Discord inline tags. */
export function formatPermissionTags(perms: readonly BotPermission[]): string {
  const short: Record<BotPermission, string> = {
    coins: 'Coins',
    shop: 'Shop',
    gifs: 'GIFs',
    images: 'Images',
    blacklist: 'Blacklist',
    community: 'Community',
    moderation: 'Moderation',
    fillbots: 'Fillbots',
    limit: 'Limit',
    gift: 'Gift',
  };
  return normalizeBotPermissions(perms)
    .map((p) => `\`${short[p]}\``)
    .join(', ');
}

/** Grant a preset or granular access key to a user, merging unless replace=true. */
export async function grantBotAccess(
  guildId: string,
  userId: string,
  accessKey: BotAccessKey,
  actorId: string,
  store: IMatchStore,
  replace = false,
): Promise<BotPermission[]> {
  const preset = ACCESS_PRESETS[accessKey];
  const current = replace ? [] : await store.getUserPermissions(guildId, userId);
  const next = normalizeBotPermissions([...current, ...preset.permissions]);
  await store.setUserPermissions(guildId, userId, next, actorId);
  return next;
}

/** Revoke a specific access key or all delegated permissions from a user. */
export async function revokeBotAccess(
  guildId: string,
  userId: string,
  accessKey: BotAccessKey | 'all',
  actorId: string,
  store: IMatchStore,
): Promise<{ hadAny: boolean; remaining: BotPermission[] }> {
  const current = await store.getUserPermissions(guildId, userId);
  if (current.length === 0) return { hadAny: false, remaining: [] };
  if (accessKey === 'all') {
    await store.setUserPermissions(guildId, userId, [], actorId);
    return { hadAny: true, remaining: [] };
  }
  const toRemove = new Set(ACCESS_PRESETS[accessKey].permissions);
  const remaining = current.filter((p) => !toRemove.has(p));
  await store.setUserPermissions(guildId, userId, remaining, actorId);
  return { hadAny: current.length !== remaining.length, remaining };
}
