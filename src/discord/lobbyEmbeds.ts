import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { formatMatchClock } from '../engine/clock.js';
import { getRequiredPlayerCount, is5v5Match } from '../engine/fiveVfiveEngine.js';
import { buildMatchPlayerReportEntries, calculateAverageRating } from '../engine/matchStats.js';
import {
  canShowLivescore, formatMatchTypeBadge, formatTwoLegBannerLine, getPrimaryCaptainSlotNumber, getSlot, getTeamCaptain,
} from '../engine/stateMachine.js';
import { computePossessionPercentages } from '../engine/venueHelper.js';
import { UI_THEME } from '../renderers/broadcastTheme.js';
import { renderScoreboardCardAsync, renderScoreboardCardSync } from '../renderers/broadcastMatchCanvas.js';
import { renderMatchdayCardAsync, renderMatchdayCardSync } from '../renderers/matchdayCanvas.js';
import type { CareerStatsRow } from '../storage/types.js';
import type { MatchState, SlotNumber, TeamId } from '../types/match.js';
import { buildFulltimeReportPayload } from './matchReport.js';
import { buildHalftimePayload } from './matchPreGameEmbeds.js';
import { formatPlayerMention } from './turnCommentary.js';
export {
  buildCaptainChangeNoticeText,
  buildHostChangeNoticeText,
  buildJoinNoticeText,
  buildLeaveNoticeText,
  buildSwapNoticeText,
  buildTeamRenameNoticeText,
} from './lobbyNotices.js';

export function buildCompactTeamField(match: MatchState, teamId: TeamId): string {
  const is5v5 = is5v5Match(match);
  const start = teamId === 1 ? 1 : is5v5 ? 6 : 4;
  const count = is5v5 ? 5 : 3;
  const capSlot = getPrimaryCaptainSlotNumber(match, teamId);
  const lines: string[] = [];

  for (let i = 0; i < count; i++) {
    const sn = (start + i) as SlotNumber;
    const sl = match.slots[sn];
    const defaultPos = i === 0 ? 'ATK' : i === 1 ? 'MID' : 'DEF';
    const roleTag = sl?.role5v5 ?? sl?.position ?? defaultPos;
    if (!sl) {
      lines.push(`\`${roleTag}\` Open`);
      continue;
    }
    const marks = [
      sn === capSlot ? '🧢' : '',
      sl.userId === match.hostId ? '👑' : '',
      sl.warningCard ? '🟨' : '',
      sl.wasSubbedIn ? '🔁' : '',
    ].filter(Boolean).join('');
    lines.push(`\`${roleTag}\` ${formatPlayerMention(match, sl.userId)}${marks ? ` ${marks}` : ''}`);
  }
  return lines.join('\n');
}

export function buildRenameTeamsRow(match: MatchState): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`blitz:${match.id}:rename_team:1`)
      .setLabel(`🏷️ Rename ${match.teams[1].name.slice(0, 22)}`)
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`blitz:${match.id}:rename_team:2`)
      .setLabel(`🏷️ Rename ${match.teams[2].name.slice(0, 22)}`)
      .setStyle(ButtonStyle.Danger),
  );
}

export function buildLobbyEmbed(match: MatchState, customImageUrl?: string | null): EmbedBuilder {
  const count = Object.keys(match.slots).length;
  const req = getRequiredPlayerCount(match);
  const badge = formatMatchTypeBadge(match);
  const v = match.matchVenue;
  const aggLine = formatTwoLegBannerLine(match);
  const statusLine = count >= req
    ? `Lobby full (**${count}/${req}**) · Host ${formatPlayerMention(match, match.hostId)} run \`/toss\``
    : `Lobby **${count}/${req}** · Host ${formatPlayerMention(match, match.hostId)} · Use \`/join\``;
  const venueLine = v ? `\n🏟️ ${v.stadium} · ${v.weather} ${v.tempC}°C · Ref: ${v.referee}` : '';
  const imageRef = customImageUrl && /^https?:\/\//i.test(customImageUrl.trim())
    ? customImageUrl.trim()
    : 'attachment://lobby_matchday.png';

  return new EmbedBuilder()
    .setColor(UI_THEME.embedBrand)
    .setAuthor({ name: `Blitz Football · ${badge}` })
    .setTitle(`${match.teams[1].name} vs ${match.teams[2].name}`)
    .setDescription([statusLine + venueLine, aggLine].filter(Boolean).join('\n'))
    .addFields(
      { name: `🔵 ${match.teams[1].name}`, value: buildCompactTeamField(match, 1), inline: true },
      { name: `🔴 ${match.teams[2].name}`, value: buildCompactTeamField(match, 2), inline: true },
    )
    .setImage(imageRef)
    .setFooter({ text: 'Use /lineup to refresh · /leave to exit' });
}

