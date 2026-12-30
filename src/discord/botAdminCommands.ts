import {
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import type { IMatchStore } from '../storage/types.js';
import { logAdminRoleChange } from './botLogBus.js';
import {
  ACCESS_PRESETS,
  BOT_ACCESS_CHOICES,
  formatPermissionTags,
  grantBotAccess,
  hasAnyBotStaffAccess,
  isBotOwner,
  resolveRoleTitle,
  revokeBotAccess,
  type BotAccessKey,
} from './permissionHelper.js';

export const botadminCommandBuilder = new SlashCommandBuilder()
  .setName('botadmin')
  .setDescription('Manage manual permission hierarchy & staff roles (Bot Owner only)')
  .addSubcommand((sub) =>
    sub
      .setName('grant')
      .setDescription('Grant a role tier or permission to a user (Owner only)')
      .addUserOption((o) => o.setName('user').setDescription('Target user').setRequired(true))
      .addStringOption((o) =>
        o
          .setName('access')
          .setDescription('Role tier or individual permission')
          .setRequired(true)
          .addChoices(...BOT_ACCESS_CHOICES),
      )
      .addBooleanOption((o) =>
        o
          .setName('replace')
          .setDescription('Replace their current permissions instead of adding (default: False)')
          .setRequired(false),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('revoke')
      .setDescription('Revoke a role/permission or all powers from a user (Owner only)')
      .addUserOption((o) => o.setName('user').setDescription('Target user').setRequired(true))
      .addStringOption((o) =>
        o
          .setName('access')
          .setDescription('Role/permission to remove (default: All)')
          .setRequired(false)
          .addChoices(
            { name: 'All Permissions (Remove Completely)', value: 'all' },
            ...BOT_ACCESS_CHOICES,
          ),
      ),
  )
  .addSubcommand((sub) =>
    sub.setName('list').setDescription('View Bot Owner & delegated staff hierarchy'),
  )
  .addSubcommand((sub) =>
    sub
      .setName('clear')
      .setDescription('Clear all global delegated permissions (Owner only)')
      .addStringOption((o) =>
        o.setName('confirm').setDescription('Type exact CONFIRM to clear all staff').setRequired(true),
      ),
  )
  .addSubcommand((sub) =>
    sub.setName('fillbots').setDescription('Fill open lobby slots with practice bots (Owner / Granted Fillbots Staff)'),
  );

/** Handle `/botadmin` hierarchy grant, revoke, list, and clear subcommands. */
export async function handleBotAdminCommand(
  interaction: ChatInputCommandInteraction,
  store: IMatchStore,
  ownerIds: Set<string>,
): Promise<void> {
  const guildId = interaction.guildId!;
  const sub = interaction.options.getSubcommand(true);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (sub === 'list') {
    const canView = await hasAnyBotStaffAccess(guildId, interaction.user.id, store, ownerIds);
    if (!canView) {
      await interaction.editReply('❌ Only the Bot Owner or delegated staff can view the hierarchy.');
      return;
    }
    const records = (await store.listUserPermissions(guildId))
      .filter((r) => !ownerIds.has(r.userId))
      .sort((a, b) => b.permissions.length - a.permissions.length);

    const ownersText =
      [...ownerIds].map((id) => `👑 <@${id}> — **Bot Owner** *(All Powers + Hierarchy + Reset)*`).join('\n') ||
      '*Auto-detected app owner*';
    const staffText = records.length
      ? records
          .map((r) => `• <@${r.userId}> — **${resolveRoleTitle(r.permissions)}** (${formatPermissionTags(r.permissions)})`)
          .join('\n')
      : '*None configured yet — Owner can assign roles with `/botadmin grant`.*';

    const embed = new EmbedBuilder()
      .setColor(0xfacc15)
      .setTitle('👑 Blitz Football Authority Hierarchy')
      .addFields(
        { name: 'Tier 1 — Bot Owner (Full Control)', value: ownersText },
        { name: 'Tier 2 — Delegated Permissions', value: staffText.slice(0, 1024) },
        {
          name: '⚙️ Manual Management (Owner Only)',
          value:
            '• `/botadmin grant user:@User access:<Role>`\n' +
            '• `/botadmin revoke user:@User [access:<Role|All>]`\n' +
            '• `/botadmin clear confirm:CONFIRM`',
        },
      );
    await interaction.editReply({ embeds: [embed] });
    return;
  }

  if (!isBotOwner(interaction.user.id, ownerIds)) {
    await interaction.editReply('❌ Only the **Bot Owner** can modify the permission hierarchy.');
    return;
  }

  if (sub === 'clear') {
    const confirm = interaction.options.getString('confirm', true).trim();
    if (confirm !== 'CONFIRM') {
      await interaction.editReply('❌ Type exact `CONFIRM` to clear all delegated permissions.');
      return;
    }
    const count = await store.clearAllUserPermissions(guildId);
    logAdminRoleChange({ action: 'Clear', ownerName: interaction.user.username, ownerId: interaction.user.id, details: `Cleared **${count}** delegated staff record(s)` });
    await interaction.editReply(`🧹 Cleared **${count}** delegated staff record(s). Only **Bot Owner** currently holds admin powers.`);
    return;
  }

  const target = interaction.options.getUser('user', true);
  if (target.bot) {
    await interaction.editReply('❌ Cannot assign staff permissions to a bot.');
    return;
  }
  if (ownerIds.has(target.id)) {
    await interaction.editReply('👑 That user is a **Bot Owner** and already holds permanent all-powers control.');
    return;
  }

  if (sub === 'grant') {
    const accessKey = interaction.options.getString('access', true) as BotAccessKey;
    const replace = interaction.options.getBoolean('replace') ?? false;
    const next = await grantBotAccess(guildId, target.id, accessKey, interaction.user.id, store, replace);
    const meta = ACCESS_PRESETS[accessKey];
    logAdminRoleChange({ action: 'Add', ownerName: interaction.user.username, ownerId: interaction.user.id, targetName: target.username, targetId: target.id, details: `${meta.label} (${formatPermissionTags(next)})` });
    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setTitle('✅ Permissions Updated')
      .setDescription(
        `<@${target.id}> is now **${resolveRoleTitle(next)}**.\n` +
          `**Active Powers:** ${formatPermissionTags(next)}\n` +
          `*Granted: ${meta.label} (${meta.summary})*`,
      );
    await interaction.editReply({ embeds: [embed] });
    return;
  }

  if (sub === 'revoke') {
    const accessKey = (interaction.options.getString('access') ?? 'all') as BotAccessKey | 'all';
    const res = await revokeBotAccess(guildId, target.id, accessKey, interaction.user.id, store);
    if (!res.hadAny) {
      await interaction.editReply(`ℹ️ <@${target.id}> did not have that permission.`);
      return;
    }
    logAdminRoleChange({
      action: 'Remove', ownerName: interaction.user.username, ownerId: interaction.user.id, targetName: target.username, targetId: target.id,
      details: accessKey === 'all' ? 'Removed all delegated permissions' : `Revoked ${accessKey} (Remaining: ${formatPermissionTags(res.remaining) || 'None'})`,
    });
    const detail =
      res.remaining.length > 0
        ? `Remaining powers: **${resolveRoleTitle(res.remaining)}** (${formatPermissionTags(res.remaining)})`
        : 'All delegated powers removed.';
    await interaction.editReply(`🗑️ Updated <@${target.id}>. ${detail}`);
  }
}
