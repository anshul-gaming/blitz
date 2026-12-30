import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { formatMatchClock, formatMatchMinuteHeadline } from '../engine/clock.js';
import { getRequiredPlayerCount, is5v5Match } from '../engine/fiveVfiveEngine.js';
import { buildMatchPlayerReportEntries } from '../engine/matchStats.js';
import { computeMatchRankDelta } from '../engine/rankSystem.js';
import { ASSIST_EMOJI, GOAL_EMOJI } from '../engine/shopCatalog.js';
import { formatMatchTypeBadge, formatTwoLegBannerLine, getTeamCaptain, isTournamentMatch } from '../engine/stateMachine.js';
import { computePossessionPercentages, formatMinutesSeconds, getLobbyRemainingMs } from '../engine/venueHelper.js';
import { UI_THEME } from '../renderers/broadcastTheme.js';
import { resolveSafeDisplayName } from '../renderers/avatarCache.js';
import { renderTeamRatingsCard } from '../renderers/broadcastPlayerCanvas.js';
import { renderLegacyRatingBox } from '../renderers/profileCardCanvas.js';
import { buildMatchImpactFields } from './matchImpactService.js';
import { renderGoalLivescoreWebp } from '../renderers/goalScoreboardCanvas.js';
import { renderStadiumKickoffCard } from '../renderers/kickoffCardCanvas.js';
import { renderMatchdayCardAsync, renderMatchdayCardSync } from '../renderers/matchdayCanvas.js';
import type { EngineResult, MatchState } from '../types/match.js';
import { attachImageOverrideOrLocal, resolveStadiumImageKey } from './imageHelper.js';
import { buildCompactTeamField, buildRenameTeamsRow } from './lobbyEmbeds.js';
import { buildTournamentSetupRows } from './tournamentCommands.js';
import { formatPlayerMention } from './turnCommentary.js';

function assembleMatchCreatedEmbed(match: MatchState, botIconUrl?: string, lobbyImageUrl?: string | null) {
  const is5v5 = is5v5Match(match);
  const count = Object.keys(match.slots).length;
  const req = getRequiredPlayerCount(match);
  const sizeText = is5v5 ? '5v5' : '3v3';
  const badge = formatMatchTypeBadge(match);
  const isTourney = isTournamentMatch(match);
  const twoLegLine = formatTwoLegBannerLine(match);
  const v = match.matchVenue;
  const venueLine = v ? `\n🏟️ ${v.stadium} · ${v.weather} ${v.tempC}°C · Ref: ${v.referee}` : '';

  let subLine: string;
  if (match.tournamentKind === 'pending') {
    subLine = `Host <@${match.hostId}> created a **${sizeText} ${match.mode} (Hidden Rules)** lobby · Select **Casual** or **Official Tournament** below!`;
  } else if (match.tournamentKind === 'official' && match.tournamentName) {
    subLine = `**${match.tournamentName}** (**${sizeText} ${match.mode}**) · Host <@${match.hostId}> · Use \`/join\` (${count}/${req})`;
  } else if (isTourney || match.tournamentKind === 'casual') {
    subLine = `**${sizeText} ${match.mode} (Hidden Rules)** · Host <@${match.hostId}> · Use \`/join\` (${count}/${req})`;
  } else {
    subLine = `Lobby **${count}/${req}** · Host <@${match.hostId}> · Use \`/join\``;
  }

  const imageRef = lobbyImageUrl && /^https?:\/\//i.test(lobbyImageUrl.trim())
    ? lobbyImageUrl.trim()
    : 'attachment://lobby_matchday.png';

  return new EmbedBuilder()
    .setColor(UI_THEME.embedBrand)
    .setAuthor({ name: `Blitz Football · ${badge}`, iconURL: botIconUrl || undefined })
    .setTitle(`${match.teams[1].name} vs ${match.teams[2].name}`)
    .setDescription(
      [
        `${subLine}${venueLine}`,
        twoLegLine ? `${twoLegLine}\n*Aggregate tied after 90' goes straight to Penalty Shootout!*` : null,
      ].filter(Boolean).join('\n'),
    )
    .addFields(
      { name: `🔵 ${match.teams[1].name}`, value: buildCompactTeamField(match, 1), inline: true },
      { name: `🔴 ${match.teams[2].name}`, value: buildCompactTeamField(match, 2), inline: true },
    )
    .setImage(imageRef)
    .setFooter({ text: 'Use /lineup to refresh · /leave to exit' });
}

