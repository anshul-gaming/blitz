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
  pickShootoutTaker,
  resolveSlotByNumberOrPos,
  submitShootoutSave,
  submitShootoutShot,
} from '../engine/stateMachine.js';
import type { EngineResult, MatchState, Position, ShootoutDirection, TeamId } from '../types/match.js';
import { attachImageOverrideOrLocal, resolveLobbyImageKey } from './imageHelper.js';
import type { ControllerContext } from './interactionHandlers.js';
import { formatPlayerMention } from './turnCommentary.js';

export function attachLobbyModeImage(
  match: MatchState,
  embed: EmbedBuilder,
  lobbyImageUrl?: string | null,
): AttachmentBuilder[] {
  return attachImageOverrideOrLocal(embed, resolveLobbyImageKey(match.mode, match.matchType), lobbyImageUrl, false);
}

function formatShootoutBoard(match: MatchState): string {
  const so = match.shootout!;
  const lineFor = (team: TeamId) => {
    const kicks = so.history.filter((h) => h.team === team).map((h) => (h.scored ? '✅' : '❌'));
    return `**${match.teams[team].name} (${so.scores[team]}):** ${kicks.join(' ') || '*Waiting*'}`;
  };
  return `${lineFor(1)}\n${lineFor(2)}`;
}

const SHOOTOUT_DIR_OPTIONS = [
  { label: '⬅️ Left', value: 'LEFT', description: 'Aim or dive left' },
  { label: '⬆️ Centre', value: 'CENTRE', description: 'Shoot or hold centre' },
  { label: '➡️ Right', value: 'RIGHT', description: 'Aim or dive right' },
];

export function buildShootoutPromptPayload(match: MatchState, timeoutUnixSec: number) {
  const so = match.shootout;
  if (match.status !== 'PENALTY_SHOOTOUT' || !so) return null;

  const isLegacy = match.design === 'legacy';
  const board = formatShootoutBoard(match);
  const roundLabel = so.round > 3 ? `Sudden Death (Round ${so.round})` : `Round ${so.round}/3`;
  const clock = `<t:${timeoutUnixSec}:R>`;

  if (so.stage === 'CAPTAIN_PICK') {
    const cap = getTeamCaptain(match, so.kickingTeam);
    const kickerOptions = match.teamSize === '5v5'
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
      .setDescription(`${board}\n\n🧢 ${formatPlayerMention(match, cap.userId)} (**${match.teams[so.kickingTeam].name} Captain**) pick kicker\n\n${clock}`);
    const menu = new StringSelectMenuBuilder()
      .setCustomId(`blitz:${match.id}:so_pick`)
      .setPlaceholder(`${cap.displayName} — Pick Kicker`.slice(0, 150))
      .addOptions(kickerOptions);
    return { content: formatPlayerMention(match, cap.userId), embeds: [embed], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)], files: [] };
  }

  const taker = resolveSlotByNumberOrPos(match, so.kickingTeam, so.shooterRole!, so.shooterSlot ?? undefined);
  if (so.stage === 'STRIKER_PICK') {
    const embed = new EmbedBuilder()
      .setColor(isLegacy ? 0x5865f2 : 0xf97316)
      .setTitle(`🎯 ${taker.displayName} Steps Up! • ${roundLabel}`)
      .setDescription(`${board}\n\n${formatPlayerMention(match, taker.userId)} pick your shot placement (**30s**)\n\n${clock}`);
    const menu = new StringSelectMenuBuilder()
      .setCustomId(`blitz:${match.id}:so_shot`)
      .setPlaceholder(`${taker.displayName} — Pick Shot Direction`.slice(0, 150))
      .addOptions(SHOOTOUT_DIR_OPTIONS);
    return { content: formatPlayerMention(match, taker.userId), embeds: [embed], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)], files: [] };
  }

  const defTeam = oppositeTeam(so.kickingTeam);
  const saver = getSlot(match, defTeam, 'DEF');
  const embed = new EmbedBuilder()
    .setColor(isLegacy ? 0x5865f2 : 0xec4899)
    .setTitle(`🧤 Keeper Dive! • ${roundLabel}`)
    .setDescription(`${board}\n\n**${taker.displayName}** has placed their shot!\n🧤 ${formatPlayerMention(match, saver.userId)} pick dive (**30s**)\n\n${clock}`);
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`blitz:${match.id}:so_save`)
    .setPlaceholder(`${saver.displayName} — Pick Keeper Dive`.slice(0, 150))
    .addOptions(SHOOTOUT_DIR_OPTIONS);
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
