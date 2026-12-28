import { EmbedBuilder, type APIEmbed, type Client } from 'discord.js';
import type { AppConfig } from '../config.js';
import { GIF_EVENT_CHOICES } from '../engine/constants.js';
import { DEFAULT_GIF_URLS } from '../engine/defaultGifs.js';
import type { IMatchStore } from '../storage/types.js';
import type { GifEventKey } from '../types/match.js';
import { resolveHealthyMediaUrl } from './mediaHealth.js';

export function resolveOwnerIds(config: AppConfig, client: Client): Set<string> {
  const ids = new Set<string>();
  for (const part of config.BOT_OWNER_ID.split(',')) {
    const trimmed = part.trim();
    if (trimmed) ids.add(trimmed);
  }
  const owner = client.application?.owner;
  if (owner) {
    if ('members' in owner) {
      for (const memberId of owner.members.keys()) ids.add(memberId);
    } else if ('id' in owner) {
      ids.add(owner.id);
    }
  }
  return ids;
}

export async function canManageBotAssets(
  guildId: string,
  userId: string,
  store: IMatchStore,
  ownerIds: Set<string>,
): Promise<boolean> {
  if (ownerIds.has(userId)) return true;
  return store.isBotAdmin(guildId, userId);
}

const GIF_FALLBACKS: Partial<Record<GifEventKey, GifEventKey>> = {
  kickoff_mid: 'kickoff',
  kickoff_def: 'kickoff',
  keep_hold: 'keep',
  pass_to_atk: 'pass',
  pass_to_mid: 'pass',
  pass_to_def: 'pass',
  long_pass_to_atk: 'pass',
  through_pass: 'pass',
  through_pass_to_def: 'through_pass',
  pass_back: 'pass',
  pass_right: 'pass',
  pass_left: 'pass',
  whip_cross: 'pass_to_atk',
  shot_clear: 'save',
  kicking: 'shot',
  dribble_shot: 'kicking',
  dribble_shot_save: 'save',
  long_shot: 'kicking',
  longshot_save: 'save',
  timed_shot: 'kicking',
  corner_crossed: 'corner',
  corner_header: 'goal',
  corner_cleared: 'save',
  corner_interception: 'interception',
  possession_forfeited_def: 'interception',
  possession_forfeited_atk: 'interception',
  free_kick_taken: 'free_kick',
  free_kick_cross: 'free_kick_taken',
  free_kick_cross_cleared: 'corner_interception',
  free_kick_save: 'save',
  free_kick_header_goal: 'corner_header',
  dribble_shot_corner: 'corner_save',
  corner_save: 'save',
  long_shot_goal: 'goal',
  timed_shot_goal: 'goal',
  penalty_save: 'save',
  shootout_kick: 'penalty',
  shootout_goal: 'goal',
  shootout_save: 'save',
  shootout_left_goal: 'shootout_goal',
  shootout_left_miss: 'shootout_save',
  shootout_centre_goal: 'shootout_goal',
  shootout_centre_miss: 'shootout_save',
  shootout_right_goal: 'shootout_goal',
  shootout_right_miss: 'shootout_save',
};

export const GLOBAL_ASSET_GUILD_ID = '__global__';

export async function listGlobalGifs(store: IMatchStore, guildId: string): Promise<Record<string, string>> {
  const globalGifs = await store.listGifs(GLOBAL_ASSET_GUILD_ID);
  if (guildId === GLOBAL_ASSET_GUILD_ID) return globalGifs;
  return { ...globalGifs, ...(await store.listGifs(guildId)) };
}

export async function saveGlobalGif(store: IMatchStore, guildId: string, eventKey: GifEventKey, url: string, updatedBy: string): Promise<void> {
  await store.setGif(GLOBAL_ASSET_GUILD_ID, eventKey, url, updatedBy);
  if (guildId !== GLOBAL_ASSET_GUILD_ID) await store.deleteGif(guildId, eventKey);
}

