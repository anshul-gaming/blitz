import { EmbedBuilder, type Guild } from 'discord.js';
import { getMatchWinnerTeam } from '../engine/matchStats.js';
import { getAggregateScores } from '../engine/twoLegEngine.js';
import type { MatchState } from '../types/match.js';

export function formatLogTimestamp(ms = Date.now()): string {
  const d = new Date(ms + 5.5 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getUTCDate())}-${pad(d.getUTCMonth() + 1)}-${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} IST`;
}

function formatCreatedAtUtc(ms: number): string {
  return new Date(ms).toUTCString().replace(' GMT', ' UTC');
}

export function buildGuildLifecycleEmbed(
  kind: 'join' | 'leave',
  guild: Guild,
  totals: { servers: number; users: number; channels: number },
): EmbedBuilder {
  const textCh = guild.channels.cache.filter((c) => c.isTextBased() && !c.isThread() && !c.isVoiceBased()).size;
  const voiceCh = guild.channels.cache.filter((c) => c.isVoiceBased()).size;
  const threads = guild.channels.cache.filter((c) => c.isThread()).size;
  return new EmbedBuilder()
    .setColor(kind === 'join' ? 0x22c55e : 0xef4444)
    .setTitle(kind === 'join' ? 'Guild Joined' : 'Guild Left')
    .setThumbnail(guild.iconURL({ size: 256 }))
    .setDescription(
      [
        '**Guild Information:**',
        `Server Name: ${guild.name}`,
        `Server Id: ${guild.id}`,
        `Server Owner: ${guild.ownerId ? `<@${guild.ownerId}> (\`${guild.ownerId}\`)` : 'Unknown'}`,
        `Created At: ${formatCreatedAtUtc(guild.createdTimestamp)}`,
        `Member Count: ${guild.memberCount}`,
        `Roles: ${guild.roles.cache.size}`,
        `Text Channels: ${textCh}`,
        `Voice Channels: ${voiceCh}`,
        `Threads: ${threads}`,
        '',
        '**Bot Info:**',
        `Servers: ${totals.servers}`,
        `Users: ${totals.users}`,
        `Channels: ${totals.channels}`,
      ].join('\n'),
    )
    .setFooter({ text: formatLogTimestamp() });
}

export function buildCurrencyLogEmbed(p: {
  username: string;
  userId: string;
  action: 'Add' | 'Remove' | 'Set';
  amountText: string;
  reason: string;
  balanceText?: string;
}): EmbedBuilder {
  const color = p.action === 'Remove' ? 0xef4444 : p.action === 'Set' ? 0xf59e0b : 0x22c55e;
  return new EmbedBuilder()
    .setColor(color)
    .setTitle('Currency Update')
    .setDescription(
      [
        `**Username:** ${p.username}`,
        `**User:** <@${p.userId}> (\`${p.userId}\`)`,
        `**Action:** ${p.action}`,
        `**Amount:** ${p.amountText}`,
        p.balanceText ? `**New Balance:** ${p.balanceText}` : null,
        `**Reason:** ${p.reason}`,
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .setFooter({ text: formatLogTimestamp() });
}

export function buildCommandLogEmbed(p: {
  guildName: string;
  guildId: string;
  cmdName: string;
  authorName: string;
  authorId: string;
  executedText: string;
  channelName: string;
  channelId: string;
  ok: boolean;
  errorText?: string;
}): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(p.ok ? 0x3b82f6 : 0xef4444)
    .setTitle(`Command runned in ${p.guildName || p.guildId}`.slice(0, 250))
    .setDescription(
      [
        `Command name: \`${p.cmdName}\``,
        `Author Name: ${p.authorName}`,
        `Author ID: \`${p.authorId}\``,
        `Guild Id: \`${p.guildId}\``,
        `Command executed: \`${p.executedText.slice(0, 220)}\``,
        `Channel name: #${p.channelName || 'unknown'}`,
        `Channel Id: \`${p.channelId}\``,
        'Message Id: None',
        'Jump Url: None',
        `Command runned without error: **${p.ok ? 'True' : 'False'}**`,
      ].join('\n'),
    )
    .setFooter({ text: formatLogTimestamp() });
  if (p.errorText) {
    embed.addFields({ name: 'Error Details', value: `\`\`\`\n${p.errorText.slice(0, 980)}\n\`\`\`` });
  }
  return embed;
}

