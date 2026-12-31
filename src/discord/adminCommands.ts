import {
  ActionRowBuilder,
  EmbedBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { GIF_EVENT_CHOICES, GIF_EVENT_GROUPS } from '../engine/constants.js';
import { upgradeStockTenorGifs } from '../engine/defaultGifs.js';
import type { IMatchStore } from '../storage/types.js';
import type { GifEventKey } from '../types/match.js';
import { buildGifListMessageBatches } from './gifListHelper.js';
import {
  GLOBAL_ASSET_GUILD_ID,
  isValidHttpUrl,
  listGlobalGifs,
  removeGlobalGif,
  resolveDirectGifUrl,
  saveGlobalGif,
} from './gifHelper.js';
import { validateHorizontalGifUrl } from './gifValidation.js';
import { getTemporaryMediaUrlReason, isDiscordEphemeralAttachmentUrl } from './mediaHealth.js';
import { hasBotPermission } from './permissionHelper.js';

const GIF_ALIASES: Record<string, GifEventKey> = {
  shot: 'kicking',
  shot_taken: 'kicking',
  corner_cross: 'corner_crossed',
  corner_goal: 'corner_header',
  dribble_shot_save: 'save',
  dribble_goal: 'goal',
  dribble_goal_scored: 'goal',
};

export function resolveGifEventChoice(rawInput: string) {
  const norm = rawInput.trim().toLowerCase().replace(/[`*]/g, '');
  if (!norm) return undefined;
  const parenKey = norm.match(/\(([a-z0-9_]+)\)\s*$/)?.[1];
  const resolvedParen = parenKey ? (GIF_ALIASES[parenKey] ?? parenKey) : undefined;
  if (resolvedParen) {
    const byParen = GIF_EVENT_CHOICES.find((c) => c.value === resolvedParen);
    if (byParen) return byParen;
  }
  const snake = norm.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const mapped = GIF_ALIASES[snake] ?? snake;
  return GIF_EVENT_CHOICES.find(
    (c) =>
      c.value === norm ||
      c.value === mapped ||
      c.name.toLowerCase() === norm ||
      `${c.name.toLowerCase()} (${c.value})` === norm,
  );
}

export async function handleGifAutocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const focused = interaction.options.getFocused(true);
  if (focused.name !== 'event') {
    await interaction.respond([]);
    return;
  }
  const catId = interaction.options.getString('category');
  const groupKeys = catId ? new Set(GIF_EVENT_GROUPS.find((g) => g.id === catId)?.keys ?? []) : null;
  const pool = groupKeys ? GIF_EVENT_CHOICES.filter((c) => groupKeys.has(c.value)) : GIF_EVENT_CHOICES;
  const tokens = focused.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = pool
    .filter((c) => {
      const hay = `${c.name} ${c.value}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    })
    .slice(0, 25)
    .map((c) => ({ name: `${c.name} (${c.value})`.slice(0, 100), value: c.value }));
  await interaction.respond(matches);
}

function buildCategoryPickerRow(mode: 'set' | 'remove') {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`blitz_gif:cat:${mode}`)
      .setPlaceholder('Choose a GIF category to view all slots...')
      .addOptions(GIF_EVENT_GROUPS.map((g) => ({ label: `${g.label} (${g.keys.length})`.slice(0, 100), value: g.id }))),
  );
}

function buildEventPickerRow(groupId: string, mode: 'set' | 'remove', gifs: Record<string, string>) {
  const group = GIF_EVENT_GROUPS.find((g) => g.id === groupId) ?? GIF_EVENT_GROUPS[0]!;
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`blitz_gif:evt:${mode}`)
      .setPlaceholder(`Pick event in ${group.label}`.slice(0, 150))
      .addOptions(
        group.keys.map((key) => {
          const choice = GIF_EVENT_CHOICES.find((c) => c.value === key);
          return {
            label: `${choice?.name ?? key} (${key})`.slice(0, 100),
            description: gifs[key] ? 'Saved (click to overwrite/remove)' : 'Not set yet',
            value: key,
          };
        }),
      ),
  );
}