export async function removeGlobalGif(store: IMatchStore, guildId: string, eventKey: GifEventKey): Promise<boolean> {
  const removedGlobal = await store.deleteGif(GLOBAL_ASSET_GUILD_ID, eventKey);
  const removedGuild = guildId !== GLOBAL_ASSET_GUILD_ID ? await store.deleteGif(guildId, eventKey) : false;
  return removedGlobal || removedGuild;
}

export async function resolveGifFromStore(
  store: IMatchStore,
  guildId: string,
  key?: GifEventKey,
): Promise<string | null> {
  let cur: GifEventKey | undefined = key;
  const seen = new Set<GifEventKey>();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const guildDirect = await store.getGif(guildId, cur);
    const direct = guildDirect ?? (guildId !== GLOBAL_ASSET_GUILD_ID ? await store.getGif(GLOBAL_ASSET_GUILD_ID, cur) : null);
    if (direct) {
      const normalized = normalizeMediaGifUrl(direct);
      const persistGuild = guildDirect ? guildId : GLOBAL_ASSET_GUILD_ID;
      const healthy = await resolveHealthyMediaUrl(normalized, {
        onPersist: (next) => store.setGif(persistGuild, cur!, next, 'auto-refresh'),
      });
      if (healthy) return healthy;
      const stock = DEFAULT_GIF_URLS[cur];
      if (stock && stock !== normalized) return stock;
    }
    cur = GIF_FALLBACKS[cur];
  }
  return null;
}

export function isValidHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function unwrapDiscordExternalUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    const host = u.hostname.toLowerCase();
    if (!/^images-ext-\d+\.discordapp\.net$/.test(host)) return raw.trim();
    const m = u.pathname.match(/^\/external\/[^/]+\/(https?)\/(.+)$/i);
    if (!m?.[1] || !m?.[2]) return raw.trim();
    return `${m[1].toLowerCase()}://${m[2]}${u.search}`;
  } catch {
    return raw.trim();
  }
}

export function normalizeMediaGifUrl(raw: string): string {
  const unwrapped = unwrapDiscordExternalUrl(raw);
  try {
    const u = new URL(unwrapped);
    const host = u.hostname.toLowerCase();
    if (/^(?:media\d*|c)\.tenor\.com$/.test(host)) {
      u.hostname = host.startsWith('c.') ? 'c.tenor.com' : 'media.tenor.com';
      if (u.pathname.startsWith('/m/')) u.pathname = u.pathname.slice(2);
      u.pathname = u.pathname.replace(
        /^(\/[A-Za-z0-9_-]{6,}?)AAA(?:Po|Ps)(\/[^/]+)\.(?:mp4|webm)$/i,
        '$1AAAAC$2.gif',
      );
      return u.toString();
    }
    if (host === 'i.imgur.com' && u.searchParams.has('noredirect')) {
      u.searchParams.delete('noredirect');
      return u.toString();
    }
    return unwrapped;
  } catch {
    return unwrapped;
  }
}

const PAGE_GIF_HOSTS = new Set([
  'tenor.com', 'www.tenor.com',
  'imgur.com', 'www.imgur.com', 'm.imgur.com',
  'giphy.com', 'www.giphy.com',
]);

function pickMetaImageUrl(html: string): string | null {
  const candidates: string[] = [];
  const metaRe = /<meta\s+[^>]*>/gi;
  for (const tag of html.match(metaRe) ?? []) {
    const key = tag.match(/(?:property|name)=["']([^"']+)["']/i)?.[1]?.toLowerCase();
    const content = tag.match(/content=["']([^"']+)["']/i)?.[1];
    if (content && (key === 'twitter:image' || key === 'og:image' || key === 'og:url')) {
      candidates.push(normalizeMediaGifUrl(content));
    }
  }
  const gifScore = (url: string): number => {
    const low = url.toLowerCase();
    if (!low.includes('.gif')) return 0;
    if (low.includes('aaaad/')) return 4;
    if (low.includes('aaaac/')) return 3;
    if (low.includes('aaaam/')) return 1;
    return 2;
  };
  return candidates.filter((u) => gifScore(u) > 0).sort((a, b) => gifScore(b) - gifScore(a))[0] ?? null;
}

