import fs from 'node:fs';
import path from 'node:path';
import { AttachmentBuilder, EmbedBuilder } from 'discord.js';
import { DEFAULT_GIF_URLS } from '../engine/defaultGifs.js';
import type { IMatchStore } from '../storage/types.js';
import type { BotImageKey, GameMode, MatchState, MatchType } from '../types/match.js';
import { GLOBAL_ASSET_GUILD_ID, resolveGifFromStore } from './gifHelper.js';
import { resolveHealthyMediaUrl } from './mediaHealth.js';

export interface BotImageSpec {
  key: BotImageKey;
  label: string;
  description: string;
  defaultFolder: 'modes' | 'match' | 'ranks';
  defaultFile: string;
}

interface StadiumImageMeta {
  key: BotImageKey;
  label: string;
  cityLabel: string;
  defaultFile: string;
  needles: readonly string[];
}

const STADIUM_IMAGE_META: readonly StadiumImageMeta[] = [
  { key: 'stadium_venue', label: 'Wembley Stadium (/start)', cityLabel: 'London', defaultFile: 'stadium_england.jpg', needles: ['wembley'] },
  { key: 'stadium_bernabeu', label: 'Santiago Bernabeu (/start)', cityLabel: 'Madrid', defaultFile: 'stadium_bernabeu.jpg', needles: ['bernabeu'] },
  { key: 'stadium_camp_nou', label: 'Camp Nou (/start)', cityLabel: 'Barcelona', defaultFile: 'stadium_camp_nou.jpg', needles: ['camp nou'] },
  { key: 'stadium_san_siro', label: 'San Siro (/start)', cityLabel: 'Milan', defaultFile: 'stadium_san_siro.jpg', needles: ['san siro'] },
  { key: 'stadium_juventus', label: 'Allianz Stadium Turin (/start)', cityLabel: 'Turin', defaultFile: 'stadium_juventus.jpg', needles: ['allianz stadium', 'juventus', 'turin'] },
  { key: 'stadium_allianz', label: 'Allianz Arena Munich (/start)', cityLabel: 'Munich', defaultFile: 'stadium_allianz.jpg', needles: ['allianz arena', 'allianz', 'munich'] },
  { key: 'stadium_anfield', label: 'Anfield Stadium (/start)', cityLabel: 'Liverpool', defaultFile: 'stadium_anfield.jpg', needles: ['anfield'] },
  { key: 'stadium_dortmund', label: 'Signal Iduna Park (/start)', cityLabel: 'Dortmund', defaultFile: 'stadium_dortmund.jpg', needles: ['signal iduna', 'dortmund'] },
  { key: 'stadium_paris', label: 'Parc des Princes (/start)', cityLabel: 'Paris', defaultFile: 'stadium_paris.jpg', needles: ['parc des princes', 'paris'] },
  { key: 'stadium_old_trafford', label: 'Old Trafford (/start)', cityLabel: 'Manchester', defaultFile: 'stadium_old_trafford.jpg', needles: ['old trafford'] },
  { key: 'stadium_etihad', label: 'Etihad Stadium (/start)', cityLabel: 'Manchester', defaultFile: 'stadium_etihad.jpg', needles: ['etihad'] },
  { key: 'stadium_emirates', label: 'Emirates Stadium (/start)', cityLabel: 'London', defaultFile: 'stadium_emirates.jpg', needles: ['emirates'] },
  { key: 'stadium_stamford_bridge', label: 'Stamford Bridge (/start)', cityLabel: 'London', defaultFile: 'stadium_stamford_bridge.jpg', needles: ['stamford bridge'] },
  { key: 'stadium_tottenham', label: 'Tottenham Hotspur Stadium (/start)', cityLabel: 'London', defaultFile: 'stadium_tottenham.jpg', needles: ['tottenham'] },
  { key: 'stadium_metropolitano', label: 'Metropolitano Stadium (/start)', cityLabel: 'Madrid', defaultFile: 'stadium_metropolitano.jpg', needles: ['metropolitano'] },
  { key: 'stadium_olimpico', label: 'Stadio Olimpico (/start)', cityLabel: 'Rome', defaultFile: 'stadium_olimpico.jpg', needles: ['olimpico'] },
  { key: 'stadium_johan_cruyff', label: 'Johan Cruyff Arena (/start)', cityLabel: 'Amsterdam', defaultFile: 'stadium_johan_cruyff.jpg', needles: ['cruyff'] },
  { key: 'stadium_luz', label: 'Estádio da Luz (/start)', cityLabel: 'Lisbon', defaultFile: 'stadium_luz.jpg', needles: ['da luz', 'estadio da luz'] },
];

const STADIUM_IMAGE_SPECS: readonly BotImageSpec[] = STADIUM_IMAGE_META.map((s) => ({
  key: s.key,
  label: s.label,
  description: `${s.label.replace(' (/start)', '')} (${s.cityLabel}) venue card on /start.`,
  defaultFolder: 'match',
  defaultFile: s.defaultFile,
}));

