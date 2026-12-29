import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
} from 'discord.js';
import { ASSIST_EMOJI, GOAL_EMOJI } from '../engine/shopCatalog.js';
import {
  buildMatchPlayerReportEntries,
  formatMatchReportStamp,
  formatRawBlitzStatsBlock,
  type PlayerMatchReportEntry,
} from '../engine/matchStats.js';
import { renderLegacyScoreboardWebpAsync } from '../renderers/legacyScoreboardCanvas.js';
import { renderModernMatchReportCard } from '../renderers/modernReportCanvas.js';
import { renderLegacyRatingBox } from '../renderers/profileCardCanvas.js';
import { formatMatchTypeBadge } from '../engine/matchVisibility.js';
import { getAggregateScores, getTwoLegWinnerTeam } from '../engine/twoLegEngine.js';
import type { MatchState, TeamId } from '../types/match.js';
import { formatPlayerMention } from './turnCommentary.js';

function formatPlayerLine(match: MatchState, entry: PlayerMatchReportEntry, mvpUserId: string | null): string {
  const s = entry.stats;
  const badge = s.userId === mvpUserId ? '⭐ ' : '';
  return (
    `${badge}${formatPlayerMention(match, s.userId)} — Rating: \`${entry.rating.toFixed(1)}\` , Impact: \`${entry.impactPoints.toFixed(2)}\`\n` +
    `└ ${s.goals}G ${s.assists}A ${s.shotsTaken}ST ${s.successfulDribbles}SD ${s.passesCompleted}P ` +
    `${s.possessionWon}PW ${s.possessionLost}PL ${s.foulsCommitted}F ${s.foulsEarned}FE ${s.saves}S`
  );
}

function buildTeamSection(match: MatchState, entries: PlayerMatchReportEntry[], team: TeamId, mvpUserId: string | null): string {
  const teamEntries = entries.filter((e) => e.stats.team === team);
  if (teamEntries.length === 0) return '*No stats recorded*';
  return teamEntries.map((e) => formatPlayerLine(match, e, mvpUserId)).join('\n\n');
}

function buildTopPerformerTags(match: MatchState, entries: PlayerMatchReportEntry[]): string[] {
  const tags: string[] = [];
  const topScorer = entries.slice().sort((a, b) => b.stats.goals - a.stats.goals)[0];
  if (topScorer && topScorer.stats.goals > 0) {
    tags.push(`${GOAL_EMOJI} **Top Scorer:** ${formatPlayerMention(match, topScorer.stats.userId)} (${topScorer.stats.goals})`);
  }
  const topAssist = entries.slice().sort((a, b) => b.stats.assists - a.stats.assists)[0];
  if (topAssist && topAssist.stats.assists > 0) {
    tags.push(`${ASSIST_EMOJI} **Playmaker:** ${formatPlayerMention(match, topAssist.stats.userId)} (${topAssist.stats.assists})`);
  }
  const topSave = entries.slice().sort((a, b) => b.stats.saves - a.stats.saves)[0];
  if (topSave && topSave.stats.saves > 0) {
    tags.push(`🧤 **Golden Glove:** ${formatPlayerMention(match, topSave.stats.userId)} (${topSave.stats.saves})`);
  }
  return tags;
}

function formatTimelineLines(match: MatchState): string {
  const events = match.timeline ?? [];
  if (events.length === 0) return '*No goals, cards, or subs recorded.*';
  return events
    .slice(0, 18)
    .map((ev) => {
      const mText = ev.minuteLabel ?? `${ev.minute}'`;
      const actor = formatPlayerMention(match, ev.userId);
      if (ev.kind === 'GOAL') {
        const assist = ev.secondaryName ? `\n╰ ${ASSIST_EMOJI} ${ev.secondaryName}` : '';
        return `**${mText}** ${GOAL_EMOJI} ${actor} (${ev.shotName ?? 'Goal'})${assist}`;
      }
      if (ev.kind === 'PENALTY_GOAL') {
        return `**${mText}** 🥅 ${actor} (${ev.shotName ?? 'Penalty'})`;
      }
      if (ev.kind === 'CARD') {
        return `**${mText}** 🟨 ${actor}`;
      }
      return `**${mText}** 🔁 ${ev.displayName} → ${ev.secondaryName ?? 'Sub'}`;
    })
    .join('\n');
}

