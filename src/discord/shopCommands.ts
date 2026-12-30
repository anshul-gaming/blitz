import { EmbedBuilder, MessageFlags, type AutocompleteInteraction, type ChatInputCommandInteraction } from 'discord.js';
import { BSC_EMOJI, normalizeShopItemKey, SHOP_CATALOG } from '../engine/shopCatalog.js';
import type { IMatchStore } from '../storage/types.js';
import type { ShopCatalogItem } from '../types/economy.js';
import { logCurrencyUpdate } from './botLogBus.js';
import { isValidHttpUrl } from './gifHelper.js';
import { safeDefer, safeRespond } from './interactionReply.js';

function formatShopCategoryLines(items: readonly ShopCatalogItem[], ownedKeys: Set<string>, emptyMsg: string): string {
  if (items.length === 0) return emptyMsg;
  const lines: string[] = [];
  for (const item of items) {
    const preview = item.assetPath?.startsWith('http') ? ` ([Preview](${item.assetPath}))` : '';
    const line = `• **${item.name}** (\`${item.key}\`) — ${item.priceBsc.toLocaleString()} ${BSC_EMOJI}${preview}${ownedKeys.has(iKey(item)) ? ' ✅' : ''}`;
    if (lines.join('\n').length + line.length + 1 > 1000) {
      lines.push(`*...and ${items.length - lines.length} more*`);
      break;
    }
    lines.push(line);
  }
  return lines.join('\n');
}

function iKey(item: ShopCatalogItem): string {
  return item.key;
}

export async function handleShopAutocomplete(
  interaction: AutocompleteInteraction,
  store?: IMatchStore,
): Promise<void> {
  const focused = interaction.options.getFocused(true);
  const q = focused.value.trim().toLowerCase();
  const customItems = store && interaction.guildId
    ? await store.economy.listCustomShopItems(interaction.guildId)
    : [];
  const catalog = [...SHOP_CATALOG, ...customItems];
  const baseChoices = catalog.map((item) => ({
    name: `${item.name} (${item.kind}) — ${item.priceBsc.toLocaleString()} BFC`.slice(0, 100),
    value: item.key,
  }));
  await interaction.respond(
    baseChoices.filter((c) => c.value.includes(q) || c.name.toLowerCase().includes(q)).slice(0, 25),
  );
}

