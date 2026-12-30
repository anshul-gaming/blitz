import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { selectTournamentSetup } from '../engine/stateMachine.js';
import type { IMatchStore } from '../storage/types.js';
import type { MatchState } from '../types/match.js';
import { logAuditEvent } from './botLogBus.js';
import { getCrestOverrideUrls, getOptionalImage, resolveLobbyImageKey } from './imageHelper.js';
import type { ControllerContext } from './interactionHandlers.js';
import { buildMatchCreatedPayloadAsync } from './matchPreGameEmbeds.js';
import { isBotOwner } from './permissionHelper.js';
import { formatPlayerMention } from './turnCommentary.js';

export const tournamentCommandBuilder = new SlashCommandBuilder()
  .setName('tournament')
  .setDescription('Feed and manage global tournament names (Owner add/remove, all list)')
  .addSubcommand((s) =>
    s
      .setName('add')
      .setDescription('Add a tournament name players can pick in /create type:Tournament (Owner only)')
      .addStringOption((o) =>
        o.setName('name').setDescription('Tournament name (e.g. Blitz Champions League)').setRequired(true).setMaxLength(60),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('remove')
      .setDescription('Remove a tournament name (Owner only)')
      .addStringOption((o) =>
        o.setName('name').setDescription('Tournament name').setRequired(true).setAutocomplete(true),
      ),
  )
  .addSubcommand((s) => s.setName('list').setDescription('View all tournaments configured globally'));

/** Autocomplete saved tournament names for `/tournament remove`. */
export async function handleTournamentAutocomplete(
  interaction: AutocompleteInteraction,
  store: IMatchStore,
): Promise<void> {
  if (!interaction.guildId) return void interaction.respond([]);
  const q = interaction.options.getFocused(true).value.trim().toLowerCase();
  const names = await store.listTournaments(interaction.guildId);
  await interaction.respond(
    names
      .filter((n) => n.toLowerCase().includes(q))
      .slice(0, 25)
      .map((n) => ({ name: n.slice(0, 100), value: n.slice(0, 100) })),
  );
}

/** Build the interactive Casual Match button + Tournament Name dropdown rows for pending Tournament lobbies. */
export function buildTournamentSetupRows(
  matchId: string,
  tournamentNames: readonly string[],
): Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>> {
  const rows: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>> = [];
  if (tournamentNames.length > 0) {
    rows.push(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`blitz:${matchId}:tourn_pick`)
          .setPlaceholder('🏆 Select Official Tournament...')
          .addOptions(
            tournamentNames.slice(0, 25).map((n) => ({
              label: n.slice(0, 100),
              description: 'Official Tournament (shots hidden + /tprofile tracked)',
              value: n.slice(0, 100),
            })),
          ),
      ),
    );
  }
  rows.push(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`blitz:${matchId}:tourn_casual`)
        .setLabel('🏟️ Casual Match (Hidden Rules • No /tprofile)')
        .setStyle(ButtonStyle.Secondary),
    ),
  );
  return rows;
}

/** Build a fresh Casual Match vs Official Tournament picker payload when `/toss` or `/start` is run while pending. */
export async function buildPendingTournamentPromptPayload(
  store: IMatchStore,
  guildId: string,
  match: MatchState,
  actionHint: string,
) {
  const names = await store.listTournaments(guildId);
  return {
    content: `🏆 ${formatPlayerMention(match, match.hostId)} choose **Casual Match** or select an **Official Tournament** below ${actionHint}:`,
    components: buildTournamentSetupRows(match.id, names),
  };
}

/** Handle `/tournament add`, `/tournament remove`, and `/tournament list`. */
export async function handleTournamentCommand(
  interaction: ChatInputCommandInteraction,
  store: IMatchStore,
  ownerIds: Set<string>,
): Promise<void> {
  const guildId = interaction.guildId!;
  const sub = interaction.options.getSubcommand(true);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (sub === 'list') {
    const names = await store.listTournaments(guildId);
    const embed = new EmbedBuilder()
      .setColor(0x0ea5e9)
      .setTitle(`🏆 Global Tournaments (${names.length}/25)`)
      .setDescription(
        names.length > 0
          ? names.map((n, i) => `**${i + 1}.** ${n}`).join('\n')
          : '*No official tournaments added yet. Bot Owner can feed names with `/tournament add`.*',
      );
    await interaction.editReply({ embeds: [embed] });
    return;
  }

  if (!isBotOwner(interaction.user.id, ownerIds)) {
    await interaction.editReply('❌ Only the **Bot Owner** can add or remove tournaments.');
    return;
  }

  const rawName = interaction.options.getString('name', true);
  if (sub === 'add') {
    const res = await store.addTournament(guildId, rawName, interaction.user.id);
    if (res.ok) logAuditEvent('tournament-logs', '🏆 Tournament Added', 0x0ea5e9, [`**Owner:** <@${interaction.user.id}> (\`${interaction.user.id}\`)`, `**Tournament:** ${res.name}`]);
    await interaction.editReply(res.ok ? `🏆 Added tournament **${res.name}**! Hosts can now pick it in \`/create type:Tournament\`.` : `❌ ${res.error}`);
    return;
  }

  const removed = await store.removeTournament(guildId, rawName);
  if (removed) logAuditEvent('tournament-logs', '🗑️ Tournament Removed', 0xf59e0b, [`**Owner:** <@${interaction.user.id}> (\`${interaction.user.id}\`)`, `**Tournament:** ${rawName.trim()}`]);
  await interaction.editReply(removed ? `🗑️ Removed tournament **${rawName.trim()}**.` : `❌ Tournament \`${rawName.trim()}\` not found.`);
}

/** Handle Host clicking `Casual Match` or selecting a Tournament Name on the `/create` card. */
export async function handleTournamentSetupComponent(
  ctx: ControllerContext,
  interaction: ButtonInteraction | StringSelectMenuInteraction,
  match: MatchState,
  action: 'tourn_casual' | 'tourn_pick',
  selectedName?: string,
): Promise<void> {
  const selection = action === 'tourn_casual'
    ? ({ kind: 'casual' } as const)
    : ({ kind: 'official', tournamentName: selectedName ?? '' } as const);
  if (selection.kind === 'official' && !selection.tournamentName) {
    await interaction.followUp({ content: '❌ Pick a valid tournament.', flags: MessageFlags.Ephemeral });
    return;
  }

  const isOwner = Boolean(ctx.ownerIds?.has(interaction.user.id));
  const res = selectTournamentSetup(match, interaction.user.id, selection, isOwner);
  if (!res.ok) {
    await interaction.followUp({ content: `❌ ${res.error}`, flags: MessageFlags.Ephemeral });
    return;
  }

  await ctx.persistAndReschedule(match);
  const [lobbyImg, crestUrls] = await Promise.all([
    getOptionalImage(ctx.store, match.guildId, resolveLobbyImageKey(match.mode, match.matchType)),
    getCrestOverrideUrls(ctx.store, match.guildId),
  ]);
  const botIcon = interaction.client?.user?.displayAvatarURL?.({ size: 256 });
  const updated = await buildMatchCreatedPayloadAsync(match, botIcon, lobbyImg, [], crestUrls);
  await interaction.editReply(updated).catch(() => {});
  await interaction.followUp({ content: res.events[0]!, flags: MessageFlags.Ephemeral }).catch(() => {});
}
