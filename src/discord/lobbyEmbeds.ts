import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { formatMatchClock } from '../engine/clock.js';
import { getRequiredPlayerCount, is5v5Match } from '../engine/fiveVfiveEngine.js';
import { ROLE5V5_DISPLAY } from '../engine/fiveVfiveTables.js';
import { ATK_EMOJI, DEF_EMOJI, MID_EMOJI } from '../engine/shopCatalog.js';
import { calculateAverageRating } from '../engine/matchStats.js';
import {
  canShowLivescore, formatMatchTypeBadge, formatTwoLegBannerLine, getPrimaryCaptainSlotNumber, getSlot, getTeamCaptain, isTournamentMatch,
} from '../engine/stateMachine.js';
import { computePossessionPercentages } from '../engine/venueHelper.js';
import { renderLegacyScoreboardWebp, renderLegacyScoreboardWebpAsync } from '../renderers/legacyScoreboardCanvas.js';
import type { CareerStatsRow, LeaderboardMetric } from '../storage/types.js';
import type { MatchState, SlotNumber } from '../types/match.js';
import { buildFulltimeReportPayload } from './matchReport.js';
import { buildHalftimePayload } from './matchPreGameEmbeds.js';
import { attachLobbyModeImage } from './shootoutEmbeds.js';
import { formatPlayerMention } from './turnCommentary.js';

function formatLineupSlot(match: MatchState, slotNum: SlotNumber, roleLabel: string): string {
  const slot = match.slots[slotNum];
  if (!slot) return `**${roleLabel}**\n*Waiting for player*`;
  const isCap = getPrimaryCaptainSlotNumber(match, slot.team) === slotNum;
  const isHost = slot.userId === match.hostId;
  const badges = [isCap ? '🧢' : '', isHost ? '👑' : '', slot.warningCard ? '🟨' : '', slot.wasSubbedIn ? '🔁' : '']
    .filter(Boolean)
    .join(' ');
  return `**${roleLabel}**\n${formatPlayerMention(match, slot.userId)}${badges ? ` ${badges}` : ''}`;
}

