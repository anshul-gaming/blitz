import { formatShortClockMinute } from '../engine/clock.js';
import { resolveSafeDisplayName } from '../renderers/avatarCache.js';
import type { IMatchStore } from '../storage/types.js';
import type { EngineResult, GifEventKey, MatchState } from '../types/match.js';

export const SAVE_CELEB_EVENTS = new Set<GifEventKey>([
  'save',
  'corner_save',
  'corner_cleared',
  'dribble_shot_save',
  'longshot_save',
  'free_kick_save',
  'penalty_save',
  'dribble_shot_corner',
]);

export interface CustomCelebrationNotice {
  kind: 'GOAL' | 'HATTRICK' | 'SAVE';
  userId: string;
  displayName: string;
  timeLabel: string;
  url: string;
  content: string;
}

function resolveCelebrationName(match: MatchState, userId: string): string {
  const slot = Object.values(match.slots).find((s) => s?.userId === userId);
  const raw = resolveSafeDisplayName(slot?.displayName, match.stats[userId]?.username ?? 'Player');
  return raw.replace(/[\[\]()]/g, '').trim() || 'Player';
}

function resolveGoalClockLabel(match: MatchState, scorerId: string): string {
  const timeline = match.timeline ?? [];
  for (let i = timeline.length - 1; i >= 0; i -= 1) {
    const entry = timeline[i]!;
    if ((entry.kind === 'GOAL' || entry.kind === 'PENALTY_GOAL') && entry.userId === scorerId && entry.minuteLabel) {
      return entry.minuteLabel;
    }
  }
  return formatShortClockMinute(match);
}

/**
 * Resolves a separate chat celebration banner for Goal, Hat-Trick, or Save events
 * so normal turn outcome GIFs continue playing uninterrupted above it.
 */
export async function resolveCustomCelebrationNotice(
  store: IMatchStore,
  match: MatchState,
  res: EngineResult,
): Promise<CustomCelebrationNotice | null> {
  if (res.shootoutKickResult) return null;

  if (res.triggeredGoal) {
    const scorerId = res.triggeredGoal.scorerId;
    if (scorerId.startsWith('bot_')) return null;
    const celebs = await store.economy.getCelebrationUrls(match.guildId, scorerId).catch(() => null);
    const scorerGoals = match.stats[scorerId]?.goals ?? 0;
    const displayName = resolveCelebrationName(match, scorerId);
    const timeLabel = resolveGoalClockLabel(match, scorerId);

    if (scorerGoals >= 3 && celebs?.hattrickCelebUrl) {
      return {
        kind: 'HATTRICK',
        userId: scorerId,
        displayName,
        timeLabel,
        url: celebs.hattrickCelebUrl,
        content: `# ${timeLabel} 🎩 [${displayName} Hat-Trick Celebration](${celebs.hattrickCelebUrl})`,
      };
    }
    if (celebs?.goalCelebUrl) {
      return {
        kind: 'GOAL',
        userId: scorerId,
        displayName,
        timeLabel,
        url: celebs.goalCelebUrl,
        content: `# ${timeLabel} ⚽ [${displayName} Goal Celebration](${celebs.goalCelebUrl})`,
      };
    }
    return null;
  }

  if (res.actorUserId && !res.actorUserId.startsWith('bot_') && res.gifEvent && SAVE_CELEB_EVENTS.has(res.gifEvent)) {
    const celebs = await store.economy.getCelebrationUrls(match.guildId, res.actorUserId).catch(() => null);
    if (!celebs?.saveCelebUrl) return null;
    const displayName = resolveCelebrationName(match, res.actorUserId);
    const timeLabel = formatShortClockMinute(match);
    return {
      kind: 'SAVE',
      userId: res.actorUserId,
      displayName,
      timeLabel,
      url: celebs.saveCelebUrl,
      content: `# ${timeLabel} 🧤 [${displayName} Save Celebration](${celebs.saveCelebUrl})`,
    };
  }

  return null;
}

export async function sendCustomCelebrationMessage(
  store: IMatchStore,
  channel: { send: Function } | null | undefined,
  match: MatchState,
  res: EngineResult,
): Promise<boolean> {
  if (!channel) return false;
  const notice = await resolveCustomCelebrationNotice(store, match, res);
  if (!notice) return false;
  await channel.send({ content: notice.content, allowedMentions: { parse: [] } }).catch(() => {});
  return true;
}

export async function resolvePersonalizedCelebrationGif(
  store: IMatchStore,
  match: MatchState,
  res: EngineResult,
  fallbackGif: string | null,
): Promise<string | null> {
  return (await resolveCustomCelebrationNotice(store, match, res))?.url ?? fallbackGif;
}