export const BOT_IMAGE_SPECS: readonly BotImageSpec[] = [
  {
    key: 'classic_lobby',
    label: 'Classic Lobby Image',
    description: 'Big image shown in Classic lobbies (/create, /join, /lineup).',
    defaultFolder: 'modes',
    defaultFile: 'classic_start.jpg',
  },
  {
    key: 'knockout_lobby',
    label: 'Knockout Lobby Image',
    description: 'Big image shown in Knockout lobbies (/create, /join, /lineup).',
    defaultFolder: 'modes',
    defaultFile: 'knockout_start.jpg',
  },
  {
    key: 'tournament_lobby',
    label: 'Tournament Lobby Image',
    description: 'Big image shown in Tournament lobbies (/create, /join, /lineup).',
    defaultFolder: 'modes',
    defaultFile: 'knockout_start.jpg',
  },
  ...STADIUM_IMAGE_SPECS,
  {
    key: 'kickoff_base',
    label: 'Kickoff Lineup Image (/start)',
    description: 'Main "Kick Off!" image on /start with Team 1 vs Team 2 lineups & 0:0.',
    defaultFolder: 'match',
    defaultFile: 'kickoff_stadium_base.png',
  },
  {
    key: 'vs_cover',
    label: 'Duel VS Card Background',
    description: 'Optional background behind both player avatars during turn duels.',
    defaultFolder: 'match',
    defaultFile: 'vs_match.png',
  },
  {
    key: 'scoreboard_cover',
    label: 'Modern Live Scoreboard Backdrop',
    description: 'Background behind Modern Live Scoreboard & Full Lineup cards.',
    defaultFolder: 'match',
    defaultFile: 'scoreboard_default.png',
  },
  {
    key: 'legacy_scoreboard_cover',
    label: 'Legacy Match Scoreboard Backdrop',
    description: 'Background behind Legacy Design scoreboard cards (MATCH sidebar).',
    defaultFolder: 'match',
    defaultFile: 'legacy_scoreboard_default.png',
  },
  {
    key: 'halftime_cover',
    label: 'Half-Time Break Card Backdrop',
    description: 'Background behind Half-Time (45\') scoreboard cards (Modern & Legacy).',
    defaultFolder: 'match',
    defaultFile: 'halftime_default.png',
  },
  {
    key: 'goal_cover',
    label: 'Goal Livescore Card Backdrop',
    description: 'Background behind the compact Goal Livescore banner after each goal.',
    defaultFolder: 'match',
    defaultFile: 'goal_scoreboard_default.png',
  },
  {
    key: 'fulltime_cover',
    label: 'Full-Time Report Card Backdrop',
    description: 'Background behind Full-Time MOTM & Ratings report cards.',
    defaultFolder: 'match',
    defaultFile: 'fulltime_report_default.png',
  },
  {
    key: 'badges_cover',
    label: 'Badges Vault Card Backdrop (/badges)',
    description: 'Background behind the /badges visual vault card.',
    defaultFolder: 'match',
    defaultFile: 'badges_vault_default.png',
  },
  {
    key: 'default_profile_banner',
    label: 'Default Profile Banner (/profile)',
    description: 'Fallback profile banner when a player has not equipped a custom banner.',
    defaultFolder: 'match',
    defaultFile: 'profile_banner_default.png',
  },
  {
    key: 'rank_ladder',
    label: 'Global Rank Ladder Banner (/rank All Matches)',
    description: 'Slanted progression banner for Global Division / All Matches (0–1500 RP).',
    defaultFolder: 'ranks',
    defaultFile: 'rank_ladder_banner.png',
  },
  {
    key: 'rank_ladder_tournament',
    label: 'Tournament Rank Ladder Banner (/rank Champions)',
    description: 'Slanted progression banner for Champions Division / Official Tournaments (0–550 RP).',
    defaultFolder: 'ranks',
    defaultFile: 'rank_ladder_tournament.png',
  },
  {
    key: 'match_impact_cover',
    label: 'Match Impact Banner (Raw Stats Impact Card)',
    description: 'Banner image shown inside Match Impact embeds from Full-Time Raw Statistics.',
    defaultFolder: 'match',
    defaultFile: 'match_impact.jpg',
  },
  {
    key: 'forfeit',
    label: 'Match Cancel Image (/yeet)',
    description: 'Optional image shown when a match is cancelled with /yeet.',
    defaultFolder: 'match',
    defaultFile: 'forfeit.png',
  },
];

export const IMAGE_SLOT_CHOICES = BOT_IMAGE_SPECS.map((s) => ({
  name: `${s.label} (${s.key})`.slice(0, 100),
  value: s.key,
}));

