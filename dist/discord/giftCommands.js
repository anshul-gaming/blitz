import { EmbedBuilder, SlashCommandBuilder, } from 'discord.js';
import { BSC_EMOJI, TOKEN_EMOJI, normalizeShopItemKey } from '../engine/shopCatalog.js';
import { logAuditEvent, logCurrencyUpdate } from './botLogBus.js';
import { isValidHttpUrl } from './gifHelper.js';
import { hasBotPermission } from './permissionHelper.js';
export const giftCommandBuilders = [
    new SlashCommandBuilder()
        .setName('giftcoins')
        .setDescription('Gift BFC cash & tokens directly to a player (Owner / Granted Gift Staff)')
        .addUserOption((o) => o.setName('player').setDescription('Recipient player').setRequired(true))
        .addIntegerOption((o) => o.setName('amount').setDescription('Amount of BFC cash to gift').setRequired(true).setMinValue(1))
        .addIntegerOption((o) => o.setName('tokens').setDescription('Optional bonus Tokens (PP)').setRequired(false).setMinValue(0))
        .addStringOption((o) => o.setName('note').setDescription('Optional gift message').setRequired(false).setMaxLength(100)),
    new SlashCommandBuilder()
        .setName('giftavatar')
        .setDescription('Gift and optionally equip an avatar for a player (Owner / Granted Gift Staff)')
        .addUserOption((o) => o.setName('player').setDescription('Recipient player').setRequired(true))
        .addStringOption((o) => o.setName('avatar').setDescription('Shop avatar key or direct http/https image URL').setRequired(false).setAutocomplete(true))
        .addAttachmentOption((o) => o.setName('file').setDescription('Upload avatar image directly').setRequired(false))
        .addBooleanOption((o) => o.setName('equip').setDescription('Equip onto player profile immediately (default true)').setRequired(false)),
];
export async function handleGiftAvatarAutocomplete(interaction, store) {
    if (!interaction.guildId)
        return void interaction.respond([]);
    const q = interaction.options.getFocused(true).value.trim().toLowerCase();
    const items = await store.economy.listCustomShopItems(interaction.guildId);
    const choices = items
        .filter((i) => i.kind === 'avatar' && (i.key.includes(q) || i.name.toLowerCase().includes(q)))
        .slice(0, 25)
        .map((i) => ({ name: `${i.name} (${i.key})`.slice(0, 100), value: i.key }));
    await interaction.respond(choices);
}
export async function handleGiftCommand(interaction, store, ownerIds) {
    const guildId = interaction.guildId;
    const cmd = interaction.commandName;
    await interaction.deferReply();
    if (!(await hasBotPermission(guildId, interaction.user.id, 'gift', store, ownerIds))) {
        await interaction.editReply('❌ Only the **Bot Owner** or staff granted **Gift Rewards** (`/botadmin grant access:gift`) can use this command.');
        return;
    }
    const target = interaction.options.getUser('player', true);
    if (target.bot) {
        await interaction.editReply('❌ Pick a human player (cannot gift rewards to bots).');
        return;
    }
    if (cmd === 'giftcoins') {
        const amount = interaction.options.getInteger('amount', true);
        const tokens = interaction.options.getInteger('tokens') ?? 0;
        const note = interaction.options.getString('note')?.trim();
        if (!Number.isSafeInteger(amount) || amount > 1_000_000_000_000_000) {
            await interaction.editReply('❌ Gift cash amount must be at most **1,000,000,000,000,000** BFC.');
            return;
        }
        if (!Number.isSafeInteger(tokens) || tokens > 2_000_000_000) {
            await interaction.editReply('❌ Gift tokens amount must be at most **2,000,000,000**.');
            return;
        }
        const econ = await store.economy.addCash(guildId, target.id, amount, tokens);
        const tokenSuffix = tokens > 0 ? ` + **${tokens.toLocaleString()}** ${TOKEN_EMOJI}` : '';
        logCurrencyUpdate({
            username: target.username, userId: target.id, action: 'Add',
            amountText: `💵 ${amount.toLocaleString()}${tokens > 0 ? ` • 🪙 ${tokens.toLocaleString()}` : ''}`,
            balanceText: `💵 ${econ.cash.toLocaleString()} • 🪙 ${econ.tokens.toLocaleString()}`,
            reason: `Gifted by ${interaction.user.username}${note ? ` (${note})` : ''}`,
        });
        logAuditEvent('gift-logs', '🎁 Coins Gifted', 0x22c55e, [
            `**Staff:** <@${interaction.user.id}> (\`${interaction.user.id}\`)`,
            `**Recipient:** ${target.username} — <@${target.id}> (\`${target.id}\`)`,
            `**Gifted:** 💵 ${amount.toLocaleString()}${tokens > 0 ? ` + 🪙 ${tokens.toLocaleString()}` : ''}`,
            note ? `**Note:** ${note}` : '',
        ].filter(Boolean));
        const embed = new EmbedBuilder()
            .setColor(0x22c55e)
            .setTitle('🎁 Coins Gifted!')
            .setThumbnail(target.displayAvatarURL({ size: 256 }))
            .setDescription([
            `<@${interaction.user.id}> gifted **${amount.toLocaleString()}** ${BSC_EMOJI}${tokenSuffix} to <@${target.id}>!`,
            note ? `📝 **Note:** ${note}` : null,
            '',
            `• **New Cash:** **${econ.cash.toLocaleString()}** ${BSC_EMOJI}`,
            `• **Tokens (PP):** **${econ.tokens.toLocaleString()}** ${TOKEN_EMOJI}`,
        ]
            .filter((l) => l !== null)
            .join('\n'));
        await interaction.editReply({ embeds: [embed] });
        return;
    }
    // /giftavatar
    const rawAvatar = interaction.options.getString('avatar')?.trim() ?? '';
    const attachment = interaction.options.getAttachment('file');
    const equip = interaction.options.getBoolean('equip') ?? true;
    const customItems = await store.economy.listCustomShopItems(guildId);
    const normKey = normalizeShopItemKey(rawAvatar);
    const shopMatch = rawAvatar
        ? customItems.find((i) => i.kind === 'avatar' && (i.key === rawAvatar.toLowerCase() || i.key === normKey))
        : undefined;
    const finalUrl = attachment?.url ?? shopMatch?.assetPath ?? rawAvatar;
    if (!finalUrl || !isValidHttpUrl(finalUrl)) {
        await interaction.editReply('❌ Select a shop avatar (`avatar:`), paste an `http/https` image URL, or attach an image `file`.');
        return;
    }
    if (shopMatch) {
        await store.economy.grantInventoryItem(guildId, target.id, 'avatar', shopMatch.key);
    }
    if (equip) {
        await store.setProfileField(guildId, target.id, 'avatar', finalUrl);
    }
    logAuditEvent('gift-logs', '🎁 Avatar Gifted', 0x38bdf8, [
        `**Staff:** <@${interaction.user.id}> (\`${interaction.user.id}\`)`,
        `**Recipient:** ${target.username} — <@${target.id}> (\`${target.id}\`)`,
        `**Avatar:** ${shopMatch ? `${shopMatch.name} (\`${shopMatch.key}\`)` : finalUrl}`,
        `**Equipped:** ${equip ? 'Yes' : 'No'}`,
    ]);
    const embed = new EmbedBuilder()
        .setColor(0x38bdf8)
        .setTitle('🎁 Avatar Gifted!')
        .setImage(finalUrl)
        .setDescription([
        `<@${interaction.user.id}> gifted ${shopMatch ? `**${shopMatch.name}**` : 'a custom avatar'} to <@${target.id}>!`,
        shopMatch ? '🎒 Unlocked permanently in `/inv`.' : null,
        equip ? '✅ Equipped directly to `/profile`!' : '🖼️ Ready in their `/profile` / inventory.',
    ]
        .filter(Boolean)
        .join('\n'))
        .setFooter({ text: 'Blitz Football • Gift Rewards (/botadmin grant/revoke access:gift)' });
    await interaction.editReply({ embeds: [embed] });
}
