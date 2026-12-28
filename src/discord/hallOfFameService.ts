import type { Guild, GuildBasedChannel, NonThreadGuildBasedChannel } from 'discord.js';
import { findAnyBadgeDef, getOrderedUnlockedBadgeIds } from '../engine/hiddenBadges.js';
import { isCasualBotLobbyMatch } from '../engine/matchVisibility.js';
import { getChampionsRankPoints, getGlobalRankPoints, resolveRankTier } from '../engine/rankSystem.js';
import { computeUnlockedMilestoneBadgeIds } from '../engine/shopCatalog.js';
import type { CareerStatsRow, IMatchStore } from '../storage/types.js';
import type { MatchState } from '../types/match.js';

export interface PreMatchPlayerSnapshot {
  beforeStats: CareerStatsRow | null;
  beforeBadgeIds: string[];
}

export interface HallOfFameEvent {
  userId: string;
  line: string;
}

type SendableHofChannel = {
  id: string;
  name?: string;
  send: (payload: { content: string; allowedMentions?: { users: string[] } }) => Promise<unknown>;
};

const HALL_OF_FAME_NAME_RE = /hall.?of.?fame/i;

type AnyGuildChannel = GuildBasedChannel | NonThreadGuildBasedChannel;

function isSendableTextChannel(ch: AnyGuildChannel | null | undefined): ch is AnyGuildChannel & SendableHofChannel {
  if (!ch || !ch.isTextBased() || ch.isThread()) return false;
  return 'send' in ch && typeof (ch as unknown as SendableHofChannel).send === 'function';
}

/** Snapshot each participating human player's pre-match career stats & badges before match persistence. */
export async function capturePreMatchSnapshots(
  store: IMatchStore,
  match: MatchState,
): Promise<Map<string, PreMatchPlayerSnapshot>> {
  const out = new Map<string, PreMatchPlayerSnapshot>();
  if (isCasualBotLobbyMatch(match)) return out;

  const userIds = new Set<string>();
  for (const s of Object.values(match.stats)) {
    if (s && !s.userId.startsWith('bot_')) userIds.add(s.userId);
  }
  await Promise.all(
    [...userIds].map(async (userId) => {
      const [beforeStats, beforeBadgeIds] = await Promise.all([
        store.getPlayerStats(match.guildId, userId).catch(() => null),
        store.economy.getBadges(match.guildId, userId).catch(() => []),
      ]);
      out.set(userId, { beforeStats, beforeBadgeIds });
    }),
  );
  return out;
}

/** Compute achievement unlock and rank promotion lines for a single player after match completion. */
export function buildPlayerHallOfFameEvents(params: {
  userId: string;
  beforeStats: CareerStatsRow | null;
  afterStats: CareerStatsRow | null;
  beforeBadgeIds: readonly string[];
  newSecretBadgeIds: readonly string[];
}): HallOfFameEvent[] {
  const { userId, beforeStats, afterStats, beforeBadgeIds, newSecretBadgeIds } = params;
  if (!afterStats || userId.startsWith('bot_')) return [];

  const events: HallOfFameEvent[] = [];
  const beforeMilestones = beforeStats ? computeUnlockedMilestoneBadgeIds(beforeStats) : [];
  const afterMilestones = computeUnlockedMilestoneBadgeIds(afterStats);

  const beforeSet = new Set<string>([...beforeBadgeIds, ...beforeMilestones]);
  const afterSet = new Set<string>([...beforeBadgeIds, ...afterMilestones, ...newSecretBadgeIds]);

  for (const badgeId of getOrderedUnlockedBadgeIds(afterSet)) {
    if (beforeSet.has(badgeId)) continue;
    const def = findAnyBadgeDef(badgeId);
    if (def) {
      events.push({ userId, line: `🎉 <@${userId}> just completed ${def.emoji} **${def.label}** achievement!` });
    }
  }

  const beforeGlobal = resolveRankTier(beforeStats ? getGlobalRankPoints(beforeStats) : 0, 'global');
  const afterGlobal = resolveRankTier(getGlobalRankPoints(afterStats), 'global');
  if (afterGlobal.id !== beforeGlobal.id && afterGlobal.minPoints > beforeGlobal.minPoints) {
    events.push({ userId, line: `🥇 <@${userId}> has been promoted to a new rank: ${afterGlobal.emoji} **${afterGlobal.name}!**` });
  }

  const beforeChamp = resolveRankTier(beforeStats ? getChampionsRankPoints(beforeStats) : 0, 'champions');
  const afterChamp = resolveRankTier(getChampionsRankPoints(afterStats), 'champions');
  if (afterChamp.id !== beforeChamp.id && afterChamp.minPoints > beforeChamp.minPoints) {
    events.push({ userId, line: `🥇 <@${userId}> has been promoted to a new Champions rank: ${afterChamp.emoji} **${afterChamp.name}!**` });
  }

  return events;
}