export async function buildFulltimeReportPayload(match: MatchState, coverUrl?: string | null) {
  const design = match.design ?? 'modern';
  const s1 = match.teams[1].score;
  const s2 = match.teams[2].score;
  const so = match.shootout;
  const agg = getAggregateScores(match);
  const aggWinner = getTwoLegWinnerTeam(match);
  const winnerText = agg
    ? so?.winnerTeam
      ? `🏆 **${match.teams[so.winnerTeam].name} Wins on Penalties (${so.scores[1]}-${so.scores[2]}) after ${agg[1]}-${agg[2]} Aggregate!**`
      : aggWinner
        ? `🏆 **${match.teams[aggWinner].name} Wins the 2-Legged Tie (${agg[1]}-${agg[2]} Agg • Leg 2: ${s1}-${s2})!**`
        : `🤝 **2-Legged Tie Level (${agg[1]}-${agg[2]} Agg)!**`
    : so?.winnerTeam
      ? `🏆 **${match.teams[so.winnerTeam].name} Wins on Penalties (${so.scores[1]}-${so.scores[2]})!**`
      : s1 > s2
        ? `🏆 **${match.teams[1].name} Wins!**`
        : s2 > s1
          ? `🏆 **${match.teams[2].name} Wins!**`
          : '🤝 **Draw!**';

  const entries = buildMatchPlayerReportEntries(match);
  const mvp = entries[0] ?? null;
  const mvpUserId = mvp?.stats.userId ?? null;
  const stamp = formatMatchReportStamp(match.finishedAt ?? Date.now());
  const timelineText = formatTimelineLines(match);

  const headerLines = [
    winnerText,
    mvp
      ? `⭐ **MOTM:** ${formatPlayerMention(match, mvp.stats.userId)} — Rating: \`${mvp.rating.toFixed(1)}\` • Impact: \`${mvp.impactPoints.toFixed(2)}\``
      : null,
  ];
  const tags = buildTopPerformerTags(match, entries);
  if (tags.length > 0) headerLines.push('', tags.join('\n'));

  if (design === 'legacy') {
    const scoreBuf = await renderLegacyScoreboardWebpAsync(match, 'FULLTIME', coverUrl);
    const files = [new AttachmentBuilder(scoreBuf, { name: 'scoreboard.webp' })];
    const heroEmbed = new EmbedBuilder()
      .setColor(0xfee75c)
      .setTitle('🏁 FULL TIME')
      .setDescription(
        `${winnerText}\n` +
          (mvp ? `${formatPlayerMention(match, mvp.stats.userId)} won the MVP!\n\n` : '\n') +
          timelineText,
      )
      .setImage('attachment://scoreboard.webp');

    const reportEmbed = new EmbedBuilder()
      .setColor(0xfee75c)
      .setTitle(`🏁 Full Time Report • ${match.teams[1].name} ${s1} - ${s2} ${match.teams[2].name}`)
      .setDescription(headerLines.filter(Boolean).join('\n'))
      .addFields(
        { name: `🔵 ${match.teams[1].name}`, value: buildTeamSection(match, entries, 1, mvpUserId), inline: false },
        { name: `🔴 ${match.teams[2].name}`, value: buildTeamSection(match, entries, 2, mvpUserId), inline: false },
      )
      .setFooter({ text: `Legacy Report | ID: ${stamp.id} | Match ID: ${match.id} • ${stamp.dateStr}` });

    if (mvp) {
      files.push(new AttachmentBuilder(renderLegacyRatingBox(mvp.rating), { name: 'rating_box.png' }));
      reportEmbed.setThumbnail('attachment://rating_box.png');
    }
    return { embeds: [heroEmbed, reportEmbed], files };
  }

  // Unified Blitz Football Full-Time Report (Monochrome UCL Full-Time Scoreboard + Report Embed)
  const scoreBuf = await renderLegacyScoreboardWebpAsync(match, 'FULLTIME', coverUrl);
  const files = [new AttachmentBuilder(scoreBuf, { name: 'scoreboard.webp' })];
  const mvpSlot = mvpUserId ? Object.values(match.slots).find((sl) => sl?.userId === mvpUserId) : undefined;

  const heroTitle = match.tournamentName
    ? `🏁 FULL TIME • ${match.tournamentName} • ${match.teams[1].name} ${s1} - ${s2} ${match.teams[2].name}`
    : `🏁 FULL TIME • ${match.teams[1].name} ${s1} - ${s2} ${match.teams[2].name}`;

  const heroEmbed = new EmbedBuilder()
    .setColor(0x0ea5e9)
    .setTitle(heroTitle)
    .setDescription(mvp ? `⭐ **Man of the Match:** ${formatPlayerMention(match, mvp.stats.userId)} (\`${mvp.rating.toFixed(1)}\` Rating)` : winnerText)
    .addFields({ name: '⏱️ Match Timeline', value: timelineText, inline: false })
    .setImage('attachment://scoreboard.webp');

  const reportEmbed = new EmbedBuilder()
    .setColor(0x22c55e)
    .setTitle(`📊 Full Time Report • ${match.teams[1].name} ${s1} - ${s2} ${match.teams[2].name}`)
    .setDescription(headerLines.filter(Boolean).join('\n'))
    .addFields(
      { name: `🔵 ${match.teams[1].name}`, value: buildTeamSection(match, entries, 1, mvpUserId), inline: false },
      { name: `🔴 ${match.teams[2].name}`, value: buildTeamSection(match, entries, 2, mvpUserId), inline: false },
    )
    .setFooter({ text: `${formatMatchTypeBadge(match)} | ID: ${stamp.id} | Match ID: ${match.id} • ${stamp.dateStr}` });

  if (mvpSlot?.avatarUrl) reportEmbed.setThumbnail(mvpSlot.avatarUrl);
  return { embeds: [heroEmbed, reportEmbed], files };
}