export function resolveImageSlotInput(raw: string): BotImageSpec | undefined {
  const norm = raw.trim().toLowerCase();
  return BOT_IMAGE_SPECS.find(
    (s) =>
      s.key === norm ||
      s.label.toLowerCase() === norm ||
      `${s.label} (${s.key})`.toLowerCase() === norm,
  );
}

export function getImageSlotSpec(key: BotImageKey): BotImageSpec {
  return BOT_IMAGE_SPECS.find((s) => s.key === key) ?? BOT_IMAGE_SPECS[0]!;
}

export function getDefaultImageDiskPath(key: BotImageKey): string {
  const spec = getImageSlotSpec(key);
  return path.resolve(process.cwd(), 'assets', spec.defaultFolder, spec.defaultFile);
}

export function resolveLobbyImageKey(mode: GameMode, matchType?: MatchType): BotImageKey {
  if (matchType === 'Tournament' || mode === 'Tournament') return 'tournament_lobby';
  if (mode === 'Knockout') return 'knockout_lobby';
  return 'classic_lobby';
}

export function resolveStadiumImageKey(stadiumName?: string): BotImageKey {
  const low = (stadiumName ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return STADIUM_IMAGE_META.find((s) => s.needles.some((n) => low.includes(n)))?.key ?? 'stadium_venue';
}

export async function getOptionalImage(
  store: { getImage: IMatchStore['getImage']; setImage?: IMatchStore['setImage'] } | undefined,
  guildId: string,
  key: BotImageKey,
): Promise<string | null> {
  if (!store) return null;
  try {
    const guildImg = await store.getImage(guildId, key);
    if (guildImg) {
      return await resolveHealthyMediaUrl(guildImg, {
        onPersist: store.setImage ? (next) => store.setImage!(guildId, key, next, 'auto-refresh') : undefined,
      });
    }
    const globalImg = guildId === GLOBAL_ASSET_GUILD_ID ? null : await store.getImage(GLOBAL_ASSET_GUILD_ID, key);
    if (!globalImg) return null;
    return await resolveHealthyMediaUrl(globalImg, {
      onPersist: store.setImage ? (next) => store.setImage!(GLOBAL_ASSET_GUILD_ID, key, next, 'auto-refresh') : undefined,
    });
  } catch {
    return null;
  }
}

export async function getScoreboardCoverUrl(
  store: Pick<IMatchStore, 'getImage'> | undefined,
  match: Pick<MatchState, 'guildId' | 'status' | 'design'>,
): Promise<string | null> {
  if (!store) return null;
  if (match.status === 'HALFTIME') {
    const ht = await getOptionalImage(store, match.guildId, 'halftime_cover');
    if (ht) return ht;
  }
  const key: BotImageKey = (match.design ?? 'modern') === 'legacy' ? 'legacy_scoreboard_cover' : 'scoreboard_cover';
  const primary = await getOptionalImage(store, match.guildId, key);
  if (primary) return primary;
  return key === 'scoreboard_cover' ? getOptionalImage(store, match.guildId, 'legacy_scoreboard_cover') : null;
}

export function attachImageOverrideOrLocal(
  embed: EmbedBuilder,
  key: BotImageKey,
  overrideUrl?: string | null,
  asThumbnail = false,
): AttachmentBuilder[] {
  const cleanOverride = overrideUrl?.trim();
  if (cleanOverride && /^https?:\/\//i.test(cleanOverride)) {
    if (asThumbnail) embed.setThumbnail(cleanOverride);
    else embed.setImage(cleanOverride);
    return [];
  }
  const spec = getImageSlotSpec(key);
  const diskPath = getDefaultImageDiskPath(key);
  if (!fs.existsSync(diskPath)) return [];
  if (asThumbnail) embed.setThumbnail(`attachment://${spec.defaultFile}`);
  else embed.setImage(`attachment://${spec.defaultFile}`);
  return [new AttachmentBuilder(diskPath, { name: spec.defaultFile })];
}

export async function buildForfeitNoticePayload(
  store: Pick<IMatchStore, 'getImage'> | undefined,
  guildId: string,
  headline: string,
): Promise<{ content: string; embeds: EmbedBuilder[]; components: []; files: AttachmentBuilder[] }> {
  const overrideUrl = await getOptionalImage(store, guildId, 'forfeit');
  const yeetGifUrl =
    overrideUrl && /^https?:\/\//i.test(overrideUrl.trim())
      ? overrideUrl.trim()
      : ((store && 'getGif' in store ? await resolveGifFromStore(store as IMatchStore, guildId, 'yeet') : null) ??
        DEFAULT_GIF_URLS.yeet);
  const cleanUrl = yeetGifUrl?.trim();
  if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) {
    return { content: headline, embeds: [], components: [], files: [] };
  }
  const embed = new EmbedBuilder().setColor(0xef4444).setTitle(headline).setImage(cleanUrl);
  return { content: headline, embeds: [embed], components: [], files: [] };
}
