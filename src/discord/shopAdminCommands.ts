import {
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { BSC_EMOJI, normalizeShopItemKey } from '../engine/shopCatalog.js';
import type { IMatchStore } from '../storage/types.js';
import type { ShopCatalogItem } from '../types/economy.js';
import { logAuditEvent } from './botLogBus.js';
import { hasBotPermission } from './permissionHelper.js';
import { isValidHttpUrl } from './gifHelper.js';
import { probeRemoteImageDimensions } from './gifValidation.js';
import { getTemporaryMediaUrlReason } from './mediaHealth.js';

const RESERVED_SHOP_KEYS = new Set(['goal_celeb', 'hattrick_celeb', 'save_celeb']);

export const shopadminCommandBuilder = new SlashCommandBuilder()
  .setName('shopadmin')
  .setDescription('Add, remove, list, or clear custom shop avatars and banners (Owner / Shop Manager)')
  .addSubcommand((s) =>
    s
      .setName('add')
      .setDescription('Add or update a custom avatar or banner in the shop')
      .addStringOption((o) =>
        o
          .setName('type')
          .setDescription('Shop category')
          .setRequired(true)
          .addChoices({ name: 'Avatar', value: 'avatar' }, { name: 'Banner', value: 'banner' }),
      )
      .addStringOption((o) => o.setName('name').setDescription('Display name shown in /shop').setRequired(true).setMaxLength(50))
      .addIntegerOption((o) => o.setName('price').setDescription('Price in BFC (min 100)').setRequired(true).setMinValue(100).setMaxValue(10_000_000))
      .addStringOption((o) => o.setName('url').setDescription('Direct image URL (PNG/JPG/WebP/GIF)').setRequired(false))
      .addAttachmentOption((o) => o.setName('file').setDescription('Upload an image file').setRequired(false))
      .addStringOption((o) => o.setName('key').setDescription('Optional custom item key (defaults to slug of name)').setRequired(false).setMaxLength(40))
      .addStringOption((o) => o.setName('description').setDescription('Short description for /shop').setRequired(false).setMaxLength(120)),
  )
  .addSubcommand((s) =>
    s
      .setName('remove')
      .setDescription('Remove an item from the global shop')
      .addStringOption((o) => o.setName('key').setDescription('Shop item key').setRequired(true).setAutocomplete(true)),
  )
  .addSubcommand((s) =>
    s
      .setName('list')
      .setDescription('List all custom avatars and banners in the global shop')
      .addStringOption((o) =>
        o
          .setName('type')
          .setDescription('Optional filter')
          .setRequired(false)
          .addChoices({ name: 'Avatars Only', value: 'avatar' }, { name: 'Banners Only', value: 'banner' }),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('clear')
      .setDescription('Clear all custom avatars and/or banners from the global shop')
      .addStringOption((o) =>
        o
          .setName('type')
          .setDescription('What to clear (default: All)')
          .setRequired(false)
          .addChoices(
            { name: 'All Avatars & Banners', value: 'all' },
            { name: 'Avatars Only', value: 'avatar' },
            { name: 'Banners Only', value: 'banner' },
          ),
      ),
  );

/** Autocomplete custom shop item keys for `/shopadmin remove`. */
export async function handleShopAdminAutocomplete(
  interaction: AutocompleteInteraction,
  store: IMatchStore,
): Promise<void> {
  const guildId = interaction.guildId;
  if (!guildId) {
    await interaction.respond([]);
    return;
  }
  const q = interaction.options.getFocused(true).value.trim().toLowerCase();
  const items = await store.economy.listCustomShopItems(guildId);
  const matches = items
    .filter((i) => i.key.includes(q) || i.name.toLowerCase().includes(q))
    .slice(0, 25)
    .map((i) => ({ name: `${i.name} (${i.kind}) — ${i.priceBsc.toLocaleString()} BFC`.slice(0, 100), value: i.key }));
  await interaction.respond(matches);
}

/** Handle `/shopadmin` add, remove, list, and clear subcommands. */
export async function handleShopAdminCommand(
  interaction: ChatInputCommandInteraction,
  store: IMatchStore,
  ownerIds: Set<string>,
): Promise<void> {
  const guildId = interaction.guildId!;
  const sub = interaction.options.getSubcommand(true);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (sub === 'list') {
    await handleListShopItems(interaction, store, guildId);
    return;
  }

  if (!(await hasBotPermission(guildId, interaction.user.id, 'shop', store, ownerIds))) {
    await interaction.editReply('❌ Only the **Bot Owner** or **Shop Managers** can manage shop avatars & banners.');
    return;
  }

  if (sub === 'add') await handleAddShopItem(interaction, store, guildId);
  else if (sub === 'remove') await handleRemoveShopItem(interaction, store, guildId);
  else if (sub === 'clear') await handleClearShopItems(interaction, store, guildId);
}

async function handleAddShopItem(
  interaction: ChatInputCommandInteraction,
  store: IMatchStore,
  guildId: string,
): Promise<void> {
  const kind = interaction.options.getString('type', true) as 'avatar' | 'banner';
  const name = interaction.options.getString('name', true).trim();
  const priceBsc = interaction.options.getInteger('price', true);
  const rawKey = interaction.options.getString('key')?.trim() || name;
  const key = normalizeShopItemKey(rawKey);
  const desc = interaction.options.getString('description')?.trim() || `Custom profile ${kind}.`;
  const urlOpt = interaction.options.getString('url')?.trim();
  const fileOpt = interaction.options.getAttachment('file');
  const rawInput = (fileOpt?.url ?? urlOpt ?? '').trim();

  if (key.length < 2) {
    await interaction.editReply('❌ Invalid key/name. Use at least 2 letters or numbers.');
    return;
  }
  if (RESERVED_SHOP_KEYS.has(key)) {
    await interaction.editReply(`❌ \`${key}\` is a reserved built-in shop key. Choose another key.`);
    return;
  }
  if (!rawInput || !isValidHttpUrl(rawInput)) {
    await interaction.editReply('❌ Provide a valid image `url` (http/https) or upload an image `file`.');
    return;
  }
  const tempErr = getTemporaryMediaUrlReason(rawInput);
  if (tempErr) {
    await interaction.editReply(tempErr);
    return;
  }

  const dims = await probeRemoteImageDimensions(rawInput, fetch, { width: fileOpt?.width, height: fileOpt?.height });
  if (dims && (dims.width < 128 || dims.height < 64)) {
    await interaction.editReply(`❌ **Rejected (${dims.width}×${dims.height}):** Image is too small (minimum 128×64).`);
    return;
  }

  const item: ShopCatalogItem = { kind, key, name, priceBsc, description: desc, assetPath: rawInput };
  await store.economy.upsertCustomShopItem(guildId, item, interaction.user.id);
  logAuditEvent('config-logs', '🏪 Shop Item Added/Updated', 0x22c55e, [`**Staff:** <@${interaction.user.id}> (\`${interaction.user.id}\`)`, `**Item:** ${name} (\`${key}\` • ${kind})`, `**Price:** ${priceBsc.toLocaleString()} BFC`]);

  const warning =
    kind === 'banner' && dims && dims.width < dims.height
      ? `⚠️ **Saved (${dims.width}×${dims.height}):** Landscape banners (width > height) look best on \`/profile\`.`
      : undefined;

  const embed = new EmbedBuilder()
    .setColor(warning ? 0xf59e0b : 0x22c55e)
    .setTitle(`🛒 Shop ${kind === 'avatar' ? 'Avatar' : 'Banner'} Saved!`)
    .setDescription(
      `**${name}** (\`${key}\`)\nPrice: **${priceBsc.toLocaleString()}** ${BSC_EMOJI}\nBuy with: \`/buy item:${key}\``,
    );
  if (kind === 'avatar') embed.setThumbnail(rawInput);
  else embed.setImage(rawInput);
  if (dims) embed.setFooter({ text: `${dims.width}×${dims.height}` });

  await interaction.editReply({ content: warning ?? '', embeds: [embed] });
}

async function handleRemoveShopItem(
  interaction: ChatInputCommandInteraction,
  store: IMatchStore,
  guildId: string,
): Promise<void> {
  const key = normalizeShopItemKey(interaction.options.getString('key', true));
  const removed = await store.economy.deleteCustomShopItem(guildId, key);
  if (removed) logAuditEvent('config-logs', '🗑️ Shop Item Removed', 0xf59e0b, [`**Staff:** <@${interaction.user.id}> (\`${interaction.user.id}\`)`, `**Key:** \`${key}\``]);
  await interaction.editReply(
    removed
      ? `🗑️ Removed \`${key}\` from the global shop.`
      : `❌ No custom shop item found with key \`${key}\`.`,
  );
}

async function handleClearShopItems(
  interaction: ChatInputCommandInteraction,
  store: IMatchStore,
  guildId: string,
): Promise<void> {
  const scope = (interaction.options.getString('type') as 'avatar' | 'banner' | 'all' | null) ?? 'all';
  const count = await store.economy.clearCustomShopItems(guildId, scope);
  if (count > 0) logAuditEvent('config-logs', '🧹 Shop Items Cleared', 0xef4444, [`**Staff:** <@${interaction.user.id}> (\`${interaction.user.id}\`)`, `**Scope:** \`${scope}\` (${count} item(s))`]);
  const label = scope === 'all' ? 'avatar/banner' : scope;
  await interaction.editReply(`🧹 Cleared **${count}** custom ${label} item(s) from the global shop.`);
}

async function handleListShopItems(
  interaction: ChatInputCommandInteraction,
  store: IMatchStore,
  guildId: string,
): Promise<void> {
  const filter = interaction.options.getString('type') as 'avatar' | 'banner' | null;
  const items = (await store.economy.listCustomShopItems(guildId)).filter((i) => !filter || i.kind === filter);
  const formatLine = (i: ShopCatalogItem) =>
    `• **${i.name}** (\`${i.key}\`) — ${i.priceBsc.toLocaleString()} ${BSC_EMOJI}${i.assetPath ? ` ([Image](${i.assetPath}))` : ''}`;
  const avatars = items.filter((i) => i.kind === 'avatar').map(formatLine).join('\n') || '*None added yet*';
  const banners = items.filter((i) => i.kind === 'banner').map(formatLine).join('\n') || '*None added yet*';

  const embed = new EmbedBuilder()
    .setColor(0x0ea5e9)
    .setTitle(`🛒 Global Custom Shop (${items.length} items)`)
    .setFooter({ text: 'Use /shopadmin add, /shopadmin remove, or /shopadmin clear' });
  if (!filter || filter === 'avatar') embed.addFields({ name: '🖼️ Avatars', value: avatars.slice(0, 1024), inline: false });
  if (!filter || filter === 'banner') embed.addFields({ name: '🏞️ Banners', value: banners.slice(0, 1024), inline: false });
  await interaction.editReply({ embeds: [embed] });
}
