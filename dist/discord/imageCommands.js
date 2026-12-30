import { EmbedBuilder, MessageFlags } from 'discord.js';
import { logAuditEvent } from './botLogBus.js';
import { isValidHttpUrl } from './gifHelper.js';
import { hasBotPermission } from './permissionHelper.js';
import { probeRemoteImageDimensions } from './gifValidation.js';
import { getTemporaryMediaUrlReason, isDiscordEphemeralAttachmentUrl } from './mediaHealth.js';
import { attachImageOverrideOrLocal, BOT_IMAGE_SPECS, resolveImageSlotInput, } from './imageHelper.js';
export async function handleImageAutocomplete(interaction) {
    const focused = interaction.options.getFocused(true);
    if (focused.name !== 'slot') {
        await interaction.respond([]);
        return;
    }
    const tokens = focused.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matches = BOT_IMAGE_SPECS.filter((s) => {
        const hay = `${s.label} ${s.key} ${s.description}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
    })
        .slice(0, 25)
        .map((s) => ({ name: `${s.label} (${s.key})`.slice(0, 100), value: s.key }));
    await interaction.respond(matches);
}
function formatImageListDescription(saved) {
    const full = [
        ...BOT_IMAGE_SPECS.map((spec) => {
            const customUrl = saved[spec.key];
            const sourceLine = customUrl
                ? `✅ **Custom:** [Open](${customUrl})`
                : `📁 \`assets/${spec.defaultFolder}/${spec.defaultFile}\``;
            return `• **${spec.label}** (\`${spec.key}\`) — ${sourceLine}\n  *${spec.description}*`;
        }),
        '',
        '⚙️ **Commands:** `/image view` • `/image set` • `/image reset`',
    ].join('\n');
    if (full.length <= 4000)
        return full;
    return BOT_IMAGE_SPECS.map((s) => `• **${s.label}** (\`${s.key}\`): ${saved[s.key] ? `[Custom](${saved[s.key]})` : `\`${s.defaultFile}\``}`)
        .join('\n')
        .slice(0, 4000);
}
export async function handleImageCommand(interaction, store, ownerIds) {
    const guildId = interaction.guildId;
    const sub = interaction.options.getSubcommand(true);
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (sub === 'list') {
        const saved = await store.listImages(guildId);
        const customCount = Object.keys(saved).length;
        const embed = new EmbedBuilder()
            .setColor(0x0ea5e9)
            .setTitle(`🖼️ Blitz Football Image List (${customCount}/${BOT_IMAGE_SPECS.length} Custom)`)
            .setDescription(formatImageListDescription(saved))
            .setFooter({ text: 'Owners & Bot Admins can replace any image with /image set or revert with /image reset' });
        await interaction.editReply({ embeds: [embed] });
        return;
    }
    if (sub === 'view') {
        const rawSlot = interaction.options.getString('slot', true);
        const spec = resolveImageSlotInput(rawSlot);
        if (!spec) {
            await interaction.editReply('❌ Unknown image slot. Pick a slot from autocomplete or `/image list`.');
            return;
        }
        const key = spec.key;
        const customUrl = await store.getImage(guildId, key);
        const embed = new EmbedBuilder()
            .setColor(customUrl ? 0x22c55e : 0x0ea5e9)
            .setTitle(`🖼️ ${spec.label} (\`${spec.key}\`)`)
            .setDescription([
            spec.description,
            '',
            customUrl
                ? `✅ **Active Source:** Custom override ([Open URL](${customUrl}))`
                : `📁 **Active Source:** Local default \`assets/${spec.defaultFolder}/${spec.defaultFile}\``,
        ].join('\n'));
        const files = attachImageOverrideOrLocal(embed, key, customUrl, false);
        await interaction.editReply({ embeds: [embed], files });
        return;
    }
    const allowed = await hasBotPermission(guildId, interaction.user.id, 'images', store, ownerIds);
    if (!allowed) {
        await interaction.editReply('❌ Only the Bot Owner or delegated Bot Admins (Image Managers) can manage bot images.');
        return;
    }
    const rawSlot = interaction.options.getString('slot', true);
    const spec = resolveImageSlotInput(rawSlot);
    if (!spec) {
        await interaction.editReply('❌ Unknown image slot. Pick a slot from autocomplete or `/image list`.');
        return;
    }
    const key = spec.key;
    if (sub === 'reset') {
        const removed = await store.deleteImage(guildId, key);
        if (removed)
            logAuditEvent('config-logs', '🖼️ Bot Image Reset', 0xf59e0b, [`**Staff:** <@${interaction.user.id}> (\`${interaction.user.id}\`)`, `**Slot:** \`${spec.key}\``]);
        const text = removed
            ? `♻️ Reverted **${spec.label}** (\`${spec.key}\`) back to \`assets/${spec.defaultFolder}/${spec.defaultFile}\`.`
            : `ℹ️ **${spec.label}** (\`${spec.key}\`) is already using its local default.`;
        await interaction.editReply(text);
        return;
    }
    const urlOpt = interaction.options.getString('url')?.trim();
    const fileOpt = interaction.options.getAttachment('file');
    const rawInput = (fileOpt?.url ?? urlOpt ?? '').trim();
    if (!rawInput || !isValidHttpUrl(rawInput)) {
        await interaction.editReply('❌ Provide a valid `url` (http/https) or upload an image `file`.');
        return;
    }
    const tempErr = getTemporaryMediaUrlReason(rawInput);
    if (tempErr) {
        await interaction.editReply(tempErr);
        return;
    }
    const dims = await probeRemoteImageDimensions(rawInput, fetch, {
        width: fileOpt?.width,
        height: fileOpt?.height,
    });
    if (dims && (dims.width < 128 || dims.height < 64)) {
        await interaction.editReply(`❌ **Rejected (${dims.width}×${dims.height}):** Image is too small (min 128×64). Upload or link a clearer image.`);
        return;
    }
    await store.setImage(guildId, key, rawInput, interaction.user.id);
    logAuditEvent('config-logs', '🖼️ Bot Image Updated', 0x38bdf8, [`**Staff:** <@${interaction.user.id}> (\`${interaction.user.id}\`)`, `**Slot:** \`${spec.key}\``, `**URL:** ${rawInput}`]);
    const dimWarn = dims && dims.width < dims.height
        ? `⚠️ **Saved (${dims.width}×${dims.height}):** Landscape (16:9 / width > height) images fit Discord embeds best.`
        : undefined;
    const ephWarn = isDiscordEphemeralAttachmentUrl(rawInput)
        ? '⚠️ Uploaded via slash `file:` (`ephemeral-attachments` expire in ~24h). Paste a normal channel attachment link for permanent overrides.'
        : undefined;
    const warning = [dimWarn, ephWarn].filter(Boolean).join('\n') || undefined;
    const embed = new EmbedBuilder()
        .setColor(warning ? 0xf59e0b : 0x22c55e)
        .setTitle(`✅ Saved Image for ${spec.label} (\`${spec.key}\`)`)
        .setDescription(rawInput)
        .setImage(rawInput);
    if (dims)
        embed.setFooter({ text: `${dims.width}×${dims.height}` });
    await interaction.editReply({ content: warning ?? '', embeds: [embed] });
}