export async function handleGifCommand(
  interaction: ChatInputCommandInteraction,
  store: IMatchStore,
  ownerIds: Set<string>,
): Promise<void> {
  const guildId = interaction.guildId!;
  const sub = interaction.options.getSubcommand(true);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (sub === 'list') {
    const gifs = await listGlobalGifs(store, guildId);
    const batches = buildGifListMessageBatches(gifs);
    await interaction.editReply({ embeds: batches[0] ?? [] });
    for (let i = 1; i < batches.length; i += 1) {
      await interaction.followUp({ embeds: batches[i] });
    }
    return;
  }

  const allowed = await hasBotPermission(guildId, interaction.user.id, 'gifs', store, ownerIds);
  if (!allowed) {
    await interaction.editReply('❌ Only the **Bot Owner** or **GIF Managers** can manage match GIFs.');
    return;
  }

  if (sub === 'defaults') {
    const added = await upgradeStockTenorGifs(store, GLOBAL_ASSET_GUILD_ID, interaction.user.id);
    const total = Object.keys(await listGlobalGifs(store, guildId)).length;
    await interaction.editReply(`🎞️ Populated/upgraded **${added}** GIF slot(s) to Spectra ImgChest defaults. Active library: **${total}/${GIF_EVENT_CHOICES.length}** configured.`);
    return;
  }

  const rawCategory = interaction.options.getString('category');
  const rawEvent = interaction.options.getString('event');

  if (sub === 'remove' && !rawEvent) {
    const gifs = await listGlobalGifs(store, guildId);
    const row = rawCategory ? buildEventPickerRow(rawCategory, 'remove', gifs) : buildCategoryPickerRow('remove');
    await interaction.editReply({ content: rawCategory ? '🗑️ Pick the event GIF to remove:' : '🗑️ Choose a category first to remove any GIF slot:', components: [row] });
    return;
  }

  if (sub === 'set') {
    const urlOpt = interaction.options.getString('url')?.trim();
    const fileOpt = interaction.options.getAttachment('file');
    const rawInput = (fileOpt?.url ?? urlOpt ?? '').trim();
    if (!rawInput || !isValidHttpUrl(rawInput)) {
      await interaction.editReply('❌ Provide a valid `url` (http/https) or attach a GIF `file`.');
      return;
    }
    const finalUrl = await resolveDirectGifUrl(rawInput);
    const tempErr = getTemporaryMediaUrlReason(finalUrl);
    if (tempErr) {
      await interaction.editReply(tempErr);
      return;
    }
    const dimCheck = await validateHorizontalGifUrl(finalUrl, fetch, { width: fileOpt?.width, height: fileOpt?.height });
    if (!dimCheck.ok) {
      await interaction.editReply(dimCheck.reason ?? '❌ GIF must be horizontal (landscape, min 320px wide).');
      return;
    }
    const ephNote = isDiscordEphemeralAttachmentUrl(finalUrl)
      ? '⚠️ Uploaded via slash `file:` (Discord `ephemeral-attachments` expire in ~24h). For permanent GIFs, post it in a channel first and paste the link.'
      : undefined;
    const combinedWarning = [dimCheck.warning, ephNote].filter(Boolean).join('\n') || undefined;
    const sizeNote = dimCheck.dims ? `${dimCheck.dims.width}×${dimCheck.dims.height} • Landscape` : undefined;

    if (!rawEvent) {
      const gifs = await listGlobalGifs(store, guildId);
      const embed = new EmbedBuilder().setColor(combinedWarning ? 0xf59e0b : 0x0ea5e9).setTitle('🎞️ Pick GIF Event Slot').setDescription(finalUrl).setImage(finalUrl);
      if (sizeNote) embed.setFooter({ text: sizeNote });
      const row = rawCategory ? buildEventPickerRow(rawCategory, 'set', gifs) : buildCategoryPickerRow('set');
      const promptLine = rawCategory ? 'Pick the exact event slot below:' : 'Choose a category to see all GIF slots:';
      await interaction.editReply({ content: combinedWarning ? `${combinedWarning}\n${promptLine}` : promptLine, embeds: [embed], components: [row] });
      return;
    }

    const matchedChoice = resolveGifEventChoice(rawEvent);
    if (!matchedChoice) {
      await interaction.editReply(`❌ Unknown event \`${rawEvent}\`. Pick from \`category\` or autocomplete.`);
      return;
    }
    await saveGlobalGif(store, guildId, matchedChoice.value, finalUrl, interaction.user.id);
    const embed = new EmbedBuilder().setColor(combinedWarning ? 0xf59e0b : 0x22c55e).setTitle(`✅ Saved GIF for ${matchedChoice.name} (\`${matchedChoice.value}\`)`).setDescription(finalUrl).setImage(finalUrl);
    if (sizeNote) embed.setFooter({ text: sizeNote });
    await interaction.editReply({ content: combinedWarning ?? '', embeds: [embed] });
    return;
  }

  const matchedChoice = resolveGifEventChoice(rawEvent ?? '');
  if (!matchedChoice) {
    await interaction.editReply(`❌ Unknown event \`${rawEvent}\`. Pick from \`category\` or autocomplete.`);
    return;
  }
  const removed = await removeGlobalGif(store, guildId, matchedChoice.value);
  await interaction.editReply(removed ? `🗑️ Removed GIF for \`${matchedChoice.value}\`.` : `No GIF was set for \`${matchedChoice.value}\`.`);
}