export function buildMatchCreatedPayload(
  match: MatchState,
  botIconUrl?: string,
  lobbyImageUrl?: string | null,
  tournamentNames: readonly string[] = [],
) {
  const hasCustom = Boolean(lobbyImageUrl && /^https?:\/\//i.test(lobbyImageUrl.trim()));
  const embed = assembleMatchCreatedEmbed(match, botIconUrl, lobbyImageUrl);
  const files = hasCustom ? [] : [new AttachmentBuilder(renderMatchdayCardSync(match), { name: 'lobby_matchday.png' })];
  const components =
    match.tournamentKind === 'pending'
      ? buildTournamentSetupRows(match.id, tournamentNames)
      : [buildRenameTeamsRow(match)];
  return { embeds: [embed], components, files };
}

export async function buildMatchCreatedPayloadAsync(
  match: MatchState,
  botIconUrl?: string,
  lobbyImageUrl?: string | null,
  tournamentNames: readonly string[] = [],
  crestUrls?: { t1?: string | null; t2?: string | null },
) {
  const hasCustom = Boolean(lobbyImageUrl && /^https?:\/\//i.test(lobbyImageUrl.trim()));
  const embed = assembleMatchCreatedEmbed(match, botIconUrl, lobbyImageUrl);
  const files = hasCustom
    ? []
    : [new AttachmentBuilder(await renderMatchdayCardAsync(match, { t1CrestUrl: crestUrls?.t1, t2CrestUrl: crestUrls?.t2 }), { name: 'lobby_matchday.png' })];
  const components =
    match.tournamentKind === 'pending'
      ? buildTournamentSetupRows(match.id, tournamentNames)
      : [buildRenameTeamsRow(match)];
  return { embeds: [embed], components, files };
}

export function buildVenueMatchPayload(match: MatchState, stadiumImageUrl?: string | null) {
  const v = match.matchVenue;
  if (!v) return null;
  const embed = new EmbedBuilder()
    .setColor(UI_THEME.embedBrand)
    .setTitle('Blitz Football Match')
    .setDescription(
      [
        `**${match.teams[1].name}** vs **${match.teams[2].name}**`,
        match.tournamentName ? `🏆 **Tournament:** ${match.tournamentName}` : null,
        '',
        `🌱 **Pitch:** ${v.pitch}`,
        `${v.weather === 'Rain' ? '🌧️' : v.weather === 'Clear Night' ? '🌙' : '☀️'} **Weather:** ${v.weather}`,
        `🌡️ **Temp:** ${v.tempC}°C`,
        `🕴️ **Referee:** ${v.referee}`,
        `🏟️ **Stadium:** ${v.stadium}`,
      ].filter((line): line is string => line !== null).join('\n'),
    );
  const files = attachImageOverrideOrLocal(embed, resolveStadiumImageKey(v.stadium), stadiumImageUrl, false);
  return { embeds: [embed], files };
}

export async function buildKickoffGraphicPayload(
  match: MatchState,
  overrides?: { kickoffBaseUrl?: string | null; t1CrestUrl?: string | null; t2CrestUrl?: string | null },
) {
  const koTeam = match.kickoffTeam ?? 1;
  const otherTeam = koTeam === 1 ? 2 : 1;
  const embed = new EmbedBuilder()
    .setColor(koTeam === 1 ? 0x3b82f6 : 0xef4444)
    .setTitle(`${koTeam === 1 ? '🔵' : '🔴'} Kick-Off!`)
    .setDescription(`**${match.teams[koTeam].name}** kicks off the 1st Half against **${match.teams[otherTeam].name}**`);

  try {
    const png = overrides?.kickoffBaseUrl
      ? await renderStadiumKickoffCard(match, overrides.kickoffBaseUrl)
      : await renderMatchdayCardAsync(match, { phase: 'KICKOFF', t1CrestUrl: overrides?.t1CrestUrl, t2CrestUrl: overrides?.t2CrestUrl });
    embed.setImage('attachment://kickoff.png');
    return { embeds: [embed], files: [new AttachmentBuilder(png, { name: 'kickoff.png' })] };
  } catch {
    const files = attachImageOverrideOrLocal(embed, 'kickoff_base', overrides?.kickoffBaseUrl, false);
    return { embeds: [embed], files };
  }
}

export function buildPossessionLine(match: MatchState): string {
  const pos = computePossessionPercentages(match);
  return `📊 **Possession:** ${match.teams[1].name} \`${pos.t1}%\` ─ \`${pos.t2}%\` ${match.teams[2].name}`;
}

export async function buildGoalLivescorePayload(
  match: MatchState,
  goal: NonNullable<EngineResult['triggeredGoal']>,
  events: string[],
  goalCoverUrl?: string | null,
  crestUrls?: { t1?: string | null; t2?: string | null },
) {
  const clockLabel = formatMatchMinuteHeadline(match);
  const scorerText = formatPlayerMention(match, goal.scorerId);
  const assistText = goal.assistId ? formatPlayerMention(match, goal.assistId) : 'Unassisted';
  const pos = computePossessionPercentages(match);
  const aggLine = formatTwoLegBannerLine(match);
  const extraLines = events.filter((e) => !e.includes('GOAL!!') && !(clockLabel.includes('+') && e.includes('Added Time')));

  const embed = new EmbedBuilder()
    .setColor(UI_THEME.embedLive)
    .setTitle(`GOAL! ${match.teams[1].name} ${match.teams[1].score} - ${match.teams[2].score} ${match.teams[2].name}`)
    .addFields(
      { name: `${GOAL_EMOJI} Scorer`, value: scorerText, inline: true },
      { name: `${ASSIST_EMOJI} Assist`, value: assistText, inline: true },
      { name: 'Possession', value: `${pos.t1}% - ${pos.t2}%`, inline: true },
    )
    .setFooter({ text: `${clockLabel} · ${match.teams[goal.scoringTeam].name}` });

  const notes = [aggLine, ...extraLines].filter(Boolean);
  if (notes.length > 0) embed.setDescription(notes.join('\n'));

  try {
    const buf = await renderGoalLivescoreWebp(match, goal, goalCoverUrl, crestUrls);
    embed.setImage('attachment://goal_scoreboard.webp');
    return { embeds: [embed], files: [new AttachmentBuilder(buf, { name: 'goal_scoreboard.webp' })] };
  } catch {
    return { embeds: [embed], files: [] };
  }
}

export function buildTimeLeftPayload(match: MatchState) {
  const ms = getLobbyRemainingMs(match);
  return {
    embeds: [
      new EmbedBuilder()
        .setColor(UI_THEME.embedBrand)
        .setTitle('⏳ Lobby Time Remaining')
        .setDescription(
          match.status === 'LOBBY' || match.status === 'READY'
            ? `Time remaining: **${formatMinutesSeconds(ms)}** (auto-closes after 16 minutes of inactivity).`
            : 'Match is already active (`IN_PROGRESS`).',
        ),
    ],
  };
}

const FULL_POS_NAME: Record<string, string> = { ATK: 'Attacker', MID: 'Midfielder', DEF: 'Defender' };
const POS_SORT_ORDER: Record<string, number> = { ATK: 0, MID: 1, DEF: 2 };

export async function buildRatingsBreakdownPayloads(match: MatchState, targetUserId?: string) {
  const entries = buildMatchPlayerReportEntries(match);
  const filtered = targetUserId ? entries.filter((e) => e.stats.userId === targetUserId) : entries;
  if (filtered.length === 0) return null;

  if (targetUserId) {
    const e = filtered[0]!;
    const s = e.stats;
    const sl = Object.values(match.slots).find((x) => x?.userId === s.userId);
    const displayName = resolveSafeDisplayName(sl?.displayName, s.username);
    const teamName = match.teams[s.team]?.name ?? `Team ${s.team}`;
    const rp = computeMatchRankDelta(e.impactPoints);
    const rpStr = rp >= 0 ? `+${rp}` : `${rp}`;
    const thumbName = `impact_${s.userId}.png`;
    const files: AttachmentBuilder[] = [new AttachmentBuilder(renderLegacyRatingBox(e.rating), { name: thumbName })];
    const embed = new EmbedBuilder()
      .setColor(e.rating >= 7 ? UI_THEME.embedLive : UI_THEME.embedWarning)
      .setAuthor({ name: `${displayName} · Match Impact`, iconURL: sl?.avatarUrl || undefined })
      .setThumbnail(`attachment://${thumbName}`)
      .setDescription(`Match Rating: **${e.rating.toFixed(1)} / 10** · Rank Change: **${rpStr} RP** · Impact: **${e.impactPoints.toFixed(1)} pts**`)
      .addFields(...buildMatchImpactFields(s))
      .setFooter({ text: `Blitz Football · ${teamName} · Match ${match.id}` });
    files.push(...attachImageOverrideOrLocal(embed, 'match_impact_cover', null, false));
    return { embeds: [embed], files };
  }

  const embeds: EmbedBuilder[] = [];
  const files: AttachmentBuilder[] = [];

  for (const teamId of [1, 2] as const) {
    const teamEntries = filtered
      .filter((e) => e.stats.team === teamId)
      .sort((a, b) => {
        const sa = Object.values(match.slots).find((x) => x?.userId === a.stats.userId);
        const sb = Object.values(match.slots).find((x) => x?.userId === b.stats.userId);
        return (POS_SORT_ORDER[sa?.position ?? 'DEF'] ?? 9) - (POS_SORT_ORDER[sb?.position ?? 'DEF'] ?? 9);
      });
    if (teamEntries.length === 0) continue;

    const rows = teamEntries.map((e) => {
      const sl = Object.values(match.slots).find((x) => x?.userId === e.stats.userId);
      const posName = sl?.role5v5 ?? FULL_POS_NAME[sl?.position ?? ''] ?? sl?.position ?? 'Player';
      return {
        roleLabel: `Team ${teamId} ${posName}`,
        displayName: resolveSafeDisplayName(sl?.displayName, e.stats.username),
        rating: e.rating,
      };
    });
    const fileName = `ratings_team${teamId}.png`;
    files.push(new AttachmentBuilder(renderTeamRatingsCard({ players: rows }), { name: fileName }));
    embeds.push(
      new EmbedBuilder()
        .setColor(teamId === 1 ? UI_THEME.brandBlue : UI_THEME.embedDanger)
        .setTitle(`${teamId === 1 ? '🔵' : '🔴'} ${match.teams[teamId].name} · Match Ratings`)
        .setImage(`attachment://${fileName}`),
    );
  }

  return { embeds, files };
}

export function buildHalftimePayload(match: MatchState, resumeUnixSec: number) {
  const cap1 = getTeamCaptain(match, 1);
  const cap2 = getTeamCaptain(match, 2);
  const r1 = Boolean(match.halfTimeReady?.[1] ?? cap1.userId.startsWith('bot_'));
  const r2 = Boolean(match.halfTimeReady?.[2] ?? cap2.userId.startsWith('bot_'));
  const agreedCount = (r1 ? 1 : 0) + (r2 ? 1 : 0);
  const kind = match.halfTimeKind ?? 'HT';
  const startVerb = kind === 'ET_BREAK' ? 'Extra Time begins' : kind === 'ET_HALFTIME' ? 'ET 2nd Half begins' : 'Auto-resumes';
  const agreeLabel = kind === 'ET_BREAK' ? `Agree to Start ET (${agreedCount}/2)` : kind === 'ET_HALFTIME' ? `Agree to Resume ET (${agreedCount}/2)` : `Agree to Resume (${agreedCount}/2)`;
  const forceLabel = kind === 'ET_BREAK' ? 'Force Start ET (Host)' : 'Force Resume (Host)';
  const embed = new EmbedBuilder()
    .setColor(UI_THEME.embedWarning)
    .setAuthor({ name: formatMatchClock(match) })
    .setDescription(
      [
        `${startVerb} <t:${resumeUnixSec}:R> · Intra-team \`/swap\` & \`/sub\` enabled.`,
        `**${match.teams[1].name}** (${formatPlayerMention(match, cap1.userId)}): ${r1 ? '✅ Ready' : '⏳ Waiting'} · **${match.teams[2].name}** (${formatPlayerMention(match, cap2.userId)}): ${r2 ? '✅ Ready' : '⏳ Waiting'}`,
      ].join('\n'),
    );
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`blitz:${match.id}:ht_agree`).setLabel(agreeLabel).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`blitz:${match.id}:halftime_resume`).setLabel(forceLabel).setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row] };
}