export async function handleShopAndInventoryCommand(
  interaction: ChatInputCommandInteraction,
  store: IMatchStore,
): Promise<void> {
  const guildId = interaction.guildId!;
  const userId = interaction.user.id;
  const cmd = interaction.commandName;

  if (cmd === 'shop') {
    const deferred = await safeDefer(interaction);
    const inv = await store.economy.listInventory(guildId, userId);
    const ownedKeys = new Set(inv.map((i) => i.itemKey));
    const econ = await store.economy.getEconomy(guildId, userId);

    const catalog = [...SHOP_CATALOG, ...(await store.economy.listCustomShopItems(guildId))];
    const celebs =
      catalog
        .filter((i) => i.kind.includes('celeb'))
        .map((i) => `**${i.name}** ${ownedKeys.has(i.key) ? '*(Owned)*' : ''} — ${i.priceBsc.toLocaleString()} ${BSC_EMOJI}\n*${i.description}* (\`/buy item:${i.key}\`)`)
        .join('\n') || '*No celebrations in shop.*';
    const avatars = formatShopCategoryLines(
      catalog.filter((i) => i.kind === 'avatar'),
      ownedKeys,
      '*No avatars in shop yet — Admins can add them with `/shopadmin add type:Avatar`.*',
    );
    const banners = formatShopCategoryLines(
      catalog.filter((i) => i.kind === 'banner'),
      ownedKeys,
      '*No banners in shop yet — Admins can add them with `/shopadmin add type:Banner`.*',
    );

    const embed = new EmbedBuilder()
      .setColor(0xff7900)
      .setTitle('🏪 Blitz Shop')
      .setDescription(`Your Cash: **${econ.cash.toLocaleString()}** ${BSC_EMOJI}`)
      .addFields(
        { name: '🎉 Celebrations', value: celebs },
        { name: '🖼️ Premium Avatars', value: avatars },
        { name: '🎌 Profile Banners', value: banners },
      );
    await safeRespond(interaction, { embeds: [embed] }, deferred);
    return;
  }

  if (cmd === 'inv') {
    const deferred = await safeDefer(interaction);
    const [inv, econ, customItems] = await Promise.all([
      store.economy.listInventory(guildId, userId),
      store.economy.getEconomy(guildId, userId),
      store.economy.listCustomShopItems(guildId),
    ]);
    const catalog = [...SHOP_CATALOG, ...customItems];
    const listText = inv.length
      ? inv
          .map((i) => {
            const meta = catalog.find((c) => c.key === i.itemKey && c.kind === i.itemKind);
            return `• **${meta?.name ?? i.itemKey}** (\`${i.itemKey}\` • ${i.itemKind})`;
          })
          .join('\n')
      : '*Empty — visit `/shop` to buy celebrations, avatars & banners!*';
    const celebsText = [
      econ.goalCelebUrl ? `⚽ Goal Celeb: [Configured](${econ.goalCelebUrl})` : null,
      econ.hattrickCelebUrl ? `🔥 Hattrick Celeb: [Configured](${econ.hattrickCelebUrl})` : null,
      econ.saveCelebUrl ? `🧤 Save Celeb: [Configured](${econ.saveCelebUrl})` : null,
    ].filter(Boolean).join('\n');

    await safeRespond(
      interaction,
      {
        embeds: [
          new EmbedBuilder()
            .setColor(0x00a8fc)
            .setTitle(`🎒 ${interaction.user.username}'s Inventory`)
            .setDescription([listText, celebsText ? `\n${celebsText}` : ''].join('\n'))
            .setFooter({ text: 'Use /profile equip to swap avatars & banners • /celebration for GIFs' }),
        ],
      },
      deferred,
    );
    return;
  }

  if (cmd === 'celebration') {
    const kind = interaction.options.getString('type', true) as 'goal' | 'hattrick' | 'save';
    const url = interaction.options.getAttachment('file')?.url ?? interaction.options.getString('url')?.trim() ?? '';
    if (!url || !isValidHttpUrl(url)) {
      await interaction.reply({ content: '❌ Provide a valid http/https GIF URL or upload.', flags: MessageFlags.Ephemeral });
      return;
    }
    const deferred = await safeDefer(interaction, true);
    const itemKey = kind === 'goal' ? 'goal_celeb' : kind === 'hattrick' ? 'hattrick_celeb' : 'save_celeb';
    const itemKind = kind === 'goal' ? 'celeb' : kind === 'hattrick' ? 'hattrick_celeb' : 'save_celeb';
    const owned = await store.economy.hasInventoryItem(guildId, userId, itemKind, itemKey);
    if (!owned) {
      await safeRespond(interaction, { content: `❌ Buy **${itemKey}** in \`/shop\` first (\`/buy item:${itemKey}\`).`, flags: MessageFlags.Ephemeral }, deferred);
      return;
    }
    const field = kind === 'goal' ? 'goal_celeb_url' : kind === 'hattrick' ? 'hattrick_celeb_url' : 'save_celeb_url';
    await store.economy.setCelebUrl(guildId, userId, field, url);
    await safeRespond(interaction, { embeds: [new EmbedBuilder().setColor(0x22c55e).setTitle(`✅ Saved ${kind} celebration GIF!`).setImage(url)], flags: MessageFlags.Ephemeral }, deferred);
    return;
  }

  // /buy
  const deferred = await safeDefer(interaction);
  const rawItem = interaction.options.getString('item', true).trim().toLowerCase();

  const catalog = [...SHOP_CATALOG, ...(await store.economy.listCustomShopItems(guildId))];
  const normKey = normalizeShopItemKey(rawItem);
  const item = catalog.find((i) => i.key === rawItem || i.key === normKey);
  if (!item) {
    await safeRespond(interaction, { content: `❌ Unknown shop item \`${rawItem}\`. See \`/shop\`.`, flags: MessageFlags.Ephemeral }, deferred);
    return;
  }

  const buyRes = await store.economy.purchaseShopItem(guildId, userId, item.kind, item.key, item.priceBsc);
  if (buyRes.alreadyOwned) {
    if (item.assetPath && (item.kind === 'avatar' || item.kind === 'banner')) {
      await store.setProfileField(guildId, userId, item.kind, item.assetPath);
      await safeRespond(interaction, `✅ You already own **${item.name}** — equipped it to your \`/profile\`!`, deferred);
      return;
    }
    await safeRespond(interaction, { content: `✅ You already own **${item.name}**!`, flags: MessageFlags.Ephemeral }, deferred);
    return;
  }
  if (!buyRes.ok) {
    await safeRespond(interaction, { content: `❌ Need **${item.priceBsc.toLocaleString()}** ${BSC_EMOJI} (you have ${(buyRes.cash ?? 0).toLocaleString()}).`, flags: MessageFlags.Ephemeral }, deferred);
    return;
  }
  if (item.assetPath && (item.kind === 'avatar' || item.kind === 'banner')) {
    await store.setProfileField(guildId, userId, item.kind, item.assetPath);
  }
  logCurrencyUpdate({ username: interaction.user.username, userId, action: 'Remove', amountText: `💵 ${item.priceBsc.toLocaleString()}`, reason: `Shop Purchase: ${item.name} (${item.key})` });
  await safeRespond(
    interaction,
    {
      embeds: [
        new EmbedBuilder()
          .setColor(0x22c55e)
          .setTitle('✅ Purchase Successful!')
          .setDescription(
            `Bought **${item.name}** for **${item.priceBsc.toLocaleString()}** ${BSC_EMOJI}!` +
              (item.kind.includes('celeb') ? `\nSet your GIF with \`/celebration\`.` : item.assetPath ? `\nAutomatically equipped to your \`/profile\`!` : ''),
          ),
      ],
    },
    deferred,
  );
}
