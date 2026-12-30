import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { BOT_LOG_CHANNEL_DEFS, DEFAULT_LOG_GUILD_ID, LOG_SETTING_KEY, normalizeChannelSlug, } from './botLogChannels.js';
import { emitBotLog, logAuditEvent } from './botLogBus.js';
import { isBotOwner } from './permissionHelper.js';
export const logsetupCommandBuilder = new SlashCommandBuilder()
    .setName('logsetup')
    .setDescription('Configure Blitz Football backend logging server & channels (Bot Owner only)')
    .addSubcommand((s) => s.setName('status').setDescription('View active log server and configured channels'))
    .addSubcommand((s) => s
    .setName('setserver')
    .setDescription('Point logs to this server (or another Guild ID)')
    .addStringOption((o) => o.setName('guild_id').setDescription('Target log server ID (default: current server)').setRequired(false)))
    .addSubcommand((s) => s
    .setName('setup')
    .setDescription('Create any missing logging channels in the active/current log server')
    .addStringOption((o) => o.setName('guild_id').setDescription('Optional log server ID (default: active log server)').setRequired(false)))
    .addSubcommand((s) => s.setName('test').setDescription('Send a test ping into all active log channels + backup summary'))
    .addSubcommand((s) => s
    .setName('disable')
    .setDescription('Disable backend log dispatching')
    .addStringOption((o) => o.setName('confirm').setDescription('Type CONFIRM to turn off logs').setRequired(true)));
export async function handleLogSetupCommand(interaction, store, ownerIds, logService) {
    if (!isBotOwner(interaction.user.id, ownerIds)) {
        await interaction.reply({ content: '❌ Only the **Bot Owner** can configure `/logsetup`.', flags: MessageFlags.Ephemeral });
        return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const sub = interaction.options.getSubcommand(true);
    if (sub === 'disable') {
        if (interaction.options.getString('confirm', true).trim() !== 'CONFIRM') {
            return void interaction.editReply('❌ Type exact `CONFIRM` to disable backend logging.');
        }
        await store.setBotSetting?.(LOG_SETTING_KEY, 'off', interaction.user.id);
        logService?.invalidateCache();
        return void interaction.editReply('🔕 Backend logging disabled (`log_guild_id = off`).');
    }
    if (sub === 'setserver') {
        const guildId = (interaction.options.getString('guild_id') ?? interaction.guildId ?? '').trim();
        if (!/^\d{17,22}$/.test(guildId)) {
            return void interaction.editReply('❌ Provide a valid Discord Server ID.');
        }
        const targetGuild = await interaction.client.guilds.fetch(guildId).catch(() => null);
        if (!targetGuild) {
            return void interaction.editReply(`❌ Bot is not in server \`${guildId}\`. Invite the bot there first!`);
        }
        await store.setBotSetting?.(LOG_SETTING_KEY, guildId, interaction.user.id);
        logService?.invalidateCache();
        logAuditEvent('config-logs', 'Log Server Updated', 0x38bdf8, [
            `**Owner:** <@${interaction.user.id}> (\`${interaction.user.id}\`)`,
            `**New Log Server:** ${targetGuild.name} (\`${targetGuild.id}\`)`,
        ]);
        return void interaction.editReply(`✅ **Log Server Set:** **${targetGuild.name}** (\`${targetGuild.id}\`)\nRun \`/logsetup setup\` next to create any missing log channels.`);
    }
    if (sub === 'setup') {
        if (!logService)
            return void interaction.editReply('❌ Log service unavailable.');
        const explicitId = interaction.options.getString('guild_id')?.trim();
        if (explicitId) {
            if (!/^\d{17,22}$/.test(explicitId))
                return void interaction.editReply('❌ Invalid Guild ID.');
            await store.setBotSetting?.(LOG_SETTING_KEY, explicitId, interaction.user.id);
            logService.invalidateCache();
        }
        let guild = await logService.resolveTargetGuild();
        if (!guild && interaction.guild) {
            await store.setBotSetting?.(LOG_SETTING_KEY, interaction.guildId, interaction.user.id);
            logService.invalidateCache();
            guild = interaction.guild;
        }
        if (!guild)
            return void interaction.editReply('❌ Target log guild could not be found.');
        const res = await logService.setupChannelsInGuild(guild);
        return void interaction.editReply({
            embeds: [
                new EmbedBuilder()
                    .setColor(0x22c55e)
                    .setTitle(`🛠️ Log Setup Complete • ${guild.name}`)
                    .setDescription([
                    `✅ **Already Present (${res.existing.length}):** ${res.existing.map((c) => `\`#${c}\``).join(', ') || 'None'}`,
                    `🆕 **Created (${res.created.length}):** ${res.created.map((c) => `\`#${c}\``).join(', ') || 'None'}`,
                    res.failed.length ? `❌ **Failed (${res.failed.length}):** ${res.failed.map((c) => `\`#${c}\``).join(', ')} *(Check Manage Channels permission)*` : null,
                ]
                    .filter(Boolean)
                    .join('\n\n')),
            ],
        });
    }
    if (sub === 'test') {
        const guild = await logService?.resolveTargetGuild();
        if (!guild)
            return void interaction.editReply('❌ No active log guild reachable.');
        for (const def of BOT_LOG_CHANNEL_DEFS) {
            if (def.key === 'database-backup')
                continue;
            emitBotLog(def.key, {
                embeds: [
                    new EmbedBuilder()
                        .setColor(0x38bdf8)
                        .setTitle(`✅ Log Test • #${def.key}`)
                        .setDescription(`Triggered by <@${interaction.user.id}> in **${guild.name}**`),
                ],
            });
        }
        await logService?.emitBackupHeartbeat();
        return void interaction.editReply(`📡 Sent test pings across log channels + storage snapshot in **${guild.name}** (\`${guild.id}\`).`);
    }
    // status
    const activeGuild = await logService?.resolveTargetGuild();
    const configuredSetting = await store.getBotSetting?.(LOG_SETTING_KEY).catch(() => null);
    const channels = activeGuild ? await activeGuild.channels.fetch().catch(() => null) : null;
    const lines = BOT_LOG_CHANNEL_DEFS.map((d) => {
        const found = channels?.find((c) => c && c.isTextBased() && !c.isThread() && normalizeChannelSlug(c.name) === d.key);
        if (found)
            return `✅ \`#${d.key}\` → <#${found.id}>`;
        if (d.fallback)
            return `🟡 \`#${d.key}\` → fallback \`#${d.fallback}\` *(create with /logsetup setup)*`;
        return `❌ \`#${d.key}\` *(missing)*`;
    });
    return void interaction.editReply({
        embeds: [
            new EmbedBuilder()
                .setColor(activeGuild ? 0x22c55e : 0xf59e0b)
                .setTitle('📋 Blitz Football Backend Logs Status')
                .setDescription([
                `**Active Log Server:** ${activeGuild ? `**${activeGuild.name}** (\`${activeGuild.id}\`)` : '*None / Disabled*'}`,
                `**Setting Source:** \`${configuredSetting ?? `env / default (${DEFAULT_LOG_GUILD_ID})`}\``,
                '',
                ...lines,
            ].join('\n')),
        ],
    });
}
