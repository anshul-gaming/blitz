import type { EmbedBuilder, Guild } from 'discord.js';
import type { MatchState } from '../types/match.js';
import type { BotLogChannelKey } from './botLogChannels.js';
import {
  buildAdminRoleLogEmbed,
  buildAuditEmbed,
  buildAutoSpamLogEmbed,
  buildBlacklistLogEmbed,
  buildCommandLogEmbed,
  buildCurrencyLogEmbed,
  buildGuildLifecycleEmbed,
  buildMatchLogEmbed,
  buildShardLogEmbed,
} from './botLogFormatters.js';

export interface BotLogPayload {
  content?: string;
  embeds?: EmbedBuilder[];
}

export type BotLogSink = (channelKey: BotLogChannelKey, payload: BotLogPayload) => void;

let activeSink: BotLogSink | null = null;

export function setBotLogSink(sink: BotLogSink | null): void {
  activeSink = sink;
}

export function emitBotLog(channelKey: BotLogChannelKey, payload: BotLogPayload): void {
  try {
    activeSink?.(channelKey, payload);
  } catch { /* never let telemetry impact user commands */ }
}

export function logGuildEvent(
  kind: 'join' | 'leave',
  guild: Guild,
  totals: { servers: number; users: number; channels: number },
): void {
  emitBotLog(kind === 'join' ? 'guild-join-logs' : 'guild-leave-logs', {
    embeds: [buildGuildLifecycleEmbed(kind, guild, totals)],
  });
}

export function logCurrencyUpdate(p: Parameters<typeof buildCurrencyLogEmbed>[0]): void {
  emitBotLog('currency-logs', { embeds: [buildCurrencyLogEmbed(p)] });
}

export function logCommandOutcome(p: Parameters<typeof buildCommandLogEmbed>[0]): void {
  emitBotLog(p.ok ? 'command-logs' : 'command-error-logs', { embeds: [buildCommandLogEmbed(p)] });
}

export function logMatchSummary(match: MatchState, kind: 'ENDED' | 'YEETED', guildName?: string, actorId?: string): void {
  const embed = buildMatchLogEmbed(match, kind, guildName, actorId);
  emitBotLog('match-logs', { embeds: [embed] });
  if (match.tournamentName || match.twoLeg) {
    emitBotLog('tournament-logs', { embeds: [embed] });
  }
}

export function logBlacklistChange(p: Parameters<typeof buildBlacklistLogEmbed>[0]): void {
  emitBotLog('blacklist-add-remove-logs', { embeds: [buildBlacklistLogEmbed(p)] });
}

export function logAutoSpam(p: Parameters<typeof buildAutoSpamLogEmbed>[0]): void {
  emitBotLog(p.scope === 'user' ? 'autospammer-blacklist-logs' : 'autoguild-spam-blacklist-logs', {
    embeds: [buildAutoSpamLogEmbed(p)],
  });
}

export function logAdminRoleChange(p: Parameters<typeof buildAdminRoleLogEmbed>[0]): void {
  emitBotLog(p.action === 'Add' ? 'admin-add-logs' : 'admin-remove-logs', {
    embeds: [buildAdminRoleLogEmbed(p)],
  });
}

export function logShardEvent(shardId: number, status: string, color: number, detail?: string): void {
  emitBotLog('shard-logs', { embeds: [buildShardLogEmbed(shardId, status, color, detail)] });
}

export function logAuditEvent(
  channelKey: Extract<BotLogChannelKey, 'currency-logs' | 'gift-logs' | 'tournament-logs' | 'penalty-duel-logs' | 'config-logs' | 'vote-logs' | 'profile-transfer-logs' | 'command-error-logs'>,
  title: string,
  color: number,
  lines: string[],
): void {
  emitBotLog(channelKey, { embeds: [buildAuditEmbed(title, color, lines)] });
}

export function logMatchEconomyBatch(
  match: MatchState,
  payouts: ReadonlyArray<{ userId: string; username: string; bfc: number; questLines: string[] }>,
): void {
  const positive = payouts.filter((p) => p.bfc > 0);
  if (positive.length > 0) {
    const summary = positive.map((p) => `• <@${p.userId}> (${p.username}): +**${p.bfc.toLocaleString()}** BFC`).join('\n');
    logAuditEvent('currency-logs', `Match Economy Payouts • ${match.id}`, 0x22c55e, [
      `**Match:** **${match.teams[1].name}** \`${match.teams[1].score}-${match.teams[2].score}\` **${match.teams[2].name}** (<#${match.channelId}>)`,
      summary,
    ]);
  }
  const allQuests = payouts.flatMap((p) => p.questLines);
  if (allQuests.length > 0) {
    logAuditEvent('currency-logs', `Quest Completions • Match ${match.id}`, 0x0ea5e9, allQuests);
  }
}
