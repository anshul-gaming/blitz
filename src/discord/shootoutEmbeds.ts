import {
  ActionRowBuilder,
  AttachmentBuilder,
  EmbedBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
  type ButtonInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { oppositeTeam } from '../engine/constants.js';
import {
  getEligibleShootoutRoles,
  getEligibleShootoutSlots,
  getSlot,
  getTeamCaptain,
  isTournamentMatch,
  pickShootoutTaker,
  resolveSlotByNumberOrPos,
  submitShootoutSave,
  submitShootoutShot,
} from '../engine/stateMachine.js';
import type { EngineResult, MatchState, Position, ShootoutDirection, ShootoutKickRecord, TeamId } from '../types/match.js';
import { attachGifToPayload } from './gifHelper.js';
import { attachImageOverrideOrLocal, resolveLobbyImageKey } from './imageHelper.js';
import type { ControllerContext } from './interactionHandlers.js';
import { formatOrdinal } from './penaltyDuelEmbeds.js';
import { formatPlayerMention } from './turnCommentary.js';

export function attachLobbyModeImage(
  match: MatchState,
  embed: EmbedBuilder,
  lobbyImageUrl?: string | null,
): AttachmentBuilder[] {
  return attachImageOverrideOrLocal(embed, resolveLobbyImageKey(match.mode, match.matchType), lobbyImageUrl, false);
}

const dirText = (dir: ShootoutDirection) => (dir === 'LEFT' ? 'Left' : dir === 'RIGHT' ? 'Right' : 'Centre');

function formatTeamRoundStrip(match: MatchState, team: TeamId, totalSlots: number, pendingEmoji: string): string {
  const kicks = match.shootout!.history.filter((h) => h.team === team);
  const tokens: string[] = [];
  for (let i = 0; i < totalSlots; i++) {
    const rec = kicks[i];
    const icon = rec ? (rec.scored ? '✅' : '❌') : pendingEmoji;
    tokens.push(`\`${formatOrdinal(i + 1)}\` ${icon}`);
  }
  const rows: string[] = [];
  for (let i = 0; i < tokens.length; i += 5) rows.push(tokens.slice(i, i + 5).join('  '));
  return rows.join('\n');
}

export function formatShootoutBoard(match: MatchState, pendingEmoji = '⏳'): string {
  const so = match.shootout!;
  const second = oppositeTeam(so.firstTeam);
  const maxTaken = Math.max(so.kicksTaken[1], so.kicksTaken[2], so.round);
  const totalSlots = match.status === 'FINISHED' ? Math.max(5, so.kicksTaken[1], so.kicksTaken[2]) : Math.max(5, maxTaken);

  const block = (team: TeamId, badge: string) =>
    `${badge} **${match.teams[team].name}** — **${so.scores[team]}**\n${formatTeamRoundStrip(match, team, totalSlots, pendingEmoji)}`;
  return `${block(so.firstTeam, '1️⃣')}\n\n${block(second, '2️⃣')}`;
}

function buildShootoutDirOptions(isShot: boolean) {
  return [
    { label: 'Left', emoji: '⬅️', value: 'LEFT', description: isShot ? 'Aim toward the left corner' : 'Dive to the left' },
    { label: 'Centre', emoji: '⬆️', value: 'CENTRE', description: isShot ? 'Strike down the middle' : 'Hold position in the centre' },
    { label: 'Right', emoji: '➡️', value: 'RIGHT', description: isShot ? 'Aim toward the right corner' : 'Dive to the right' },
  ];
}

export function buildMatchShootoutOutcomePayload(
  match: MatchState,
  rec: ShootoutKickRecord,
  gifUrl: string | null,
) {
  const saver = Object.values(match.slots).find((s) => s?.userId === rec.saverId);
  const shooter = Object.values(match.slots).find((s) => s?.userId === rec.shooterId);
  const roundText = rec.round > 5 ? `Sudden Death • Round ${rec.round}` : `Round ${rec.round}/5`;
  const keeperName = saver?.displayName ?? 'Keeper';
  const headline =
    rec.afkOutcome === 'STRIKER_AFK'
      ? `⏰ **${rec.shooterName}** timed out (AFK) — missed the penalty!`
      : rec.afkOutcome === 'DEF_AFK'
        ? `⏰ **${keeperName}** was AFK — **${rec.shooterName}** converts automatically!`
        : rec.scored
          ? `**${rec.shooterName}** scored against **${keeperName}**!`
          : `**${keeperName}** saved **${rec.shooterName}**'s penalty!`;
  const lines = [headline];
  if (!isTournamentMatch(match) && !rec.afkOutcome) {
    lines.push('', `👟 Shot: **${dirText(rec.shotDir)}**  •  🧤 Dive: **${dirText(rec.diveDir)}**`);
  }
  lines.push('', formatShootoutBoard(match, match.status === 'FINISHED' ? '⬜' : '⏳'));

  const embed = new EmbedBuilder()
    .setColor(rec.scored ? 0x22c55e : 0xef4444)
    .setTitle(
      rec.afkOutcome === 'STRIKER_AFK'
        ? `⏰ Penalty Missed! • ${roundText}`
        : rec.scored
          ? `⚽ Penalty Scored! • ${roundText}`
          : `🧤 Penalty Saved! • ${roundText}`,
    )
    .setDescription(lines.join('\n'))
    .setFooter({ text: 'Blitz Football • Match Penalty Shootout' });
  const thumb = rec.scored ? shooter?.avatarUrl : saver?.avatarUrl;
  if (thumb) embed.setThumbnail(thumb);
  return attachGifToPayload({ embeds: [embed], components: [], files: [] }, gifUrl);
}

export function buildShootoutBeginNoticePayload(soTitle: string, gifUrl: string | null) {
  const embed = new EmbedBuilder()
    .setColor(0xfacc15)
    .setTitle('🥅 Penalties Will Begin!')
    .setDescription(
      `${soTitle}\n\nBest of **5 kicks (5/5)** + **Sudden Death**.\nCaptains pick each kicker — every teammate kicks **1** per cycle before the list refreshes!`,
    )
    .setFooter({ text: 'Blitz Football • Match Penalty Shootout' });
  return attachGifToPayload({ embeds: [embed] }, gifUrl);
}

export function buildShootoutPromptPayload(match: MatchState, timeoutUnixSec: number) {
  const so = match.shootout;
  if (match.status !== 'PENALTY_SHOOTOUT' || !so) return null;

  const isLegacy = match.design === 'legacy';
  const board = formatShootoutBoard(match, '⏳');
  const roundLabel = so.round > 5 ? `⚡ Sudden Death • Round ${so.round}` : `Round ${so.round}/5`;
  const clock = `⏳ **30s** to pick • <t:${timeoutUnixSec}:R>`;

  if (so.stage === 'CAPTAIN_PICK') {
    const cap = getTeamCaptain(match, so.kickingTeam);
    const is5v5 = match.teamSize === '5v5';
    const cycleSize = is5v5 ? 5 : 3;
    const eligibleCount = is5v5
      ? getEligibleShootoutSlots(match, so.kickingTeam).length
      : getEligibleShootoutRoles(match, so.kickingTeam).length;
    const usedCount = cycleSize - eligibleCount;
    const cycleLine = `🔄 Cycle: **${usedCount}/${cycleSize}** taken *(everyone kicks 1 before list refreshes)*`;
    const kickerOptions = is5v5
      ? getEligibleShootoutSlots(match, so.kickingTeam).map((sn) => {
          const sl = match.slots[sn]!;
          return { label: `${sl.role5v5 ?? sl.position}: ${sl.displayName}`.slice(0, 100), description: `Send ${sl.displayName} to the spot`.slice(0, 100), value: `SLOT:${sn}` };
        })
      : getEligibleShootoutRoles(match, so.kickingTeam).map((r) => {
          const sl = getSlot(match, so.kickingTeam, r);
          return { label: `${r}: ${sl.displayName}`.slice(0, 100), description: `Send ${sl.displayName} to the spot`.slice(0, 100), value: r };
        });
    const embed = new EmbedBuilder()
      .setColor(isLegacy ? 0x5865f2 : 0xfacc15)
      .setTitle(`🥅 Penalty Shootout • ${roundLabel}`)
      .setDescription(`${board}\n\n🧢 ${formatPlayerMention(match, cap.userId)} (**${match.teams[so.kickingTeam].name} Captain**) pick kicker\n${cycleLine}\n\n${clock}`);
    const menu = new StringSelectMenuBuilder()
      .setCustomId(`blitz:${match.id}:so_pick`)
      .setPlaceholder(`${cap.displayName} — Pick Kicker (${eligibleCount} eligible)`.slice(0, 150))
      .addOptions(kickerOptions);
    return { content: formatPlayerMention(match, cap.userId), embeds: [embed], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)], files: [] };
  }

  const taker = resolveSlotByNumberOrPos(match, so.kickingTeam, so.shooterRole!, so.shooterSlot ?? undefined);
  if (so.stage === 'STRIKER_PICK') {
    const embed = new EmbedBuilder()
      .setColor(isLegacy ? 0x5865f2 : 0xf97316)
      .setTitle(`🎯 ${taker.displayName} Steps Up! • ${roundLabel}`)
      .setDescription(`${board}\n\n${formatPlayerMention(match, taker.userId)} pick your shot placement from the dropdown.\n\n${clock}`);
    const menu = new StringSelectMenuBuilder()
      .setCustomId(`blitz:${match.id}:so_shot`)
      .setPlaceholder(`🎯 ${taker.displayName} — Pick shot direction`.slice(0, 150))
      .addOptions(buildShootoutDirOptions(true));
    return { content: formatPlayerMention(match, taker.userId), embeds: [embed], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)], files: [] };
  }

  const defTeam = oppositeTeam(so.kickingTeam);
  const saver = getSlot(match, defTeam, 'DEF');
  const embed = new EmbedBuilder()
    .setColor(isLegacy ? 0x5865f2 : 0xec4899)
    .setTitle(`🧤 Keeper Dive! • ${roundLabel}`)
    .setDescription(`${board}\n\n🎯 **${taker.displayName}** has placed their shot!\n🧤 ${formatPlayerMention(match, saver.userId)} pick your dive direction.\n\n${clock}`);
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`blitz:${match.id}:so_save`)
    .setPlaceholder(`🧤 ${saver.displayName} — Pick dive direction`.slice(0, 150))
    .addOptions(buildShootoutDirOptions(false));
  return { content: formatPlayerMention(match, saver.userId), embeds: [embed], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)], files: [] };
}

export async function handleShootoutAction(
  _ctx: ControllerContext,
  interaction: ButtonInteraction | StringSelectMenuInteraction,
  match: MatchState,
  action: string,
  arg: string | undefined,
  onFinalize: (res: EngineResult) => Promise<void>,
): Promise<void> {
  if (!arg) return;
  let res: EngineResult;
  if (action === 'so_pick') res = pickShootoutTaker(match, interaction.user.id, arg as Position);
  else if (action === 'so_shot') res = submitShootoutShot(match, interaction.user.id, arg as ShootoutDirection);
  else if (action === 'so_save') res = submitShootoutSave(match, interaction.user.id, arg as ShootoutDirection);
  else return;

  if (!res.ok) {
    await interaction.followUp({ content: `❌ ${res.error}`, flags: MessageFlags.Ephemeral });
    return;
  }
  await onFinalize(res);
}

export const handleShootoutButton = handleShootoutAction;
