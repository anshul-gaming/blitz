import { MessageFlags } from 'discord.js';
import { logAuditEvent, logCommandOutcome } from './botLogBus.js';
function formatSlashExecutedText(interaction) {
    const parts = [`/${interaction.commandName}`];
    const subGroup = interaction.options.getSubcommandGroup(false);
    if (subGroup)
        parts.push(subGroup);
    const sub = interaction.options.getSubcommand(false);
    if (sub)
        parts.push(sub);
    for (const opt of interaction.options.data) {
        const leafOpts = opt.type === 1 || opt.type === 2 ? opt.options ?? [] : [opt];
        for (const o of leafOpts) {
            if (o.type === 1 || o.type === 2)
                continue;
            if (o.attachment)
                parts.push(`${o.name}:[attachment]`);
            else if (o.value !== undefined)
                parts.push(`${o.name}:${String(o.value).slice(0, 40)}`);
        }
    }
    return parts.join(' ');
}
function getChannelName(interaction) {
    const ch = interaction.channel;
    return ch && 'name' in ch && typeof ch.name === 'string' ? ch.name : 'dm-or-unknown';
}
export async function dispatchLoggedInteraction(controller, spamGuard, interaction, logger) {
    if (!interaction.isChatInputCommand() && !interaction.isButton() && !interaction.isModalSubmit() && !interaction.isStringSelectMenu() && !interaction.isAutocomplete()) {
        return;
    }
    if (!interaction.isAutocomplete() && !controller.ownerIds.has(interaction.user.id)) {
        const rl = await spamGuard.checkRateLimit({
            userId: interaction.user.id,
            username: interaction.user.username,
            guildId: interaction.guildId,
            guildName: interaction.guild?.name ?? null,
            isComponent: !interaction.isChatInputCommand(),
            ownerIds: controller.ownerIds,
            store: controller.store,
        });
        if (rl.blocked) {
            if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
                await interaction.reply({ content: rl.message ?? '⏳ Slow down.', flags: MessageFlags.Ephemeral }).catch(() => { });
            }
            return;
        }
    }
    const slashExecuted = interaction.isChatInputCommand() ? formatSlashExecutedText(interaction) : '';
    const channelName = getChannelName(interaction);
    try {
        if (interaction.isChatInputCommand()) {
            await controller.handleSlashCommand(interaction);
            logCommandOutcome({
                guildName: interaction.guild?.name ?? 'Direct Message',
                guildId: interaction.guildId ?? 'dm',
                cmdName: interaction.commandName,
                authorName: interaction.user.username,
                authorId: interaction.user.id,
                executedText: slashExecuted,
                channelName,
                channelId: interaction.channelId ?? 'unknown',
                ok: true,
            });
        }
        else if (interaction.isAutocomplete()) {
            const t0 = Date.now();
            await controller.handleAutocomplete(interaction);
            logger.info({ cmd: interaction.commandName, ms: Date.now() - t0, responded: interaction.responded }, 'Autocomplete handled');
        }
        else if (interaction.isButton()) {
            await controller.handleButton(interaction);
        }
        else if (interaction.isModalSubmit()) {
            await controller.handleModalSubmit(interaction);
        }
        else if (interaction.isStringSelectMenu()) {
            await controller.handleSelectMenu(interaction);
        }
    }
    catch (err) {
        const code = err?.code;
        if (code === 10062 || code === 40060) {
            logger.warn({ err, cmd: interaction.isChatInputCommand() ? interaction.commandName : undefined }, 'Discord interaction expired or already acknowledged');
            return;
        }
        logger.error({ err }, 'Unhandled interaction error');
        const errText = err instanceof Error ? (err.stack ?? err.message) : String(err);
        if (interaction.isChatInputCommand()) {
            logCommandOutcome({
                guildName: interaction.guild?.name ?? 'Direct Message',
                guildId: interaction.guildId ?? 'dm',
                cmdName: interaction.commandName,
                authorName: interaction.user.username,
                authorId: interaction.user.id,
                executedText: slashExecuted,
                channelName,
                channelId: interaction.channelId ?? 'unknown',
                ok: false,
                errorText: errText,
            });
        }
        else if (!interaction.isAutocomplete()) {
            logAuditEvent('command-error-logs', `Component Error in ${interaction.guild?.name ?? 'Unknown'}`, 0xef4444, [
                `**User:** ${interaction.user.username} (\`${interaction.user.id}\`)`,
                `**Guild:** \`${interaction.guildId ?? 'dm'}\` • **Channel:** <#${interaction.channelId ?? 'unknown'}>`,
                `**CustomId:** \`${'customId' in interaction ? interaction.customId : 'modal'}\``,
                `\`\`\`\n${errText.slice(0, 900)}\n\`\`\``,
            ]);
        }
        if (interaction.isRepliable()) {
            if (interaction.deferred && !interaction.replied) {
                await interaction.editReply({ content: '⚠️ Something went wrong processing that action.' }).catch(() => { });
            }
            else if (!interaction.replied) {
                await interaction.reply({ content: '⚠️ Something went wrong processing that action.', flags: MessageFlags.Ephemeral }).catch(() => { });
            }
        }
    }
}
