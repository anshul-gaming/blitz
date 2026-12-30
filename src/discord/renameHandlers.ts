import {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ModalSubmitInteraction,
} from 'discord.js';
import { getActorCaptainTeam } from '../engine/matchUtils.js';
import { changeTeamName } from '../engine/stateMachine.js';
import type { TeamId } from '../types/match.js';
import { getCrestOverrideUrls, getOptionalImage, getScoreboardCoverUrl, resolveLobbyImageKey } from './imageHelper.js';
import { buildLineupOrLivescorePayloadAsync } from './lobbyEmbeds.js';
import type { ControllerContext } from './interactionHandlers.js';

export async function handleRenameTeamButton(
  ctx: ControllerContext,
  interaction: ButtonInteraction,
  matchId: string,
  teamId: TeamId,
): Promise<void> {
  const match = ctx.matches.get(interaction.channelId);
  if (!match || match.id !== matchId || match.status === 'FINISHED' || match.status === 'YEETED') {
    await interaction.reply({ content: '⌛ This match lobby has expired.', flags: MessageFlags.Ephemeral });
    return;
  }

  const isHost = interaction.user.id === match.hostId || Boolean(ctx.ownerIds?.has(interaction.user.id));
  const captainTeam = getActorCaptainTeam(match, interaction.user.id);
  if (!isHost && captainTeam !== teamId) {
    await interaction.reply({
      content: `❌ Only the **Host** or **${match.teams[teamId].name}'s Captain** can rename Team ${teamId}.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const input = new TextInputBuilder()
    .setCustomId('team_name')
    .setLabel(`New Team ${teamId} Name`)
    .setStyle(TextInputStyle.Short)
    .setMinLength(1)
    .setMaxLength(32)
    .setValue(match.teams[teamId].name)
    .setRequired(true);

  const modal = new ModalBuilder()
    .setCustomId(`blitz_modal:${match.id}:rename_team:${teamId}`)
    .setTitle(`Rename Team ${teamId}`)
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input));

  await interaction.showModal(modal);
}

export async function handleRenameTeamModal(
  ctx: ControllerContext,
  interaction: ModalSubmitInteraction,
): Promise<void> {
  const parts = interaction.customId.split(':');
  if (parts[0] !== 'blitz_modal' || parts[2] !== 'rename_team' || !parts[1] || !parts[3]) return;
  const matchId = parts[1];
  const teamId = Number(parts[3]) as TeamId;
  const channelId = interaction.channelId;
  if (!channelId) return;
  const rawName = interaction.fields.getTextInputValue('team_name');

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  await ctx.enqueue(channelId, async () => {
    const match = ctx.matches.get(channelId);
    if (!match || match.id !== matchId) {
      await interaction.editReply('⌛ Match no longer active.');
      return;
    }

    const isOwner = Boolean(ctx.ownerIds?.has(interaction.user.id));
    const res = changeTeamName(match, interaction.user.id, teamId, rawName, isOwner);
    if (!res.ok) {
      await interaction.editReply(`❌ ${res.error}`);
      return;
    }

    await ctx.persistAndReschedule(match);
    const [lobbyImg, sbCover, crestUrls] = await Promise.all([
      getOptionalImage(ctx.store, match.guildId, resolveLobbyImageKey(match.mode, match.matchType)),
      getScoreboardCoverUrl(ctx.store, match),
      getCrestOverrideUrls(ctx.store, match.guildId),
    ]);
    const updatedPayload = await buildLineupOrLivescorePayloadAsync(match, undefined, lobbyImg, sbCover, crestUrls);
    const ch = await ctx.getSendableChannel(channelId);
    if (interaction.message && ch && 'messages' in ch) {
      await (ch as unknown as { messages: { edit: (id: string, p: unknown) => Promise<unknown> } }).messages
        .edit(interaction.message.id, updatedPayload)
        .catch(async () => {
          await ch.send(updatedPayload);
        });
    } else if (ch) {
      await ch.send(updatedPayload);
    }
    await interaction.editReply(`✅ Updated Team ${teamId} name to **${match.teams[teamId].name}**.`);
  });
}
