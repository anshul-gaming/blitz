import { AttachmentBuilder, EmbedBuilder } from 'discord.js';
import { formatMatchMinuteHeadline, turnToMinute } from '../engine/clock.js';
import { renderDuelVsCard } from '../renderers/duelCardCanvas.js';
import { formatMatchTypeBadge } from '../engine/matchVisibility.js';
import type { EngineResult, GifEventKey, MatchState } from '../types/match.js';
import { attachGifToPayload } from './gifHelper.js';
import { buildMatchShootoutOutcomePayload } from './shootoutEmbeds.js';
import { buildTurnCommentaryBox, findActorSlot, formatPlayerMention, stripPeriodBannerLines } from './turnCommentary.js';
import { buildActivePhasePayload, buildDuelPromptMeta } from './turnEmbeds.js';

const LEGACY_TITLES: Partial<Record<GifEventKey, string>> = {
  kickoff: '⚽ Kick-Off!',
  kickoff_mid: '⚽ Kick-Off!',
  kickoff_def: '⚽ Kick-Off!',
  dribble: '⚡ Dribbled Past!',
  dribble_shot: '👟 Dribble & Shot!',
  keep: '🛡️ Kept the ball!',
  keep_hold: '🛡️ Held & Passed!',
  steam_through: '🔥 Steamed Through!',
  whip_cross: '🎯 Whipped Cross!',
  pass: '🎯 Passed the ball!',
  pass_to_atk: '🎯 Passed the ball!',
  pass_to_mid: '🎯 Passed the ball!',
  pass_to_def: '🎯 Passed the ball!',
  long_pass_to_atk: '🚀 Long Pass!',
  through_pass: '⚡ Through Pass!',
  through_pass_to_def: '⚡ Played the through ball!',
  pass_back: '↩️ Passed back!',
  tackle_win: '🛡️ Tackled!',
  foul_card: '🟨 Foul! Free Kick!',
  interception: '🛑 Intercepted!',
  corner_interception: '🛑 Corner Intercepted!',
  possession_forfeited_def: '💨 Possession Forfeited (DEF)!',
  possession_forfeited_atk: '💨 Possession Forfeited (ATK)!',
  long_shot: '🎯 Long Shot!',
  timed_shot: '🔥 Timed Shot!',
  shot: '👟 Shot!',
  kicking: '👟 Kicking!',
  free_kick_taken: '⚡ Free Kick Taken!',
  free_kick_cross: '⚡ Free Kick Cross!',
  free_kick_cross_cleared: '🧱 Free Kick Cross Cleared!',
  free_kick_save: '🧤 Free Kick Saved!',
  free_kick: '⚡ Free Kick!',
  free_kick_header_goal: '⚽🔥 Free Kick Header Goal!',
  penalty: '🥅 Penalty Kick!',
  shootout_kick: '🥅 Shootout Step-Up!',
  shootout_goal: '⚽ Penalty Scored!',
  shootout_save: '🧤 Penalty Saved!',
  shootout_left_goal: '⚽ Penalty Scored!',
  shootout_left_miss: '🧤 Penalty Saved!',
  shootout_centre_goal: '⚽ Penalty Scored!',
  shootout_centre_miss: '🧤 Penalty Saved!',
  shootout_right_goal: '⚽ Penalty Scored!',
  shootout_right_miss: '🧤 Penalty Saved!',
  corner: '🚩 Corner Kick!',
  corner_crossed: '🚩 Corner Crossed!',
  corner_cleared: '🛡️ Corner Cleared!',
  corner_header: '⚽🔥 Corner Header Goal!',
  save: '🧤 Saved!',
  corner_save: '🧤 Corner Saved!',
  dribble_shot_corner: '🧤 Tipped to Corner!',
  goal: '⚽🔥 GOAL!!',
  long_shot_goal: '⚽🚀 LONG SHOT GOAL!!',
  timed_shot_goal: '⚽⚡ TIMED SHOT GOAL!!',
};

function findActorAvatar(match: MatchState, actorUserId?: string): string | null {
  if (!actorUserId) return null;
  const slot = Object.values(match.slots).find((s) => s?.userId === actorUserId);
  return slot?.avatarUrl ?? null;
}

const GUESS_NOTE_RE = /\s*(?:\*?\(🛡️|🛡️)\s*([^*\n]+?)\s+guessed\s+\*\*([^*\n]+?)\*\*\)?\*?/gi;

export function splitActionAndGuess(events: string[]): { actionText: string; guessText: string | null } {
  const guesses: string[] = [];
  const cleanedLines = events
    .map((line) =>
      line
        .replace(GUESS_NOTE_RE, (_m, name: string, choice: string) => {
          guesses.push(`🛡️ ${name.trim()} guessed **${choice.trim()}**`);
          return '';
        })
        .trim(),
    )
    .filter(Boolean);
  return {
    actionText: cleanedLines.join('\n\n') || 'Action resolved.',
    guessText: guesses.length ? guesses.join(' • ') : null,
  };
}

