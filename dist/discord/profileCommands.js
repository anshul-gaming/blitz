import { EmbedBuilder, MessageFlags, } from 'discord.js';
import { normalizeShopItemKey, SHOP_CATALOG } from '../engine/shopCatalog.js';
import { resolveSafeDisplayName } from '../renderers/avatarCache.js';
import { isValidHttpUrl } from './gifHelper.js';
import { getOptionalImage } from './imageHelper.js';
import { hasBotPermission } from './permissionHelper.js';
import { buildPresetsEmbed, buildProfileDisplayPayload, resolveProfileMedia } from './profileEmbeds.js';
export async function handleProfileCommand(interaction, store) {
    const guildId = interaction.guildId;
    const sub = interaction.options.getSubcommand(true);
    if (sub === 'view') {
        await interaction.deferReply();
        const target = interaction.options.getUser('player') ?? interaction.user;
        const [stats, profile, badgeIds, defaultBannerUrl] = await Promise.all([
            store.getPlayerStats(guildId, target.id),
            store.getProfile(guildId, target.id),
            store.economy.getBadges(guildId, target.id),
            getOptionalImage(store, guildId, 'default_profile_banner'),
        ]);
        const safeName = resolveSafeDisplayName(target.displayName || target.globalName, target.username);
        const payload = await buildProfileDisplayPayload({
            guildId,
            userId: target.id,
            username: safeName,
            discordAvatarUrl: target.displayAvatarURL({ size: 512 }),
            botIconUrl: interaction.client.user?.displayAvatarURL({ size: 256 }),
            stats,
            profile,
            badgeIds,
            defaultBannerUrl,
        });
        await interaction.editReply(payload);
        return;
    }
    if (sub === 'badge_limit') {
        const count = interaction.options.getInteger('count', true);
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        await store.setProfileField(guildId, interaction.user.id, 'badge_limit', String(count));
        await interaction.editReply(`✅ Profile badge display limit set to **${count}**${count === 0 ? ' (badges hidden on profile)' : ''}.`);
        return;
    }
    if (sub === 'presets') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const kind = interaction.options.getString('kind');
        const presets = await store.listProfilePresets(guildId, kind ?? undefined);
        await interaction.editReply({ embeds: [buildPresetsEmbed(presets)] });
        return;
    }
    if (sub === 'set_bio') {
        const bio = interaction.options.getString('bio', true).trim();
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        await store.setProfileField(guildId, interaction.user.id, 'bio', bio);
        await interaction.editReply(`✅ Profile bio updated to:\n> ${bio}`);
        return;
    }
    if (sub === 'clear') {
        const target = interaction.options.getString('target', true);
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        await store.setProfileField(guildId, interaction.user.id, target, null);
        await interaction.editReply(`🗑️ Reset your profile **${target}** to default.`);
        return;
    }
    if (sub === 'equip') {
        await handleEquipCosmetic(interaction, store, guildId);
        return;
    }
}
async function handleEquipCosmetic(interaction, store, guildId) {
    const kind = interaction.options.getString('type', true);
    const rawName = interaction.options.getString('name', true).trim();
    const normKey = normalizeShopItemKey(rawName);
    const lowRaw = rawName.toLowerCase();
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const [inv, customItems] = await Promise.all([
        store.economy.listInventory(guildId, interaction.user.id),
        store.economy.listCustomShopItems(guildId),
    ]);
    const catalog = [...SHOP_CATALOG, ...customItems];
    const ownedOfKind = inv.filter((i) => i.itemKind === kind);
    const owned = ownedOfKind.find((i) => {
        if (i.itemKey.toLowerCase() === lowRaw || i.itemKey === normKey)
            return true;
        const cat = catalog.find((c) => c.key === i.itemKey && c.kind === kind);
        return Boolean(cat && (cat.name.toLowerCase() === lowRaw || normalizeShopItemKey(cat.name) === normKey));
    });
    if (!owned) {
        const shopMatch = catalog.find((c) => c.kind === kind && (c.key === lowRaw || c.key === normKey || c.name.toLowerCase() === lowRaw || normalizeShopItemKey(c.name) === normKey));
        if (shopMatch) {
            await interaction.editReply(`❌ You don't own **${shopMatch.name}** (\`${shopMatch.key}\`) in your inventory yet. Buy it first with \`/buy item:${shopMatch.key}\`.`);
            return;
        }
        const ownedNames = ownedOfKind.map((i) => `\`${i.itemKey}\``);
        await interaction.editReply(ownedNames.length > 0
            ? `❌ \`${rawName}\` is not in your ${kind} inventory. Your owned ${kind}s: ${ownedNames.join(', ')}`
            : `❌ You don't own any ${kind}s in your inventory yet. Visit \`/shop\` to buy one!`);
        return;
    }
    const catalogMatch = catalog.find((c) => c.key === owned.itemKey && c.kind === kind);
    const presetFallback = catalogMatch?.assetPath ? null : await store.getProfilePreset(guildId, kind, owned.itemKey);
    const assetUrl = catalogMatch?.assetPath ?? presetFallback?.url ?? null;
    if (!assetUrl) {
        await interaction.editReply(`❌ Could not resolve image asset for \`${owned.itemKey}\`. Ask an admin to re-add it with \`/shopadmin add\`.`);
        return;
    }
    await store.setProfileField(guildId, interaction.user.id, kind, assetUrl);
    const displayName = catalogMatch?.name ?? owned.itemKey;
    const files = [];
    const imgUrl = resolveProfileMedia(assetUrl, null, files);
    const preview = new EmbedBuilder()
        .setColor(0x22c55e)
        .setTitle(`✅ Equipped ${kind === 'avatar' ? 'Profile Avatar' : 'Profile Banner'}: ${displayName}`);
    if (imgUrl) {
        if (kind === 'avatar')
            preview.setThumbnail(imgUrl);
        else
            preview.setImage(imgUrl);
    }
    await interaction.editReply({ embeds: [preview], files });
}
export async function handleProfileAdminCommand(interaction, store, ownerIds) {
    const guildId = interaction.guildId;
    const sub = interaction.options.getSubcommand(true);
    if (sub === 'list') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const kind = interaction.options.getString('kind');
        const presets = await store.listProfilePresets(guildId, kind ?? undefined);
        await interaction.editReply({ embeds: [buildPresetsEmbed(presets)] });
        return;
    }
    const allowed = await hasBotPermission(guildId, interaction.user.id, 'community', store, ownerIds);
    if (!allowed) {
        await interaction.reply({
            content: '❌ Only the **Bot Owner** or **Community Admins** can manage presets & tournament stats.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }
    if (sub === 'tournament') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const target = interaction.options.getUser('player', true);
        const goals = interaction.options.getInteger('goals', true);
        const assists = interaction.options.getInteger('assists', true);
        const saves = interaction.options.getInteger('saves', true);
        const matches = interaction.options.getInteger('matches') ?? undefined;
        const mode = interaction.options.getString('mode') === 'set' ? 'set' : 'add';
        await store.adjustTournamentStats(guildId, target.id, target.username, {
            goals,
            assists,
            saves,
            matches,
            overwrite: mode === 'set',
        });
        const updated = await store.getPlayerStats(guildId, target.id);
        await interaction.editReply(`🏆 Updated <@${target.id}> Tournament Stats (${mode}): **${updated?.tournamentGoals ?? goals}G** • **${updated?.tournamentAssists ?? assists}A** • **${updated?.tournamentSaves ?? saves}SV**`);
        return;
    }
    const kind = interaction.options.getString('kind', true);
    const name = interaction.options.getString('name', true).trim().toLowerCase();
    if (sub === 'remove') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const ok = await store.removeProfilePreset(guildId, kind, name);
        await interaction.editReply(ok ? `🗑️ Removed ${kind} preset \`${name}\`.` : `Preset \`${name}\` not found.`);
        return;
    }
    const urlOpt = interaction.options.getString('url')?.trim();
    const fileOpt = interaction.options.getAttachment('file');
    const finalUrl = fileOpt?.url ?? urlOpt ?? '';
    if (!finalUrl || !isValidHttpUrl(finalUrl)) {
        await interaction.reply({
            content: '❌ Provide a valid image `url` or attach a `file`.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await store.addProfilePreset(guildId, kind, name, finalUrl, interaction.user.id);
    const embed = new EmbedBuilder()
        .setColor(0x22c55e)
        .setTitle(`✅ Saved ${kind} preset: \`${name}\``)
        .setImage(finalUrl);
    await interaction.editReply({ embeds: [embed] });
}
export async function handleProfileAutocomplete(interaction, store) {
    const cmd = interaction.commandName;
    if (!interaction.guildId || (cmd !== 'profile' && cmd !== 'profileadmin')) {
        await interaction.respond([]);
        return;
    }
    const focused = interaction.options.getFocused(true);
    if (focused.name !== 'name' && focused.name !== 'preset') {
        await interaction.respond([]);
        return;
    }
    const query = focused.value.trim().toLowerCase();
    if (cmd === 'profile') {
        const kind = interaction.options.getString('type');
        const [inv, customItems] = await Promise.race([
            Promise.all([
                store.economy.listInventory(interaction.guildId, interaction.user.id),
                store.economy.listCustomShopItems(interaction.guildId),
            ]),
            new Promise((resolve) => setTimeout(() => resolve([[], []]), 2000)),
        ]);
        const catalog = [...SHOP_CATALOG, ...customItems];
        const matches = inv
            .filter((i) => (kind ? i.itemKind === kind : i.itemKind === 'avatar' || i.itemKind === 'banner'))
            .map((i) => {
            const meta = catalog.find((c) => c.key === i.itemKey && c.kind === i.itemKind);
            const label = meta ? `${meta.name} (${i.itemKey}) • ${i.itemKind}` : `${i.itemKey} • ${i.itemKind}`;
            return { name: label.slice(0, 100), value: i.itemKey.slice(0, 100) };
        })
            .filter((m) => m.name.toLowerCase().includes(query) || m.value.toLowerCase().includes(query))
            .slice(0, 25);
        await interaction.respond(matches);
        return;
    }
    const kind = interaction.options.getString('kind') ?? undefined;
    const presets = await Promise.race([
        store.listProfilePresets(interaction.guildId, kind),
        new Promise((resolve) => setTimeout(() => resolve([]), 2000)),
    ]);
    const matches = presets
        .filter((p) => p.name.includes(query))
        .slice(0, 25)
        .map((p) => ({ name: `${p.name} (${p.kind})`.slice(0, 100), value: p.name.slice(0, 100) }));
    await interaction.respond(matches);
}
