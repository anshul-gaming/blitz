import { AttachmentBuilder, EmbedBuilder } from 'discord.js';
import {
  buildMatchPlayerReportEntries,
  formatMatchReportStamp,
  formatRawBlitzStatsBlock,
  type PlayerMatchReportEntry,
} from '../engine/matchStats.js';
import { formatMatchTypeBadge } from '../engine/stateMachine.js';
import { getAggregateScores, getTwoLegWinnerTeam } from '../engine/twoLegEngine.js';
import { UI_THEME } from '../renderers/broadcastTheme.js';
import { renderScoreboardCardAsync } from '../renderers/broadcastMatchCanvas.js';
import type { MatchState, TeamId } from '../types/match.js';
import { formatPlayerMention } from './turnCommentary.js';

function clampFieldValue(raw: string, limit = 1020): string {
  if (raw.length <= limit) return raw;
  const lines = raw.split('\n');
  const kept: string[] = [];
  for (const l of lines) {
    if (kept.join('\n').length + l.length + 24 > limit) break;
    kept.push(l);
  }
  const omitted = lines.length - kept.length;
  return omitted > 0 ? `${kept.join('\n')}\n*+${omitted} more player(s)*` : raw.slice(0, limit);
}

function buildTeamSection(match: MatchState, entries: PlayerMatchReportEntry[], team: TeamId, mvpUserId: string | null): string {
  const teamEntries = entries.filter((e) => e.stats.team === team);
  if (teamEntries.length === 0) return '*No stats recorded*';
  const raw = teamEntries
    .map((e) => {
      const s = e.stats;
      const star = s.userId === mvpUserId ? '⭐ ' : '';
      return `${star}${formatPlayerMention(match, s.userId)} (**${e.rating.toFixed(1)}**) · ${s.goals}G ${s.assists}A ${s.shotsTaken}ST ${s.passesCompleted}P ${s.possessionWon}PW ${s.saves}S`;
    })
    .join('\n');
  return clampFieldValue(raw);
}

export async function buildFulltimeReportPayload(
  match: MatchState,
  _coverUrl?: string | null,
  crestUrls?: { t1?: string | null; t2?: string | null },
) {
  const s1 = match.teams[1].score;
  const s2 = match.teams[2].score;
  const so = match.shootout;
  const agg = getAggregateScores(match);
  const aggWinner = getTwoLegWinnerTeam(match);

  const winnerLine = agg
    ? so?.winnerTeam
      ? `🏆 **${match.teams[so.winnerTeam].name}** win **${so.scores[1]}-${so.scores[2]}** on penalties (**${agg[1]}-${agg[2]} Agg**)`
      : aggWinner
        ? `🏆 **${match.teams[aggWinner].name}** win the 2-Legged Tie (**${agg[1]}-${agg[2]} Agg** · Leg 2: **${s1}-${s2}**)`
        : `🤝 **2-Legged Tie Level (${agg[1]}-${agg[2]} Agg)**`
    : so?.winnerTeam
      ? `🏆 **${match.teams[so.winnerTeam].name}** win **${so.scores[1]}-${so.scores[2]}**${so.round > 5 ? ' (Sudden Death)' : ' on penalties'}`
      : s1 > s2
        ? `🏆 **${match.teams[1].name}** win **${s1}-${s2}**`
        : s2 > s1
          ? `🏆 **${match.teams[2].name}** win **${s2}-${s1}**`
          : `🤝 Draw (**${s1}-${s2}**)`;

  const entries = buildMatchPlayerReportEntries(match);
  const mvp = entries[0] ?? null;
  const mvpUserId = mvp?.stats.userId ?? null;
  const stamp = formatMatchReportStamp(match.finishedAt ?? Date.now());
  const mvpSlot = mvpUserId ? Object.values(match.slots).find((sl) => sl?.userId === mvpUserId) : undefined;
  const mvpMeta = mvp
    ? { name: mvpSlot?.displayName ?? mvp.stats.username, rating: mvp.rating, team: mvp.stats.team }
    : null;

  const scoreBuf = await renderScoreboardCardAsync(match, 'FULLTIME', mvpMeta, crestUrls, 'webp');
  const files = [new AttachmentBuilder(scoreBuf, { name: 'scoreboard.webp' })];
  const mvpLine = mvp ? `\n⭐ MOTM: ${formatPlayerMention(match, mvp.stats.userId)} (**${mvp.rating.toFixed(1)}**)` : '';

  const embed = new EmbedBuilder()
    .setColor(UI_THEME.embedLive)
    .setAuthor({ name: `Full Time · ${formatMatchTypeBadge(match)}` })
    .setTitle(`${match.teams[1].name} ${s1} - ${s2} ${match.teams[2].name}`)
    .setDescription(`${winnerLine}${mvpLine}`)
    .addFields(
      { name: `🔵 ${match.teams[1].name}`, value: buildTeamSection(match, entries, 1, mvpUserId), inline: false },
      { name: `🔴 ${match.teams[2].name}`, value: buildTeamSection(match, entries, 2, mvpUserId), inline: false },
    )
    .setImage('attachment://scoreboard.webp')
    .setFooter({ text: `${formatMatchTypeBadge(match)} | ID: ${stamp.id} | Match ID: ${match.id} • ${stamp.dateStr} · Reply "impact"` });

  return { embeds: [embed], files };
}

export function buildFulltimeRawStatsText(match: MatchState): string | null {
  const entries = buildMatchPlayerReportEntries(match);
  return entries.length > 0 ? formatRawBlitzStatsBlock(entries) : null;
}

export function buildFulltimeRawStatsPayload(match: MatchState) {
  const text = buildFulltimeRawStatsText(match);
  return text ? { content: text } : null;
}