function buildVerticalLineupDescription(match: MatchState, subtitle: string): string {
  const is5v5 = is5v5Match(match);
  const t1Lines = is5v5
    ? [1, 2, 3, 4, 5].map((n) => {
        const s = match.slots[n as SlotNumber];
        const roleLabel = `#${n} • ${ROLE5V5_DISPLAY[s?.role5v5 ?? 'LW'] ?? `Slot ${n}`}:`;
        return formatLineupSlot(match, n as SlotNumber, roleLabel);
      }).join('\n\n')
    : [
        formatLineupSlot(match, 1, `#1 • ${ATK_EMOJI} Attack:`),
        formatLineupSlot(match, 2, `#2 • ${MID_EMOJI} Midfield:`),
        formatLineupSlot(match, 3, `#3 • ${DEF_EMOJI} Defence:`),
      ].join('\n\n');
  const t2Lines = is5v5
    ? [6, 7, 8, 9, 10].map((n) => {
        const s = match.slots[n as SlotNumber];
        const roleLabel = `#${n} • ${ROLE5V5_DISPLAY[s?.role5v5 ?? 'LW'] ?? `Slot ${n}`}:`;
        return formatLineupSlot(match, n as SlotNumber, roleLabel);
      }).join('\n\n')
    : [
        formatLineupSlot(match, 4, `#4 • ${ATK_EMOJI} Attack:`),
        formatLineupSlot(match, 5, `#5 • ${MID_EMOJI} Midfield:`),
        formatLineupSlot(match, 6, `#6 • ${DEF_EMOJI} Defence:`),
      ].join('\n\n');

  const sizeTag = is5v5 ? ' 5v5' : '';
  const isTourney = isTournamentMatch(match);
  const modeBadge =
    match.tournamentKind === 'official' && match.tournamentName
      ? `${match.tournamentName.toUpperCase()} (${match.mode.toUpperCase()}${sizeTag}) 🏆`
      : match.tournamentKind === 'casual'
        ? `${match.mode.toUpperCase()}${sizeTag} • CASUAL (HIDDEN)`
        : match.mode === 'Tournament'
          ? `TOURNAMENT${sizeTag} 🏆`
          : match.mode === 'Knockout'
            ? (isTourney ? `KNOCKOUT${sizeTag} • TOURNAMENT 🏆` : `KNOCKOUT${sizeTag} 🔥 • CASUAL`)
            : (isTourney ? `CLASSIC${sizeTag} • TOURNAMENT 🏆` : `CLASSIC${sizeTag} ⚡ • CASUAL`);
  const timeText =
    match.status === 'LOBBY' || match.status === 'READY' ? '⏱️ Pre Match' : formatMatchClock(match);
  const pos = computePossessionPercentages(match);
  const topTitle = match.status === 'LOBBY' ? '### 🏟️ Match Lobby' : '### 🔥 Live Match Score!';

  const aggLine = formatTwoLegBannerLine(match);

  return [
    topTitle,
    subtitle,
    aggLine,
    '',
    `# ${match.teams[1].name} Lineup`,
    t1Lines,
    '',
    `# ${match.teams[2].name} Lineup`,
    t2Lines,
    '',
    '## Game Mode :',
    `## ${modeBadge}`,
    '',
    '## Game Time :',
    `# → ${timeText}`,
    '',
    `📊 **Possession:** ${pos.t1}% ─ ${pos.t2}%`,
    '',
    `## ${match.teams[1].name} - ${match.teams[1].score}`,
    `## ${match.teams[2].name} - ${match.teams[2].score}`,
  ].filter((line): line is string => line !== null).join('\n');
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

export function buildLobbyEmbed(match: MatchState): EmbedBuilder {
  const count = Object.keys(match.slots).length;
  const req = getRequiredPlayerCount(match);
  const titleMode = formatMatchTypeBadge(match);
  const sub =
    count >= req
      ? `All **${count}/${req}** slots filled! Run \`/toss\` then \`/start\`.`
      : `Lobby **${count}/${req}** • Host: <@${match.hostId}> • Use \`/join\` to enter`;

  return new EmbedBuilder()
    .setColor(0x0ea5e9)
    .setTitle(`⚡ Blitz Soccer ${titleMode} (${count}/${req})`)
    .setDescription(buildVerticalLineupDescription(match, sub));
}

export function buildLobbyPayload(match: MatchState, banner?: string, lobbyImageUrl?: string | null) {
  const embed = buildLobbyEmbed(match);
  const files = attachLobbyModeImage(match, embed, lobbyImageUrl);
  return {
    content: banner ?? undefined,
    embeds: [embed],
    components: [buildRenameTeamsRow(match)],
    files,
  };
}

export function buildLineupEmbed(match: MatchState): EmbedBuilder {
  if (match.status === 'LOBBY') return buildLobbyEmbed(match);
  const design = match.design ?? 'modern';
  const sub = `Mode: **${formatMatchTypeBadge(match)}** • Host: <@${match.hostId}> • Rename teams with \`/ctn\` or buttons below`;
  return new EmbedBuilder()
    .setColor(design === 'legacy' ? 0x5865f2 : 0x0ea5e9)
    .setTitle(`📋 Current Lineup • ${match.teams[1].name} ${match.teams[1].score} - ${match.teams[2].score} ${match.teams[2].name}`)
    .setDescription(buildVerticalLineupDescription(match, sub));
}

export function buildLineupPayload(match: MatchState, lobbyImageUrl?: string | null) {
  if (match.status === 'LOBBY') return buildLobbyPayload(match, undefined, lobbyImageUrl);
  return { embeds: [buildLineupEmbed(match)], components: [buildRenameTeamsRow(match)], files: [] };
}

function assembleLivescorePayload(match: MatchState, scoreboardBuf: Buffer, banner?: string) {
  const attachment = new AttachmentBuilder(scoreboardBuf, { name: 'scoreboard.webp' });
  const sub = banner ?? (match.status === 'READY'
    ? (match.toss.firstHalfKickoffTeam ? 'Here are the lineups for the game! Host should use `/start` to start the game!' : 'Here are the lineups! Run `/toss` then `/start`.')
    : `${match.teams[1].name} ${match.teams[1].score} - ${match.teams[2].score} ${match.teams[2].name}`);
  const embed = new EmbedBuilder()
    .setColor(0x0ea5e9)
    .setDescription(buildVerticalLineupDescription(match, sub))
    .setImage('attachment://scoreboard.webp')
    .setFooter({ text: 'Blitz Soccer • Scoreboard' });
  const components = match.status === 'FINISHED' || match.status === 'YEETED' ? [] : [buildRenameTeamsRow(match)];
  return { embeds: [embed], files: [attachment], components };
}

export function buildLivescorePayload(match: MatchState, banner?: string) {
  const buf = renderLegacyScoreboardWebp(match);
  return assembleLivescorePayload(match, buf, banner);
}

export async function buildLivescorePayloadAsync(match: MatchState, banner?: string, scoreboardCoverUrl?: string | null) {
  const buf = await renderLegacyScoreboardWebpAsync(match, undefined, scoreboardCoverUrl);
  return assembleLivescorePayload(match, buf, banner);
}

export function buildLineupOrLivescorePayload(match: MatchState, banner?: string, lobbyImageUrl?: string | null) {
  return canShowLivescore(match) ? buildLivescorePayload(match, banner) : buildLobbyPayload(match, banner, lobbyImageUrl);
}

export async function buildLineupOrLivescorePayloadAsync(match: MatchState, banner?: string, lobbyImageUrl?: string | null, scoreboardCoverUrl?: string | null) {
  return canShowLivescore(match) ? buildLivescorePayloadAsync(match, banner, scoreboardCoverUrl) : buildLobbyPayload(match, banner, lobbyImageUrl);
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
  const embed = new EmbedBuilder().setColor(0xef4444).setTitle('⚠️ Cancel Match?');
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
    .setColor(0xfacc15)
    .setTitle('🪙 Coin Toss')
    .setDescription(`**${match.teams[winnerTeam].name}** won! ${formatPlayerMention(match, captain.userId)} pick **Centre** (1st half) or **Side** (2nd half).`);

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`blitz:${match.id}:toss_centre`).setLabel('Centre').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`blitz:${match.id}:toss_side`).setLabel('Side').setStyle(ButtonStyle.Success),
  );
  return { content: formatPlayerMention(match, captain.userId), embeds: [embed], components: [row] };
}