/** Resolve configured `#hall-of-fame` channel ID or auto-detect a matching guild channel. */
export async function resolveHallOfFameChannel(
  guild: Guild | null | undefined,
  store: IMatchStore,
  guildId: string,
): Promise<SendableHofChannel | null> {
  if (!guild) return null;
  const gs = await store.economy.getGuildSettings(guildId).catch(() => null);
  if (gs?.hallOfFameChannelId) {
    const configured =
      guild.channels.cache.get(gs.hallOfFameChannelId) ??
      (await guild.channels.fetch(gs.hallOfFameChannelId).catch(() => null));
    if (isSendableTextChannel(configured)) return configured;
  }

  let autoMatch: AnyGuildChannel | null | undefined = [...guild.channels.cache.values()].find(
    (ch) => isSendableTextChannel(ch) && HALL_OF_FAME_NAME_RE.test(ch.name),
  );
  if (!autoMatch && typeof guild.channels.fetch === 'function') {
    const fetched = await guild.channels.fetch().catch(() => null);
    if (fetched) {
      autoMatch = [...fetched.values()].find(
        (ch): ch is NonThreadGuildBasedChannel => Boolean(ch && isSendableTextChannel(ch) && HALL_OF_FAME_NAME_RE.test(ch.name)),
      );
    }
  }
  return isSendableTextChannel(autoMatch) ? autoMatch : null;
}

/** Publish all badge unlocks and rank promotions earned in this match to `#hall-of-fame`. */
export async function publishHallOfFameEvents(params: {
  guild: Guild | null | undefined;
  store: IMatchStore;
  match: MatchState;
  snapshots: ReadonlyMap<string, PreMatchPlayerSnapshot>;
  secretUnlocksByUser: ReadonlyMap<string, readonly string[]>;
}): Promise<HallOfFameEvent[]> {
  const { guild, store, match, snapshots, secretUnlocksByUser } = params;
  if (isCasualBotLobbyMatch(match)) return [];

  const allEvents: HallOfFameEvent[] = [];
  for (const [userId, snap] of snapshots.entries()) {
    const afterStats = await store.getPlayerStats(match.guildId, userId).catch(() => null);
    const evs = buildPlayerHallOfFameEvents({
      userId,
      beforeStats: snap.beforeStats,
      afterStats,
      beforeBadgeIds: snap.beforeBadgeIds,
      newSecretBadgeIds: secretUnlocksByUser.get(userId) ?? [],
    });
    allEvents.push(...evs);
  }

  if (allEvents.length === 0) return [];
  const hofCh = await resolveHallOfFameChannel(guild, store, match.guildId);
  if (!hofCh) return allEvents;

  const users = [...new Set(allEvents.map((e) => e.userId))];
  const chunks: string[] = [];
  let buf = '';
  for (const ev of allEvents) {
    const next = buf ? `${buf}\n${ev.line}` : ev.line;
    if (next.length > 1900) {
      chunks.push(buf);
      buf = ev.line;
    } else {
      buf = next;
    }
  }
  if (buf) chunks.push(buf);

  for (const content of chunks) {
    await hofCh.send({ content, allowedMentions: { users } }).catch(() => {});
  }
  return allEvents;
}
