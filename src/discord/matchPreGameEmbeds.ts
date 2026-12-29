import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { formatMatchClock, formatMatchMinuteHeadline } from '../engine/clock.js';
import { getRequiredPlayerCount, is5v5Match } from '../engine/fiveVfiveEngine.js';
import { ASSIST_EMOJI, GOAL_EMOJI } from '../engine/shopCatalog.js';
import { formatTwoLegBannerLine, getTeamCaptain, isTournamentMatch } from '../engine/stateMachine.js';
import { computePossessionPercentages, formatMinutesSeconds, getLobbyRemainingMs } from '../engine/venueHelper.js';
import { buildMatchPlayerReportEntries } from '../engine/matchStats.js';
import { renderGoalLivescoreWebp } from '../renderers/goalScoreboardCanvas.js';
import { renderLegacyRatingBox } from '../renderers/profileCardCanvas.js';
import { renderStadiumKickoffCard } from '../renderers/kickoffCardCanvas.js';
import type { EngineResult, MatchState } from '../types/match.js';
import { attachImageOverrideOrLocal, resolveStadiumImageKey } from './imageHelper.js';
import { attachLobbyModeImage } from './shootoutEmbeds.js';
import { buildTournamentSetupRows } from './tournamentCommands.js';
import { formatPlayerMention } from './turnCommentary.js';

export function buildMatchCreatedPayload(
  match: MatchState,
  botIconUrl?: string,
  lobbyImageUrl?: string | null,
  tournamentNames: readonly string[] = [],
) {
  const is5v5 = is5v5Match(match);
  const count = Object.keys(match.slots).length;
  const req = getRequiredPlayerCount(match);
  const sizeText = is5v5 ? '5v5' : '3v3';
  const isTourney = isTournamentMatch(match);
  const header =
    match.tournamentKind === 'official' && match.tournamentName
      ? `🏆 ${match.tournamentName.toUpperCase()} (${match.mode.toUpperCase()}${is5v5 ? ' 5V5' : ''})`
      : match.tournamentKind === 'casual'
        ? `${match.mode.toUpperCase()}${is5v5 ? ' 5V5' : ''} • CASUAL (TOURNAMENT RULES)`
        : match.mode === 'Tournament'
          ? `TOURNAMENT${is5v5 ? ' 5v5' : ''}`
          : `${match.mode.toUpperCase()}${is5v5 ? ' 5v5' : ''} • ${isTourney ? 'TOURNAMENT' : 'CASUAL'}`;

  let callToAction: string;
  if (match.tournamentKind === 'pending') {
    const pickHint = tournamentNames.length > 0
      ? 'Choose **Casual Match** below or **Select Tournament** from the dropdown!'
      : 'Click **Casual Match** below *(Bot Owner can feed tournament names with `/tournament add`)*!';
    callToAction = `<@${match.hostId}> created a **${sizeText} ${match.mode} (Hidden Rules)** lobby!\n\n${pickHint}`;
  } else if (match.tournamentKind === 'casual') {
    callToAction = `A new **${sizeText} ${match.mode} Casual Match** (hidden rules) has been hosted by <@${match.hostId}>\n\nShots & GK guesses are **hidden**! Use \`/join\` to play *(friendly, \`/tprofile\` not tracked)*.`;
  } else if (match.tournamentKind === 'official' && match.tournamentName) {
    callToAction = `Official **${match.tournamentName}** match (**${sizeText} ${match.mode}**) hosted by <@${match.hostId}>\n\nShots & GK guesses are **hidden** and \`/tprofile\` stats are active! Use \`/join\` to compete!`;
  } else if (isTourney) {
    callToAction = `A new **${sizeText} ${match.mode === 'Tournament' ? 'Tournament' : `${match.mode} Tournament`}** game has been hosted by <@${match.hostId}>\n\nShots & GK guesses are **hidden**! Use \`/join\` to compete for glory!`;
  } else if (match.mode === 'Knockout') {
    callToAction = `A new **${sizeText} Knockout (Casual)** game has been hosted by <@${match.hostId}>\n\nWin or go home! Use \`/join\` to enter the arena!`;
  } else {
    callToAction = `A new **${sizeText} Classic (Casual)** game has been hosted by <@${match.hostId}>\n\nUse \`/join\` to join the fun!`;
  }
  const color = isTourney ? 0x0ea5e9 : match.mode === 'Knockout' ? 0xffd700 : 0x2ecc71;

  const twoLegLine = formatTwoLegBannerLine(match);
  const embed = new EmbedBuilder()
    .setColor(color)
    .setAuthor({ name: 'Blitz Football', iconURL: botIconUrl || undefined })
    .setDescription(
      [
        `### ${header}`,
        '────────────────────────────',
        callToAction,
        twoLegLine ? `${twoLegLine}\n*Aggregate tied after 90' goes straight to Penalty Shootout!*` : null,
        '',
        `👥 **Lobby:** ${count}/${req} *(Host auto-joined)*`,
      ]
        .filter((line): line is string => line !== null)
        .join('\n'),
    )
    .setFooter({ text: 'Blitz Football • Run /lineup to view slots' });

  const files = attachLobbyModeImage(match, embed, lobbyImageUrl);
  const components =
    match.tournamentKind === 'pending' ? buildTournamentSetupRows(match.id, tournamentNames) : [];
  return { embeds: [embed], components, files };
}