export { buildHalftimePayload };

export function buildFulltimeSummaryPayload(match: MatchState, coverUrl?: string | null) {
  return buildFulltimeReportPayload(match, coverUrl);
}

export function buildStatsEmbed(username: string, row: CareerStatsRow | null): EmbedBuilder {
  if (!row) {
    return new EmbedBuilder().setColor(0x64748b).setTitle(`📊 ${username}`).setDescription('No matches recorded yet.');
  }
  const avgRating = calculateAverageRating(row.impactPoints, row.matchesPlayed);
  return new EmbedBuilder()
    .setColor(0x0ea5e9)
    .setTitle(`📊 ${row.username}`)
    .setDescription(
      `**Matches:** ${row.matchesPlayed} (${row.wins}W-${row.draws}D-${row.losses}L)\n` +
        `**Avg Rating:** \`${avgRating}\` • **Total Impact:** \`${row.impactPoints.toFixed(2)}\`\n` +
        `**Goals / Assists:** ${row.goals} / ${row.assists} • **Shots:** ${row.shotsTaken}\n` +
        `**Saves:** ${row.saves} • **Interceptions:** ${row.interceptions} • **Tackles:** ${row.tacklesWon}`,
    );
}

export function buildLeaderboardEmbed(metric: LeaderboardMetric, rows: CareerStatsRow[]): EmbedBuilder {
  const lines = rows.map((r, i) => {
    const val =
      metric === 'impact'
        ? r.impactPoints.toFixed(2)
        : metric === 'rank_points'
          ? (r.rankPoints ?? 0)
          : metric === 'tournament_rank_points'
            ? (r.tournamentRankPoints ?? 0)
        : metric === 'goals'
          ? r.goals
          : metric === 'assists'
            ? r.assists
            : metric === 'mvps'
              ? r.mvps
              : metric === 'saves'
                ? r.saves
              : metric === 'wins'
                ? r.wins
                : metric === 'interceptions'
                  ? r.interceptions
                  : metric === 'tournament_goals'
                    ? r.tournamentGoals
                    : metric === 'tournament_assists'
                      ? r.tournamentAssists
                      : metric === 'tournament_saves'
                        ? r.tournamentSaves
                        : r.tacklesWon;
    return `**#${i + 1}** <@${r.userId}> — **${val}**`;
  });
  return new EmbedBuilder()
    .setColor(0xfacc15)
    .setTitle(`🏆 Leaderboard (${metric})`)
    .setDescription(lines.join('\n') || 'No stats yet.');
}

export function buildHelpEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(0x0ea5e9)
    .setTitle('⚡ Blitz Soccer Commands')
    .setDescription(
      '**Match:** `/create` (Classic / Knockout • 3v3 / 5v5 • Casual / Tournament) `/join` `/leave` `/kick` `/lineup` `/livescore` `/formation` `/tl` `/ratings`\n' +
        '**Tactics:** `/swap` `/cc` `/ch` `/ctn` `/sub` `/toss` `/start` `/yeet` `/twoleg` `/design`\n' +
        '**Profile & Card:** `/profile` `/rank` `/stats` `/tprofile` `/playercard` `/badges` `/leaderboard`\n' +
        '**Economy & Shop:** `/bal` `/cd` `/daily` `/weekly` `/monthly` `/vote` `/reminders` `/shop` `/buy` `/inv` `/celebration` `/quests`\n' +
        '**Community & Admin:** `/predict` `/fantasy` `/tournament` `/gif` `/image` `/shopadmin` `/econadmin` `/voteadmin` `/profileadmin` `/questadmin` `/badgeadmin` `/predictadmin` `/botadmin`',
    );
}
