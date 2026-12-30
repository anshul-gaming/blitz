import { EmbedBuilder, MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction, type PermissionsBitField } from 'discord.js';
import { getRequiredPlayerCount } from '../engine/stateMachine.js';
import type { IMatchStore } from '../storage/types.js';
import type { MatchState } from '../types/match.js';
import { hasAnyBotPermission } from './permissionHelper.js';
import { safeDefer, safeRespond } from './interactionReply.js';

export const lfmCommandBuilders = [
  new SlashCommandBuilder()
    .setName('lfm')
    .setDescription('Ping the Looking-For-Member role to invite players to join a match (5m cooldown)')
    .addStringOption((o) => o.setName('note').setDescription('Optional note (e.g. Need 1 DEF)').setRequired(false).setMaxLength(100)),
  new SlashCommandBuilder()
    .setName('lfmadmin')
    .setDescription('Configure the /lfm Looking-For-Member ping role (Mods / Bot Owner)')
    .addSubcommand((s) =>
      s
        .setName('set_role')
        .setDescription('Set the role pinged when someone runs /lfm')
        .addRoleOption((o) => o.setName('role').setDescription('Role to ping for match invites').setRequired(true)),
    )
    .addSubcommand((s) => s.setName('clear_role').setDescription('Disable /lfm pings by clearing the LFM role'))
    .addSubcommand((s) => s.setName('status').setDescription('Check the configured /lfm role and cooldown')),
];

export async function hasLfmModPermission(
  guildId: string,
  userId: string,
  perms: Readonly<PermissionsBitField> | null | undefined,
  store: IMatchStore,
  ownerIds: Set<string>,
): Promise<boolean> {
  if (ownerIds.has(userId)) return true;
  if (perms?.has('Administrator') || perms?.has('ManageGuild') || perms?.has('ManageRoles') || perms?.has('ModerateMembers')) {
    return true;
  }
  return hasAnyBotPermission(guildId, userId, ['moderation', 'community'], store, ownerIds);
}

function findOpenLobbyForGuild(matches: Map<string, MatchState>, guildId: string, channelId: string): MatchState | null {
  const local = matches.get(channelId);
  if (local && local.status === 'LOBBY') return local;
  for (const m of matches.values()) {
    if (m.guildId === guildId && m.status === 'LOBBY') return m;
  }
  return null;
}

export async function handleLfmCommand(
  ctx: { matches: Map<string, MatchState>; store: IMatchStore; ownerIds: Set<string> },
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const guildId = interaction.guildId!;
  const cmd = interaction.commandName;

  if (cmd === 'lfmadmin') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const allowed = await hasLfmModPermission(guildId, interaction.user.id, interaction.memberPermissions, ctx.store, ctx.ownerIds);
    if (!allowed) {
      await interaction.editReply('❌ Only **Server Moderators**, **Bot Owner**, or **Moderation Staff** can configure `/lfm`.');
      return;
    }
    const sub = interaction.options.getSubcommand(true);
    if (sub === 'set_role') {
      const role = interaction.options.getRole('role', true);
      if (role.id === guildId) {
        await interaction.editReply('❌ You cannot set `@everyone` as the `/lfm` ping role.');
        return;
      }
      await ctx.store.economy.updateGuildSettings(guildId, { lfmRoleId: role.id });
      await interaction.editReply({ content: `✅ Set \`/lfm\` ping role to <@&${role.id}> (5-minute server cooldown).`, allowedMentions: { parse: [] } });
      return;
    }
    if (sub === 'clear_role') {
      await ctx.store.economy.updateGuildSettings(guildId, { lfmRoleId: null });
      await interaction.editReply('🗑️ Cleared the `/lfm` ping role.');
      return;
    }
    const gs = await ctx.store.economy.getGuildSettings(guildId);
    const nextAt = (gs.lastLfmAt ?? 0) + 5 * 60 * 1000;
    const cdText = gs.lastLfmAt && Date.now() < nextAt ? `Cooldown ends <t:${Math.ceil(nextAt / 1000)}:R>` : 'Ready now';
    await interaction.editReply({
      content: `📣 **LFM Role:** ${gs.lfmRoleId ? `<@&${gs.lfmRoleId}>` : '*not set*'} • **Status:** ${cdText}`,
      allowedMentions: { parse: [] },
    });
    return;
  }

  const localMatch = ctx.matches.get(interaction.channelId);
  if (localMatch && localMatch.status !== 'LOBBY') {
    await interaction.reply({ content: '❌ The match in this channel is already full or live.', flags: MessageFlags.Ephemeral });
    return;
  }

  const deferred = await safeDefer(interaction);
  const res = await ctx.store.economy.tryTriggerLfmPing(guildId, Date.now());
  if (!res.ok) {
    const msg = res.missingRole
      ? '❌ No LFM role has been set yet. A server moderator can configure one with `/lfmadmin set_role role:@Role`.'
      : `⏳ \`/lfm\` is on cooldown! Try again <t:${Math.ceil((res.nextAt ?? Date.now()) / 1000)}:R>.`;
    await safeRespond(interaction, { content: msg, flags: MessageFlags.Ephemeral }, deferred);
    return;
  }

  const lobby = findOpenLobbyForGuild(ctx.matches, guildId, interaction.channelId);
  const note = interaction.options.getString('note')?.trim();
  const lines: string[] = [];
  if (lobby) {
    const count = Object.keys(lobby.slots).length;
    const req = getRequiredPlayerCount(lobby);
    lines.push(`<@${interaction.user.id}> is looking for players in <#${lobby.channelId}>!`);
    lines.push(`⚽ **Match:** ${lobby.teamSize ?? '3v3'} ${lobby.mode} (${lobby.matchType}) • **Slots:** ${count}/${req} (**${Math.max(1, req - count)}** open)`);
    lines.push(`➡️ Run \`/join\` in <#${lobby.channelId}> to join!`);
  } else {
    lines.push(`<@${interaction.user.id}> is looking for players to join a Blitz Football match in <#${interaction.channelId}>!`);
    lines.push('➡️ Run `/create` or `/join` to play!');
  }
  if (note) lines.push(`📝 **Note:** ${note}`);

  const embed = new EmbedBuilder()
    .setColor(0x22c55e)
    .setTitle('📣 Looking For Members!')
    .setDescription(lines.join('\n'))
    .setFooter({ text: 'Blitz Football • 5-minute cooldown between /lfm pings' });

  await safeRespond(
    interaction,
    {
      content: `<@&${res.roleId}>`,
      embeds: [embed],
      allowedMentions: { roles: [res.roleId!] },
    },
    deferred,
  );
}