export function buildVenueMatchPayload(match: MatchState, stadiumImageUrl?: string | null) {
  const v = match.matchVenue;
  if (!v) return null;
  const isLegacy = match.design === 'legacy';
  const embed = new EmbedBuilder()
    .setColor(isLegacy ? 0x3498db : 0x0ea5e9)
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
      ]
        .filter((line): line is string => line !== null)
        .join('\n'),
    );
  const files = attachImageOverrideOrLocal(embed, resolveStadiumImageKey(v.stadium), stadiumImageUrl, false);
  return { embeds: [embed], files };
}

export async function buildKickoffGraphicPayload(
  match: MatchState,
  overrides?: { kickoffBaseUrl?: string | null },
) {
  const koTeam = match.kickoffTeam ?? 1;
  const isRed = koTeam === 1;
  const otherTeam = koTeam === 1 ? 2 : 1;
  const embed = new EmbedBuilder()
    .setColor(isRed ? 0xef4444 : 0x3b82f6)
    .setTitle(`${isRed ? '🔴' : '🔵'} Kick Off!`)
    .setDescription(`**${match.teams[koTeam].name}** will be kicking things off in this half against **${match.teams[otherTeam].name}**`);

  try {
    const png = await renderStadiumKickoffCard(match, overrides?.kickoffBaseUrl);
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
) {
  const isLegacy = match.design === 'legacy';
  const clockLabel = formatMatchMinuteHeadline(match);
  const scorerText = formatPlayerMention(match, goal.scorerId);
  const assistText = goal.assistId ? formatPlayerMention(match, goal.assistId) : null;
  const extraLines = events.filter(
    (e) => !e.includes('GOAL!!') && !(clockLabel.includes('+') && e.includes('Added Time')),
  );
  const aggLine = formatTwoLegBannerLine(match);
  const sections: string[] = [
    [
      `${GOAL_EMOJI} **Scorer:** ${scorerText} (**${goal.shotName}**) — **${match.teams[goal.scoringTeam].name}**`,
      assistText ? `${ASSIST_EMOJI} **Assist:** ${assistText}` : null,
    ]
      .filter(Boolean)
      .join('\n'),
    [`⏱️ **Time:** ${clockLabel}`, buildPossessionLine(match), aggLine].filter(Boolean).join('\n'),
  ];
  if (extraLines.length > 0) sections.push(extraLines.join('\n'));
  const desc = sections.join('\n\n');

  const embed = new EmbedBuilder()
    .setColor(isLegacy ? 0x5865f2 : goal.scoringTeam === 1 ? 0x0ea5e9 : 0xef4444)
    .setTitle(
      `⚽🔥 GOAL!!  •  ${match.teams[1].name}  [${match.teams[1].score} - ${match.teams[2].score}]  ${match.teams[2].name}`,
    )
    .setDescription(desc);

  try {
    const buf = await renderGoalLivescoreWebp(match, goal, goalCoverUrl);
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
        .setColor(0x0ea5e9)
        .setTitle('⏳ Lobby Time Remaining')
        .setDescription(
          match.status === 'LOBBY' || match.status === 'READY'
            ? `Time remaining: **${formatMinutesSeconds(ms)}** (auto-closes after 16 minutes of inactivity).`
            : 'Match is already active (`IN_PROGRESS`).',
        ),
    ],
  };
}