export function buildLobbyPayload(match: MatchState, banner?: string, lobbyImageUrl?: string | null) {
  const hasCustom = Boolean(lobbyImageUrl && /^https?:\/\//i.test(lobbyImageUrl.trim()));
  const embed = buildLobbyEmbed(match, lobbyImageUrl);
  const files = hasCustom ? [] : [new AttachmentBuilder(renderMatchdayCardSync(match), { name: 'lobby_matchday.png' })];
  return { content: banner ?? undefined, embeds: [embed], components: [buildRenameTeamsRow(match)], files };
}

export async function buildLobbyPayloadAsync(
  match: MatchState,
  banner?: string,
  lobbyImageUrl?: string | null,
  crestUrls?: { t1?: string | null; t2?: string | null },
) {
  const hasCustom = Boolean(lobbyImageUrl && /^https?:\/\//i.test(lobbyImageUrl.trim()));
  const embed = buildLobbyEmbed(match, lobbyImageUrl);
  const files = hasCustom
    ? []
    : [new AttachmentBuilder(await renderMatchdayCardAsync(match, { t1CrestUrl: crestUrls?.t1, t2CrestUrl: crestUrls?.t2 }), { name: 'lobby_matchday.png' })];
  return { content: banner ?? undefined, embeds: [embed], components: [buildRenameTeamsRow(match)], files };
}

export function buildLineupEmbed(match: MatchState): EmbedBuilder {
  const badge = formatMatchTypeBadge(match);
  const isLive = match.status !== 'LOBBY' && match.status !== 'READY';
  const clockText = isLive ? formatMatchClock(match) : 'Pre Match';
  const headline = isLive
    ? `${match.teams[1].name} ${match.teams[1].score} - ${match.teams[2].score} ${match.teams[2].name}`
    : `${match.teams[1].name} vs ${match.teams[2].name}`;
  const aggLine = formatTwoLegBannerLine(match);
  const hostSlot = Object.values(match.slots).find((s) => s?.userId === match.hostId);

  const embed = new EmbedBuilder()
    .setColor(UI_THEME.embedBrand)
    .setAuthor({ name: `Lineup · ${badge} · ${clockText}` })
    .setTitle(headline)
    .addFields(
      { name: `🔵 ${match.teams[1].name}`, value: buildCompactTeamField(match, 1), inline: true },
      { name: `🔴 ${match.teams[2].name}`, value: buildCompactTeamField(match, 2), inline: true },
    )
    .setFooter({ text: `Host: ${hostSlot?.displayName ?? 'Host'} · /livescore for scoreboard` });
  if (aggLine) embed.setDescription(aggLine);
  return embed;
}

export function buildLineupPayload(match: MatchState, _lobbyImageUrl?: string | null) {
  return { embeds: [buildLineupEmbed(match)], components: [buildRenameTeamsRow(match)], files: [] };
}

function getTopPerformer(match: MatchState) {
  const leader = buildMatchPlayerReportEntries(match)[0];
  if (!leader) return null;
  const sl = Object.values(match.slots).find((x) => x?.userId === leader.stats.userId);
  return { name: sl?.displayName ?? leader.stats.username, rating: leader.rating, team: leader.stats.team };
}

function assembleLivescorePayload(match: MatchState, scoreboardBuf: Buffer, banner?: string) {
  const attachment = new AttachmentBuilder(scoreboardBuf, { name: 'scoreboard.webp' });
  const badge = formatMatchTypeBadge(match);
  const clockText = match.status === 'READY' || match.status === 'LOBBY' ? 'Pre Match' : formatMatchClock(match);
  const pos = computePossessionPercentages(match);
  const statusTag = match.status === 'HALFTIME' ? '⏸️ HALF TIME' : match.status === 'READY' ? '⏳ READY' : '🔴 LIVE';
  const aggLine = formatTwoLegBannerLine(match);
  const desc = [banner, aggLine, `📊 Possession: **${pos.t1}% - ${pos.t2}%**`].filter(Boolean).join('\n');

  const embed = new EmbedBuilder()
    .setColor(match.status === 'HALFTIME' ? UI_THEME.embedWarning : UI_THEME.embedLive)
    .setAuthor({ name: `${badge} · ${clockText}` })
    .setTitle(`${statusTag}  ·  ${match.teams[1].name} ${match.teams[1].score} - ${match.teams[2].score} ${match.teams[2].name}`)
    .setDescription(desc)
    .addFields(
      { name: `🔵 ${match.teams[1].name}`, value: buildCompactTeamField(match, 1), inline: true },
      { name: `🔴 ${match.teams[2].name}`, value: buildCompactTeamField(match, 2), inline: true },
    )
    .setImage('attachment://scoreboard.webp')
    .setFooter({ text: `Match ${match.id} · Blitz Football` });
  const components = match.status === 'FINISHED' || match.status === 'YEETED' ? [] : [buildRenameTeamsRow(match)];
  return { embeds: [embed], files: [attachment], components };
}

export function buildLivescorePayload(match: MatchState, banner?: string) {
  const phase = match.status === 'HALFTIME' ? 'HALFTIME' : match.status === 'FINISHED' ? 'FULLTIME' : 'LIVE';
  return assembleLivescorePayload(match, renderScoreboardCardSync(match, phase, getTopPerformer(match), undefined, 'webp'), banner);
}

export async function buildLivescorePayloadAsync(
  match: MatchState,
  banner?: string,
  _scoreboardCoverUrl?: string | null,
  crestUrls?: { t1?: string | null; t2?: string | null },
) {
  const phase = match.status === 'HALFTIME' ? 'HALFTIME' : match.status === 'FINISHED' ? 'FULLTIME' : 'LIVE';
  const buf = await renderScoreboardCardAsync(match, phase, getTopPerformer(match), crestUrls, 'webp');
  return assembleLivescorePayload(match, buf, banner);
}

export function buildLineupOrLivescorePayload(match: MatchState, banner?: string, lobbyImageUrl?: string | null) {
  return canShowLivescore(match) ? buildLivescorePayload(match, banner) : buildLobbyPayload(match, banner, lobbyImageUrl);
}

export async function buildLineupOrLivescorePayloadAsync(
  match: MatchState,
  banner?: string,
  lobbyImageUrl?: string | null,
  scoreboardCoverUrl?: string | null,
  crestUrls?: { t1?: string | null; t2?: string | null },
) {
  return canShowLivescore(match)
    ? buildLivescorePayloadAsync(match, banner, scoreboardCoverUrl, crestUrls)
    : buildLobbyPayloadAsync(match, banner, lobbyImageUrl, crestUrls);
}

export function buildStartPingsText(match: MatchState): string {
  const p = (id: string) => formatPlayerMention(match, id);
  if (is5v5Match(match)) {
    const t1 = [1, 2, 3, 4, 5].map((n) => match.slots[n as SlotNumber]?.userId).filter((id): id is string => Boolean(id)).map(p);
    const t2 = [6, 7, 8, 9, 10].map((n) => match.slots[n as SlotNumber]?.userId).filter((id): id is string => Boolean(id)).map(p);
    return `Team 1: ${t1.join(' • ')}\nTeam 2: ${t2.join(' • ')}`;
  }
  return [
    `${p(getSlot(match, 1, 'ATK').userId)} | ${p(getSlot(match, 2, 'ATK').userId)}`,
    `${p(getSlot(match, 1, 'MID').userId)} | ${p(getSlot(match, 2, 'MID').userId)}`,
    `${p(getSlot(match, 1, 'DEF').userId)} | ${p(getSlot(match, 2, 'DEF').userId)}`,
  ].join('\n');
}

export function buildYeetConfirmPayload(match: MatchState) {
  const embed = new EmbedBuilder().setColor(UI_THEME.embedDanger).setTitle('⚠️ Cancel Match?');
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`blitz:${match.id}:yeet_yes`).setLabel('Yes').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`blitz:${match.id}:yeet_no`).setLabel('No').setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row] };
}