export function buildTurnOutcomePayload(
  match: MatchState,
  res: EngineResult,
  gifUrl: string | null,
) {
  if (res.shootoutKickResult) {
    return buildMatchShootoutOutcomePayload(match, res.shootoutKickResult, gifUrl);
  }
  const minLabel = formatMatchMinuteHeadline(match);
  const filteredEvents = stripPeriodBannerLines(res.events);
  const { actionText, guessText } = splitActionAndGuess(filteredEvents.length ? filteredEvents : res.events);
  const isGuessOnlyFeedback = !gifUrl && res.events.length > 0 && res.events.every((e) => e.trimStart().startsWith('❌'));

  if (match.design === 'legacy') {
    if (isGuessOnlyFeedback) {
      return { content: `# ⏱️  ${minLabel}\n${res.events.join('\n')}`, embeds: [], components: [], files: [] };
    }
    const title = (res.gifEvent ? LEGACY_TITLES[res.gifEvent] : undefined) ?? '⚡ Match Action!';
    const embed = new EmbedBuilder().setColor(0x5865f2).setTitle(title).setDescription(actionText);
    const avatarUrl = findActorAvatar(match, res.actorUserId);
    if (avatarUrl) embed.setThumbnail(avatarUrl);
    const content = guessText ? `# ⏱️  ${minLabel}\n\n${guessText}` : `# ⏱️  ${minLabel}`;
    return attachGifToPayload({ content, embeds: [embed], components: [], files: [] }, gifUrl);
  }

  if (isGuessOnlyFeedback) {
    return { content: res.events.join('\n\n'), embeds: [], components: [], files: [] };
  }

  const box = buildTurnCommentaryBox(match, res, actionText);
  const actorSlot = findActorSlot(match, res.actorUserId);
  const embed = new EmbedBuilder()
    .setColor(box.color)
    .setTitle(box.title)
    .setDescription(box.description)
    .setFooter({ text: `Blitz Football • ${formatMatchTypeBadge(match)}` })
    .setTimestamp();
  if (actorSlot) {
    embed.setAuthor({ name: actorSlot.displayName, iconURL: actorSlot.avatarUrl });
    if (actorSlot.avatarUrl) embed.setThumbnail(actorSlot.avatarUrl);
  }
  const content = guessText ? `⏱️ **${minLabel}**\n\n${guessText}` : `⏱️ **${minLabel}**`;
  return attachGifToPayload({ content, embeds: [embed], components: [], files: [] }, gifUrl);
}

export async function buildActivePhasePromptAsync(match: MatchState, timeoutUnixSec: number, vsCoverUrl?: string | null) {
  if (match.subPhase !== 'DUEL' || !match.duel) {
    return buildActivePhasePayload(match, timeoutUnixSec);
  }

  const { duel, optSet, posSlot, facSlot, posRoleLabel, facRoleLabel, flags, components } = buildDuelPromptMeta(match);
  const min = turnToMinute(match.turn, match.teamSize);
  const clockLabel = formatMatchMinuteHeadline(match);
  const design = match.design ?? 'modern';
  const tag = `⏱️ ${clockLabel} • <t:${timeoutUnixSec}:R>`;

  const scoreText = `${match.teams[1].score} : ${match.teams[2].score}`;
  const vsBuf = await renderDuelVsCard({ posSlot, facSlot, zone: optSet.zone, minute: min, minuteLabel: clockLabel, scoreText, design, vsCoverUrl });
  const attachment = new AttachmentBuilder(vsBuf, { name: 'vs_match.webp' });

  const embed = new EmbedBuilder()
    .setColor(design === 'legacy' ? 0x5865f2 : 0x0ea5e9)
    .setTitle(design === 'legacy' ? '⚔️ Face Off!!' : `⚔️ ${clockLabel} • ${optSet.zone} Zone`)
    .setDescription(
      `**Ball:** ${formatPlayerMention(match, posSlot.userId)} (${posRoleLabel}) ${duel.possessionChoice ? '✅' : '⏳'}\n` +
        `**Mark:** ${formatPlayerMention(match, facSlot.userId)} (${facRoleLabel}) ${duel.facingChoice ? '✅' : optSet.facingMaxGuesses > 1 ? `⏳ *(Pick ${optSet.facingMaxGuesses})*` : '⏳'}` +
        (flags.length ? `\n\n*${flags.join(' • ')}*` : '') +
        `\n\n${tag}`,
    )
    .setImage('attachment://vs_match.webp')
    .setFooter({ text: `${match.teams[1].name} ${match.teams[1].score} - ${match.teams[2].score} ${match.teams[2].name}` });

  const vsPing = `${formatPlayerMention(match, posSlot.userId)} vs ${formatPlayerMention(match, facSlot.userId)}`;
  return {
    content: design === 'legacy' ? `# ⏱️  ${clockLabel}\n\n${vsPing}` : vsPing,
    embeds: [embed],
    files: [attachment],
    components,
  };
}
