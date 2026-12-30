import {
  AttachmentBuilder,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type Message,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { calculateImpactPoints, calculateMatchRating } from '../engine/matchStats.js';
import { computeMatchRankDelta } from '../engine/rankSystem.js';
import { CORRECT_EMOJI, WRONG_EMOJI } from '../engine/shopCatalog.js';
import { resolveSafeDisplayName } from '../renderers/avatarCache.js';
import { UI_THEME } from '../renderers/broadcastTheme.js';
import { renderLegacyRatingBox } from '../renderers/profileCardCanvas.js';
import type { IMatchStore } from '../storage/types.js';
import type { PlayerMatchStats } from '../types/match.js';
import { attachImageOverrideOrLocal, getOptionalImage } from './imageHelper.js';

const RAW_STATS_HEADER = 'Raw statistics for the match :';
const RAW_LINE_RE = /^\*?([a-zA-Z0-9_-]+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)$/;
const MATCH_ID_RE = /Match ID:\s*`?([a-zA-Z0-9_-]+)`?/i;

export function parseRawStatsBlock(text: string): { matchId: string | null; statsByUser: Map<string, PlayerMatchStats> } {
  const statsByUser = new Map<string, PlayerMatchStats>();
  const idMatch = text.match(MATCH_ID_RE);
  const matchId = idMatch?.[1] ?? null;

  for (const rawLine of text.split(/\r?\n/)) {
    const m = rawLine.trim().match(RAW_LINE_RE);
    if (!m) continue;
    const userId = m[1]!;
    statsByUser.set(userId, {
      userId,
      username: userId,
      team: 1,
      goals: Number(m[2]),
      assists: Number(m[3]),
      shotsTaken: Number(m[4]),
      successfulDribbles: Number(m[5]),
      passesCompleted: Number(m[6]),
      possessionWon: Number(m[7]),
      possessionLost: Number(m[8]),
      foulsCommitted: Number(m[9]),
      foulsEarned: Number(m[10]),
      saves: Number(m[11]),
      interceptions: 0,
      tacklesWon: 0,
      penaltiesWon: 0,
      penaltiesLost: 0,
      penaltyGoals: 0,
      penaltySaves: 0,
    });
  }
  return { matchId, statsByUser };
}

export function formatMatchPerformanceLines(s: PlayerMatchStats): string[] {
  const mark = (v: number) => (v > 0 ? CORRECT_EMOJI : WRONG_EMOJI);
  return [
    '# Match Performance',
    `Goals Scored : ${s.goals} ${mark(s.goals)}`,
    `Assists Delivered : ${s.assists} ${mark(s.assists)}`,
    `Shots Taken : ${s.shotsTaken} ${mark(s.shotsTaken)}`,
    `Successful Dribbles : ${s.successfulDribbles} ${mark(s.successfulDribbles)}`,
    `Passes : ${s.passesCompleted} ${mark(s.passesCompleted)}`,
    `Possession Won : ${s.possessionWon} ${mark(s.possessionWon)}`,
    `Possession Lost : ${s.possessionLost} ${mark(s.possessionLost)}`,
    `Fouls Committed : ${s.foulsCommitted} ${mark(s.foulsCommitted)}`,
    `Fouls Earned : ${s.foulsEarned} ${mark(s.foulsEarned)}`,
    `Saves Made : ${s.saves} ${mark(s.saves)}`,
  ];
}

/** Format inline Attack & Defense fields cleanly so Impact fits in a single PC + mobile embed. */
export function buildMatchImpactFields(s: PlayerMatchStats): Array<{ name: string; value: string; inline: boolean }> {
  const mark = (v: number) => (v > 0 ? CORRECT_EMOJI : WRONG_EMOJI);
  return [
    {
      name: '⚡ Attack & Playmaking',
      value: [
        `Goals Scored : **${s.goals}** ${mark(s.goals)}`,
        `Assists : **${s.assists}** ${mark(s.assists)}`,
        `Shots Taken : **${s.shotsTaken}** ${mark(s.shotsTaken)}`,
        `Dribbles : **${s.successfulDribbles}** ${mark(s.successfulDribbles)}`,
        `Passes : **${s.passesCompleted}** ${mark(s.passesCompleted)}`,
      ].join('\n'),
      inline: true,
    },
    {
      name: '🛡️ Defense & Control',
      value: [
        `Poss Won : **${s.possessionWon}** ${mark(s.possessionWon)}`,
        `Poss Lost : **${s.possessionLost}** ${mark(s.possessionLost)}`,
        `Fouls Com : **${s.foulsCommitted}** ${mark(s.foulsCommitted)}`,
        `Fouls Earned : **${s.foulsEarned}** ${mark(s.foulsEarned)}`,
        `Saves Made : **${s.saves}** ${mark(s.saves)}`,
      ].join('\n'),
      inline: true,
    },
  ];
}

export async function buildMatchImpactPayload(params: {
  stats: PlayerMatchStats;
  displayName: string;
  teamName?: string;
  avatarUrl?: string | null;
  matchId?: string | null;
  impactBannerUrl?: string | null;
}) {
  const s = params.stats;
  const impact = calculateImpactPoints(s);
  const rating = calculateMatchRating(impact);
  const rpDelta = computeMatchRankDelta(impact);
  const rpText = rpDelta >= 0 ? `+${rpDelta}` : `${rpDelta}`;
  const teamName = params.teamName ?? `Team ${s.team}`;
  const thumbName = `impact_${s.userId}.png`;

  const color = rating >= 7 ? UI_THEME.embedLive : UI_THEME.embedWarning;
  const footerText = `Blitz Football • ${teamName}${params.matchId ? ` · Match ${params.matchId}` : ''}`;

  const embed = new EmbedBuilder()
    .setColor(color)
    .setAuthor({ name: `${params.displayName} · Match Impact`, iconURL: params.avatarUrl || undefined })
    .setThumbnail(`attachment://${thumbName}`)
    .setDescription(`Match Rating: **${rating.toFixed(1)} / 10** · Rank Change: **${rpText} RP** · Impact: **${impact.toFixed(1)} pts**`)
    .addFields(...buildMatchImpactFields(s))
    .setFooter({ text: footerText });

  const ratingFile = new AttachmentBuilder(renderLegacyRatingBox(rating), { name: thumbName });
  const bannerFiles = attachImageOverrideOrLocal(embed, 'match_impact_cover', params.impactBannerUrl, false);

  return {
    embeds: [embed],
    files: [ratingFile, ...bannerFiles],
  };
}

async function resolveImpactStats(
  store: IMatchStore,
  guildId: string,
  matchId: string | null,
  targetUserId: string,
  rawText: string,
): Promise<{ stats: PlayerMatchStats | null; teamName?: string }> {
  if (matchId && store.getMatchStatsById) {
    const [dbMap, rec] = await Promise.all([
      store.getMatchStatsById(guildId, matchId).catch(() => null),
      store.getMatchHistoryById ? store.getMatchHistoryById(guildId, matchId).catch(() => null) : Promise.resolve(null),
    ]);
    const st = dbMap?.[targetUserId] ?? null;
    if (st) {
      const teamName = rec ? (st.team === 1 ? rec.team1Name : rec.team2Name) : `Team ${st.team}`;
      return { stats: st, teamName };
    }
  }
  const parsed = parseRawStatsBlock(rawText);
  return { stats: parsed.statsByUser.get(targetUserId) ?? null };
}

async function resolveDisplayTarget(
  guild: ButtonInteraction['guild'] | StringSelectMenuInteraction['guild'] | Message['guild'],
  client: ButtonInteraction['client'] | StringSelectMenuInteraction['client'] | Message['client'],
  userId: string,
  fallbackName: string,
): Promise<{ displayName: string; avatarUrl: string | null }> {
  const member = guild ? await guild.members.fetch(userId).catch(() => null) : null;
  if (member) {
    return {
      displayName: resolveSafeDisplayName(member.displayName || member.user.globalName, member.user.username),
      avatarUrl: member.user.displayAvatarURL({ size: 256 }),
    };
  }
  const user = await client.users.fetch(userId).catch(() => null);
  if (user) {
    return {
      displayName: resolveSafeDisplayName(user.displayName || user.globalName, user.username),
      avatarUrl: user.displayAvatarURL({ size: 256 }),
    };
  }
  return { displayName: fallbackName, avatarUrl: null };
}

export async function handleImpactButton(
  interaction: ButtonInteraction,
  store: IMatchStore,
): Promise<void> {
  const parts = interaction.customId.split(':');
  if (parts[0] !== 'blitz_impact' || !parts[1]) return;
  const matchId = parts[1];
  const guildId = interaction.guildId;
  if (!guildId) return;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
  const [{ stats, teamName }, impactBannerUrl] = await Promise.all([
    resolveImpactStats(store, guildId, matchId, interaction.user.id, interaction.message.content ?? ''),
    getOptionalImage(store, guildId, 'match_impact_cover'),
  ]);
  if (!stats) {
    await interaction.editReply('❌ Your stats were not found in this match. Use the player dropdown below to inspect a participant.');
    return;
  }
  const displayName = resolveSafeDisplayName(interaction.user.displayName || interaction.user.globalName, interaction.user.username);
  const payload = await buildMatchImpactPayload({
    stats,
    displayName,
    teamName,
    avatarUrl: interaction.user.displayAvatarURL({ size: 256 }),
    matchId,
    impactBannerUrl,
  });
  await interaction.editReply(payload);
}

export async function handleImpactSelectMenu(
  interaction: StringSelectMenuInteraction,
  store: IMatchStore,
): Promise<void> {
  const parts = interaction.customId.split(':');
  if (parts[0] !== 'blitz_impact' || !parts[1]) return;
  const matchId = parts[1];
  const targetId = interaction.values[0];
  const guildId = interaction.guildId;
  if (!guildId || !targetId) return;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
  const [{ stats, teamName }, impactBannerUrl] = await Promise.all([
    resolveImpactStats(store, guildId, matchId, targetId, interaction.message.content ?? ''),
    getOptionalImage(store, guildId, 'match_impact_cover'),
  ]);
  if (!stats) {
    await interaction.editReply('❌ Could not load stats for that player.');
    return;
  }
  const targetMeta = await resolveDisplayTarget(interaction.guild, interaction.client, targetId, stats.username);
  const payload = await buildMatchImpactPayload({
    stats,
    displayName: targetMeta.displayName,
    teamName,
    avatarUrl: targetMeta.avatarUrl,
    matchId,
    impactBannerUrl,
  });
  await interaction.editReply(payload);
}

export async function handleImpactMessageReply(
  message: Message,
  store: IMatchStore,
): Promise<boolean> {
  if (message.author.bot || !message.guildId || !message.reference?.messageId) return false;
  const cleanText = message.content.trim().toLowerCase();
  if (!/^(?:<@!?\d+>\s+)?!?(?:impact|match\s*impact)(?:\s+<@!?\d+>)?$/i.test(cleanText)) return false;

  const refMsg = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
  if (!refMsg || !refMsg.content.includes(RAW_STATS_HEADER)) return false;

  const parsed = parseRawStatsBlock(refMsg.content);
  const firstRow = refMsg.components[0];
  const firstComp = firstRow && 'components' in firstRow && Array.isArray(firstRow.components) ? firstRow.components[0] : undefined;
  const compId = firstComp && 'customId' in firstComp && typeof firstComp.customId === 'string' ? firstComp.customId : undefined;
  const compMatchId = compId?.startsWith('blitz_impact:') ? compId.split(':')[1] ?? null : null;
  const matchId = parsed.matchId ?? compMatchId;

  const explicitTargetId = message.content.match(/<@!?(\d+)>/)?.[1];
  const botId = message.client.user?.id;
  const targetUserId = explicitTargetId && explicitTargetId !== botId ? explicitTargetId : message.author.id;
  const targetDisplayFallback =
    targetUserId === message.author.id
      ? resolveSafeDisplayName(message.author.displayName || message.author.globalName, message.author.username)
      : (message.mentions.users.get(targetUserId)?.username ?? targetUserId);
  const [{ stats, teamName }, impactBannerUrl] = await Promise.all([
    resolveImpactStats(store, message.guildId, matchId, targetUserId, refMsg.content),
    getOptionalImage(store, message.guildId, 'match_impact_cover'),
  ]);
  if (!stats) {
    await message.reply({ content: `❌ **${targetDisplayFallback}**'s stats were not found in that raw statistics message.` }).catch(() => {});
    return true;
  }

  const targetMeta = await resolveDisplayTarget(message.guild, message.client, targetUserId, stats.username);
  const payload = await buildMatchImpactPayload({
    stats,
    displayName: targetMeta.displayName,
    teamName,
    avatarUrl: targetMeta.avatarUrl,
    matchId,
    impactBannerUrl,
  });
  await message.reply(payload).catch(() => {});
  return true;
}