export function buildTossChoicePayload(match: MatchState) {
  const winnerTeam = match.toss.winnerTeam!;
  const captain = getTeamCaptain(match, winnerTeam);
  const embed = new EmbedBuilder()
    .setColor(UI_THEME.embedWarning)
    .setTitle('🪙 Coin Toss')
    .setDescription(`**${match.teams[winnerTeam].name}** won! ${formatPlayerMention(match, captain.userId)} pick **Centre** (1st half) or **Side** (2nd half).`);

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`blitz:${match.id}:toss_centre`).setLabel('Centre').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`blitz:${match.id}:toss_side`).setLabel('Side').setStyle(ButtonStyle.Success),
  );
  return { content: formatPlayerMention(match, captain.userId), embeds: [embed], components: [row] };
}

export { buildHalftimePayload };

export function buildFulltimeSummaryPayload(match: MatchState, coverUrl?: string | null, crestUrls?: { t1?: string | null; t2?: string | null }) {
  return buildFulltimeReportPayload(match, coverUrl, crestUrls);
}

export function buildStatsEmbed(username: string, row: CareerStatsRow | null): EmbedBuilder {
  if (!row) return new EmbedBuilder().setColor(UI_THEME.embedNeutral).setTitle(`📊 ${username}`).setDescription('No matches recorded yet.');
  const avgRating = calculateAverageRating(row.impactPoints, row.matchesPlayed);
  return new EmbedBuilder()
    .setColor(UI_THEME.embedBrand)
    .setTitle(`📊 ${row.username}`)
    .setDescription(
      `Matches: **${row.matchesPlayed}** (${row.wins}W-${row.draws}D-${row.losses}L) · Avg Rating: **${avgRating}**\n` +
        `Goals / Assists: **${row.goals} / ${row.assists}** · Shots: **${row.shotsTaken}**\n` +
        `Saves: **${row.saves}** · Interceptions: **${row.interceptions}** · Tackles: **${row.tacklesWon}**`,
    );
}