export function buildMatchLogEmbed(
  match: MatchState,
  kind: 'ENDED' | 'YEETED',
  guildName?: string,
  actorId?: string,
): EmbedBuilder {
  const t1Lineup = [1, 2, 3, 4, 5].map((n) => match.slots[n as 1]?.username).filter(Boolean).join(', ') || 'Empty';
  const t2Offset = match.teamSize === '5v5' ? 5 : 3;
  const t2Lineup = [1, 2, 3, 4, 5].map((n) => match.slots[(t2Offset + n) as 1]?.username).filter(Boolean).join(', ') || 'Empty';
  const winTeam = getMatchWinnerTeam(match);
  const winnerLabel = kind === 'YEETED' ? `Yeeted by <@${actorId ?? match.hostId}>` : winTeam ? match.teams[winTeam].name : 'Draw';
  const mvpEntry = Object.values(match.stats).sort((a, b) => b.goals * 10 + b.assists * 6 + b.saves * 5 - (a.goals * 10 + a.assists * 6 + a.saves * 5))[0];
  const goalEvents = (match.timeline ?? []).filter((e) => e.kind === 'GOAL' || e.kind === 'PENALTY_GOAL');
  const goalLines = goalEvents.length
    ? goalEvents.slice(0, 12).map((e) => `• ${e.minuteLabel ?? `${e.minute}'`} **${e.displayName}**${e.secondaryName && e.kind === 'GOAL' ? ` (Assist: ${e.secondaryName})` : e.kind === 'PENALTY_GOAL' ? ' (P)' : ''}`)
    : ['• None'];
  const agg = getAggregateScores(match);
  const penTag = match.shootout?.winnerTeam ? ` • PENS \`${match.shootout.scores[1]}-${match.shootout.scores[2]}\`` : '';
  const aggTag = agg ? ` • AGG \`${agg[1]}-${agg[2]}\`` : '';
  const sizeTag = match.teamSize ?? '3v3';
  const typeTag = match.tournamentName ? `Tournament: ${match.tournamentName}` : match.mode;

  return new EmbedBuilder()
    .setColor(kind === 'YEETED' ? 0xf59e0b : 0x22c55e)
    .setTitle(`Match ${kind === 'YEETED' ? 'Yeeted' : 'Ended'} • ${sizeTag} (${typeTag})`.slice(0, 250))
    .setDescription(
      [
        `A **${sizeTag}** (${match.mode}) match was ${kind === 'YEETED' ? 'cancelled' : 'played'} in <#${match.channelId}> • **${guildName ?? match.guildId}**`,
        '',
        `**Final Score:** **${match.teams[1].name}** \`${match.teams[1].score}\` ─ \`${match.teams[2].score}\` **${match.teams[2].name}**${penTag}${aggTag}`,
        `**Winner:** **${winnerLabel}**`,
        mvpEntry ? `**Top Player:** **${mvpEntry.username}**` : null,
        `**Turns Played:** \`${match.turn}\` • **Match ID:** \`${match.id}\``,
        '',
        '👥 **Lineups:**',
        `• **${match.teams[1].name}:** ${t1Lineup}`,
        `• **${match.teams[2].name}:** ${t2Lineup}`,
        '',
        '⚽ **Goals:**',
        ...goalLines,
      ]
        .filter((l): l is string => l !== null)
        .join('\n')
        .slice(0, 3900),
    )
    .setFooter({ text: `${formatLogTimestamp()} • Guild ID: ${match.guildId}` });
}

export function buildBlacklistLogEmbed(p: {
  action: 'Add' | 'Remove';
  moderatorName: string;
  moderatorId: string;
  targetId: string;
  reason?: string | null;
}): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(p.action === 'Add' ? 0xef4444 : 0x22c55e)
    .setTitle(`Blacklist Updated (${p.action})`)
    .setDescription(
      [
        `**Moderator:** ${p.moderatorName} — <@${p.moderatorId}> (\`${p.moderatorId}\`)`,
        `**Target User:** <@${p.targetId}> (\`${p.targetId}\`)`,
        p.reason ? `**Reason:** ${p.reason}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .setFooter({ text: formatLogTimestamp() });
}

export function buildAutoSpamLogEmbed(p: { scope: 'user' | 'guild'; name: string; id: string; reason: string }): EmbedBuilder {
  const isUser = p.scope === 'user';
  return new EmbedBuilder()
    .setColor(0xdc2626)
    .setTitle(isUser ? 'Auto-Spam Blacklist' : 'Auto-Guild Spam Alert')
    .setDescription(
      [
        isUser ? `**Username:** ${p.name}` : `**Server:** ${p.name}`,
        isUser ? `**User:** <@${p.id}> (\`${p.id}\`)` : `**Guild Id:** \`${p.id}\``,
        `**Reason:** ${p.reason}`,
      ].join('\n'),
    )
    .setFooter({ text: formatLogTimestamp() });
}

export function buildAdminRoleLogEmbed(p: {
  action: 'Add' | 'Remove' | 'Clear';
  ownerName: string;
  ownerId: string;
  targetName?: string;
  targetId?: string;
  details: string;
}): EmbedBuilder {
  const color = p.action === 'Add' ? 0x22c55e : p.action === 'Remove' ? 0xf59e0b : 0xef4444;
  return new EmbedBuilder()
    .setColor(color)
    .setTitle(`Admin ${p.action}`)
    .setDescription(
      [
        `**Owner:** ${p.ownerName} — <@${p.ownerId}> (\`${p.ownerId}\`)`,
        p.targetId ? `**Target:** ${p.targetName ?? p.targetId} — <@${p.targetId}> (\`${p.targetId}\`)` : null,
        `**Details:** ${p.details}`,
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .setFooter({ text: formatLogTimestamp() });
}

export function buildShardLogEmbed(shardId: number, status: string, color: number, detail?: string): EmbedBuilder {
  const embed = new EmbedBuilder().setColor(color).setTitle(`Shard ${shardId} ${status}`).setFooter({ text: formatLogTimestamp() });
  if (detail) embed.setDescription(detail.slice(0, 1000));
  return embed;
}

export function buildAuditEmbed(title: string, color: number, lines: string[]): EmbedBuilder {
  return new EmbedBuilder().setColor(color).setTitle(title.slice(0, 250)).setDescription(lines.join('\n').slice(0, 3900)).setFooter({ text: formatLogTimestamp() });
}
