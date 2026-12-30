import { EmbedBuilder, MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import type { IMatchStore } from '../storage/types.js';
import { safeDefer, safeRespond } from './interactionReply.js';
import { hasBotPermission } from './permissionHelper.js';

export async function handleFantasyCommand(
  interaction: ChatInputCommandInteraction,
  store: IMatchStore,
  ownerIds: Set<string>,
): Promise<void> {
  const guildId = interaction.guildId!;
  const sub = interaction.options.getSubcommand(true);

  if (sub === 'toggle') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!(await hasBotPermission(guildId, interaction.user.id, 'community', store, ownerIds))) {
      await interaction.editReply('❌ Only the **Bot Owner** or **Community Admins** can toggle Fantasy League.');
      return;
    }
    const enabled = interaction.options.getBoolean('enabled', true);
    await store.economy.setFantasyEnabled(guildId, enabled);
    await interaction.editReply(
      enabled
        ? '✅ **Fantasy League ON!** Completed matches now award Fantasy Points to drafted squads.'
        : '⏸️ **Fantasy League OFF.**',
    );
    return;
  }

  if (sub === 'create') {
    const teamName = interaction.options.getString('name', true).trim().slice(0, 32);
    const p1 = interaction.options.getUser('player1', true);
    const p2 = interaction.options.getUser('player2', true);
    const p3 = interaction.options.getUser('player3', true);
    const ids = [...new Set([p1.id, p2.id, p3.id])];
    if (ids.length < 3) {
      await interaction.reply({ content: '❌ Pick 3 distinct players for your Fantasy squad.', flags: MessageFlags.Ephemeral });
      return;
    }
    const deferred = await safeDefer(interaction);
    const team = await store.economy.saveFantasyTeam(guildId, interaction.user.id, teamName, ids);
    await safeRespond(
      interaction,
      {
        embeds: [
          new EmbedBuilder()
            .setColor(0x0ea5e9)
            .setTitle(`🌟 Fantasy Squad Saved: ${team.teamName}`)
            .setDescription(team.rosterIds.map((id, i) => `**${i + 1}.** <@${id}>`).join('\n')),
        ],
      },
      deferred,
    );
    return;
  }

  if (sub === 'myteam') {
    const deferred = await safeDefer(interaction);
    const target = interaction.options.getUser('player') ?? interaction.user;
    const [team, settings] = await Promise.all([
      store.economy.getFantasyTeam(guildId, target.id),
      store.economy.getFantasySettings(guildId),
    ]);
    if (!team) {
      await safeRespond(interaction, { content: `*${target.username} hasn't drafted a Fantasy team yet.* Run \`/fantasy create\`.`, flags: MessageFlags.Ephemeral }, deferred);
      return;
    }
    await safeRespond(
      interaction,
      {
        embeds: [
          new EmbedBuilder()
            .setColor(0x38bdf8)
            .setTitle(`🌟 ${team.teamName} (${target.username})`)
            .setDescription(
              `Status: ${settings.enabled ? '🟢 Active' : '🔴 Paused'} • Total Points: **${team.totalPoints.toFixed(1)}**\n\n` +
                team.rosterIds.map((id, i) => `**${i + 1}.** <@${id}>`).join('\n'),
            ),
        ],
      },
      deferred,
    );
    return;
  }

  // leaderboard
  const deferred = await safeDefer(interaction);
  const teams = await store.economy.getFantasyLeaderboard(guildId, 15);
  const desc = teams.length
    ? teams.map((t, i) => `**${i + 1}. ${t.teamName}** (<@${t.userId}>) — **${t.totalPoints.toFixed(1)}** pts`).join('\n')
    : '*No fantasy teams drafted yet. Use `/fantasy create`!*';
  await safeRespond(
    interaction,
    {
      embeds: [new EmbedBuilder().setColor(0xfacc15).setTitle('🏆 Fantasy League Leaderboard').setDescription(desc)],
    },
    deferred,
  );
}