export const SUPPORT_SERVER_URL = 'https://discord.gg/JaxNcfbrc4';

export function buildHelpEmbed(urls?: { privacyUrl?: string; termsUrl?: string }): EmbedBuilder {
  const privacy = urls?.privacyUrl?.trim();
  const terms = urls?.termsUrl?.trim();
  const policyParts = [
    privacy ? `[Privacy Policy](${privacy})` : 'Click **Privacy Policy** below',
    terms ? `[Terms of Service](${terms})` : 'Click **Terms of Service** below',
    `[Support Server](${SUPPORT_SERVER_URL})`,
  ];
  return new EmbedBuilder()
    .setColor(UI_THEME.embedNeutral)
    .setTitle('Blitz Football Commands')
    .addFields(
      { name: 'Match Play', value: '`/create` `/join` `/leave` `/kick` `/lfm` `/lineup` `/livescore` `/ratings` `/penalty`', inline: false },
      { name: 'Tactics & Captains', value: '`/toss` `/start` `/swap` `/sub` `/subconfirm` `/ctn` `/ch` `/cc` `/formation` `/yeet` `/twoleg`', inline: false },
      { name: 'Profile & Ranks', value: '`/profile` `/rank` `/stats` `/tprofile` `/badges` `/leaderboard` `/design`', inline: false },
      { name: 'Economy & Quests', value: '`/bal` `/give` `/cd` `/daily` `/weekly` `/monthly` `/vote` `/reminders` `/shop` `/buy` `/inv` `/celebration` `/quests`', inline: false },
      { name: 'Community & Staff', value: '`/predict` `/fantasy` `/tournament` `/halloffame` `/lfmadmin` `/gif` `/image` `/lock` `/botadmin` `/econadmin` `/shopadmin` `/questadmin` `/badgeadmin` `/profileadmin` `/voteadmin` `/predictadmin` `/logsetup`', inline: false },
      {
        name: 'Policies & Support',
        value: policyParts.join(' • '),
        inline: false,
      },
    )
    .setFooter({ text: 'Use /botadmin for server permissions & staff commands' });
}