export function buildRatingsBreakdownPayloads(match: MatchState, targetUserId?: string) {
  const entries = buildMatchPlayerReportEntries(match);
  const filtered = targetUserId ? entries.filter((e) => e.stats.userId === targetUserId) : entries;
  if (filtered.length === 0) return null;

  const embeds: EmbedBuilder[] = [];
  const files: AttachmentBuilder[] = [];

  for (const e of filtered.slice(0, 6)) {
    const s = e.stats;
    const mark = (v: number) => (v > 0 ? '✅' : '❌');
    const fantasy = (
      6 + s.goals * 5 + s.assists * 3 + s.saves * 2 + s.possessionWon * 0.5 - s.foulsCommitted
    ).toFixed(1);
    const boxBuf = renderLegacyRatingBox(e.rating);
    const fileName = `rating_${s.userId}.png`;
    files.push(new AttachmentBuilder(boxBuf, { name: fileName }));

    const embed = new EmbedBuilder()
      .setColor(e.rating >= 7 ? 0x22c55e : e.rating >= 6 ? 0xf59e0b : 0xef4444)
      .setTitle(`${s.username}'s Match Impact`)
      .setThumbnail(`attachment://${fileName}`)
      .setDescription(
        [
          '# Match Performance', '',
          `Goals Scored : ${s.goals} ${mark(s.goals)}`, '',
          `Assists Delivered : ${s.assists} ${mark(s.assists)}`, '',
          `Shots Taken : ${s.shotsTaken} ${mark(s.shotsTaken)}`, '',
          `Successful Dribbles : ${s.successfulDribbles} ${mark(s.successfulDribbles)}`, '',
          `Passes : ${s.passesCompleted} ${mark(s.passesCompleted)}`, '',
          `Possession Won : ${s.possessionWon} ${mark(s.possessionWon)}`, '',
          `Possession Lost : ${s.possessionLost} ${mark(s.possessionLost)}`, '',
          `Fouls Committed : ${s.foulsCommitted} ${mark(s.foulsCommitted)}`, '',
          `Fouls Earned : ${s.foulsEarned} ${mark(s.foulsEarned)}`, '',
          `Saves Made : ${s.saves} ${mark(s.saves)}`, '',
          '────────────────────', '',
          '# Ratings & Fantasy Points', '',
          `Rating : **${e.rating.toFixed(1)}**`, '',
          `Fantasy Points : **${fantasy}** 🔺`,
        ].join('\n'),
      );
    embeds.push(embed);
  }

  return {
    embeds,
    files,
  };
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
    .setColor(0xf59e0b)
    .setTitle(formatMatchClock(match))
    .setDescription(
      [
        `${startVerb} <t:${resumeUnixSec}:R> • Intra-team \`/swap\` & \`/sub\` enabled.`,
        '',
        `**Captains Agree to Continue (${agreedCount}/2):**`,
        `• **${match.teams[1].name}** (${formatPlayerMention(match, cap1.userId)}): ${r1 ? '✅ Ready' : '⏳ Waiting'}`,
        `• **${match.teams[2].name}** (${formatPlayerMention(match, cap2.userId)}): ${r2 ? '✅ Ready' : '⏳ Waiting'}`,
      ].join('\n'),
    );
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`blitz:${match.id}:ht_agree`).setLabel(agreeLabel).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`blitz:${match.id}:halftime_resume`).setLabel(forceLabel).setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row] };
}