/** Auto-extract direct animated GIF URLs from Tenor/Imgur/Giphy share pages. */
export async function resolveDirectGifUrl(raw: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const clean = normalizeMediaGifUrl(raw);
  if (!isValidHttpUrl(clean)) return clean;
  try {
    const u = new URL(clean);
    const host = u.hostname.toLowerCase();
    if (!PAGE_GIF_HOSTS.has(host)) return clean;
    try {
      const res = await fetchImpl(clean, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(4000) });
      if (res.ok) {
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.startsWith('image/')) return normalizeMediaGifUrl(res.url || clean);
        const extracted = pickMetaImageUrl(await res.text());
        if (extracted && isDirectMediaUrl(extracted)) return extracted;
      }
    } catch { /* fall back to URL pattern inference below */ }
    if (host.includes('giphy.com')) {
      const m = u.pathname.match(/\/gifs\/(?:[a-z0-9-]+-)?([a-z0-9]{10,24})(?:\/|$)/i);
      if (m?.[1]) return `https://media.giphy.com/media/${m[1]}/giphy.gif`;
    }
    if (host.includes('imgur.com')) {
      const m = u.pathname.match(/^\/([a-z0-9]{5,12})$/i);
      if (m?.[1]) return `https://i.imgur.com/${m[1]}.gif`;
    }
    return clean;
  } catch {
    return clean;
  }
}

function isDirectMediaUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    const p = u.pathname.toLowerCase();
    if (p.endsWith('.gif') || p.endsWith('.webp') || p.endsWith('.png') || p.endsWith('.jpg') || p.endsWith('.jpeg')) {
      return true;
    }
    const host = u.hostname.toLowerCase();
    return (
      host === 'cdn.imgchest.com' ||
      host === 'media.tenor.com' ||
      host === 'c.tenor.com' ||
      host === 'i.giphy.com' ||
      host === 'media.giphy.com' ||
      host === 'cdn.discordapp.com' ||
      host === 'media.discordapp.net'
    );
  } catch {
    return false;
  }
}

export interface MutableMessagePayload {
  content?: string;
  embeds?: Array<EmbedBuilder | APIEmbed>;
  [key: string]: unknown;
}

export function attachGifToPayload<T extends MutableMessagePayload>(payload: T, gifUrl: string | null): T {
  if (!gifUrl) return payload;
  const cleanUrl = normalizeMediaGifUrl(gifUrl);

  if (!isDirectMediaUrl(cleanUrl)) {
    const base = payload.content ? `${payload.content} ` : '';
    return { ...payload, content: `${base}[🎞️](${cleanUrl})` };
  }

  const embeds = [...(payload.embeds ?? [])];
  const target = embeds.find((e): e is EmbedBuilder => e instanceof EmbedBuilder && !(e.data.image?.url ?? ''));
  if (target) {
    target.setImage(cleanUrl);
    return { ...payload, embeds };
  }

  embeds.push(new EmbedBuilder().setColor(0x0ea5e9).setImage(cleanUrl));
  return { ...payload, embeds };
}

export function formatGifGroup(gifs: Record<string, string>, keys: readonly GifEventKey[]): string {
  const full = keys
    .map((key) => {
      const label = GIF_EVENT_CHOICES.find((c) => c.value === key)?.name ?? key;
      return `• **${label}** (\`${key}\`): ${gifs[key] ? `[Saved](${gifs[key]})` : '*not set*'}`;
    })
    .join('\n');
  if (full.length <= 1020) return full;
  const compact = keys
    .map((key) => `• \`${key}\`: ${gifs[key] ? `[Saved](${gifs[key]})` : '*not set*'}`)
    .join('\n');
  if (compact.length <= 1020) return compact;
  return keys
    .map((key) => `• **${GIF_EVENT_CHOICES.find((c) => c.value === key)?.name ?? key}** (\`${key}\`): ${gifs[key] ? '✅ Saved' : '*not set*'}`)
    .join('\n')
    .slice(0, 1020);
}