export async function handleGifPickerSelect(
  interaction: StringSelectMenuInteraction,
  store: IMatchStore,
  ownerIds: Set<string>,
): Promise<void> {
  const [, kind, mode] = interaction.customId.split(':');
  const val = interaction.values[0];
  if (!interaction.guildId || !val) return;
  await interaction.deferUpdate().catch(() => {});
  if (!(await hasBotPermission(interaction.guildId, interaction.user.id, 'gifs', store, ownerIds))) {
    await interaction.followUp({ content: '❌ Only the **Bot Owner** or **GIF Managers** can edit GIFs.', flags: MessageFlags.Ephemeral });
    return;
  }
  const pendingUrl = interaction.message.embeds[0]?.description?.trim();
  if (kind === 'cat') {
    const gifs = await listGlobalGifs(store, interaction.guildId);
    const row = buildEventPickerRow(val, mode === 'remove' ? 'remove' : 'set', gifs);
    await interaction.editReply({ content: 'Now pick the event slot:', components: [row] }).catch(() => {});
    return;
  }
  const matched = resolveGifEventChoice(val);
  if (!matched) return;
  if (mode === 'remove') {
    const removed = await removeGlobalGif(store, interaction.guildId, matched.value);
    await interaction.editReply({ content: removed ? `🗑️ Removed GIF for \`${matched.value}\`.` : `No GIF set for \`${matched.value}\`.`, embeds: [], components: [] }).catch(() => {});
    return;
  }
  if (!pendingUrl || !isValidHttpUrl(pendingUrl)) {
    await interaction.followUp({ content: '❌ Could not find pending URL — run `/gif set` again.', flags: MessageFlags.Ephemeral });
    return;
  }
  await saveGlobalGif(store, interaction.guildId, matched.value, pendingUrl, interaction.user.id);
  const embed = new EmbedBuilder().setColor(0x22c55e).setTitle(`✅ Saved GIF for ${matched.name} (\`${matched.value}\`)`).setDescription(pendingUrl).setImage(pendingUrl);
  await interaction.editReply({ content: '', embeds: [embed], components: [] }).catch(() => {});
}