export function buildFulltimeRawStatsText(match: MatchState): string | null {
  const entries = buildMatchPlayerReportEntries(match);
  return entries.length > 0 ? formatRawBlitzStatsBlock(entries) : null;
}

export function buildFulltimeRawStatsPayload(match: MatchState) {
  const entries = buildMatchPlayerReportEntries(match);
  if (entries.length === 0) return null;
  const content = `${formatRawBlitzStatsBlock(entries)}\nMatch ID: \`${match.id}\` • Click a button below or reply **\`impact\`** for Match Impact!`;
  const btnRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`blitz_impact:${match.id}:me`)
      .setLabel('📊 Check My Impact')
      .setStyle(ButtonStyle.Primary),
  );
  const playerMenu = new StringSelectMenuBuilder()
    .setCustomId(`blitz_impact:${match.id}:pick`)
    .setPlaceholder('View Match Impact for any player...')
    .addOptions(
      entries.slice(0, 25).map((e) => ({
        label: `${e.stats.username} (${e.rating.toFixed(1)} Rating)`.slice(0, 100),
        description: `${e.stats.goals}G • ${e.stats.assists}A • ${e.stats.saves}S • Impact ${e.impactPoints.toFixed(1)}`.slice(0, 100),
        value: e.stats.userId,
      })),
    );
  return {
    content,
    components: [btnRow, new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(playerMenu)],
  };
}

