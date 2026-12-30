import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import {
  getIstDateKey,
  getIstWeekKey,
  getNextIstDailyResetUnix,
  getNextIstWeeklyResetUnix,
} from '../engine/matchRewards.js';
import { BSC_EMOJI } from '../engine/shopCatalog.js';
import { UI_THEME } from '../renderers/broadcastTheme.js';
import type { IMatchStore } from '../storage/types.js';
import type { DailyQuestDef, QuestStatType, UserQuestView } from '../types/economy.js';
import { safeDefer, safeRespond } from './interactionReply.js';
import { hasBotPermission } from './permissionHelper.js';

const QUEST_SLOT_CHOICES = [1, 2, 3, 4, 5].map((n) => ({ name: `Slot ${n}`, value: n }));
const QUEST_PERIOD_CHOICES = [
  { name: 'Daily (00:00 AM IST Reset)', value: 'daily' },
  { name: 'Weekly (Sun 00:00 AM – Sat 23:59 PM IST)', value: 'weekly' },
];
const QUEST_STAT_CHOICES = [
  { name: 'Goals', value: 'goals' },
  { name: 'Assists', value: 'assists' },
  { name: 'Saves', value: 'saves' },
  { name: 'Dribbles', value: 'dribbles' },
  { name: 'Passes', value: 'passes' },
  { name: 'Shots', value: 'shots' },
  { name: 'Possession Won', value: 'possession_won' },
  { name: 'Matches Played', value: 'matches' },
  { name: 'Wins', value: 'wins' },
  { name: 'Clean Sheets', value: 'clean_sheets' },
];

export const questsCommandBuilder = new SlashCommandBuilder()
  .setName('quests')
  .setDescription('View your 5 Daily & 5 Weekly Quests (IST resets)')
  .addStringOption((o) =>
    o
      .setName('type')
      .setDescription('Starting tab (defaults to Daily)')
      .setRequired(false)
      .addChoices(
        { name: 'Daily Quests (Default)', value: 'daily' },
        { name: 'Weekly Quests', value: 'weekly' },
      ),
  );

export const questadminCommandBuilder = new SlashCommandBuilder()
  .setName('questadmin')
  .setDescription('Customize or clear a Daily/Weekly Quest slot (Owner / Community Admin)')
  .addSubcommand((s) =>
    s
      .setName('set')
      .setDescription('Override a quest slot globally for this day/week')
      .addStringOption((o) => o.setName('period').setDescription('Daily or Weekly').setRequired(true).addChoices(...QUEST_PERIOD_CHOICES))
      .addIntegerOption((o) => o.setName('slot').setDescription('Quest slot 1-5').setRequired(true).addChoices(...QUEST_SLOT_CHOICES))
      .addStringOption((o) => o.setName('title').setDescription('Quest title').setRequired(true))
      .addStringOption((o) => o.setName('description').setDescription('Task description').setRequired(true))
      .addStringOption((o) => o.setName('stat').setDescription('Tracked stat').setRequired(true).addChoices(...QUEST_STAT_CHOICES))
      .addIntegerOption((o) => o.setName('target').setDescription('Numerical target').setRequired(true).setMinValue(1))
      .addIntegerOption((o) => o.setName('reward').setDescription('BFC reward (default 6000 daily / 20000 weekly)').setRequired(false).setMinValue(500)),
  )
  .addSubcommand((s) =>
    s
      .setName('clear')
      .setDescription('Clear custom overrides to restore per-player random quests')
      .addStringOption((o) => o.setName('period').setDescription('Daily or Weekly').setRequired(true).addChoices(...QUEST_PERIOD_CHOICES))
      .addIntegerOption((o) => o.setName('slot').setDescription('Specific slot 1-5 (omit to clear all slots)').setRequired(false).addChoices(...QUEST_SLOT_CHOICES)),
  );

function formatQuestLines(quests: readonly UserQuestView[]): string {
  return quests
    .map((q, idx) => {
      const pct = Math.min(100, Math.round((q.progress / Math.max(1, q.targetValue)) * 100));
      const status = q.claimed ? '✅ Done' : `\`${q.progress}/${q.targetValue}\` (${pct}%)`;
      return `**${idx + 1}. ${q.title}** · **+${q.rewardBsc.toLocaleString()}** ${BSC_EMOJI}\n${q.description} · ${status}`;
    })
    .join('\n\n');
}

export async function buildQuestsTabPayload(
  store: IMatchStore,
  guildId: string,
  userId: string,
  tab: 'daily' | 'weekly',
  now = Date.now(),
) {
  const isWeekly = tab === 'weekly';
  const periodKey = isWeekly ? getIstWeekKey(now) : getIstDateKey(now);
  const quests = await store.economy.getUserQuests(guildId, userId, periodKey);
  const embed = isWeekly
    ? new EmbedBuilder()
        .setColor(UI_THEME.embedBrand)
        .setTitle(`🗓️ Weekly Quests (${periodKey.slice(2)} • IST)`)
        .setDescription(
          `Resets <t:${getNextIstWeeklyResetUnix(now)}:R> (Sun–Sat IST)\n\n${formatQuestLines(quests)}`,
        )
    : new EmbedBuilder()
        .setColor(UI_THEME.embedNeutral)
        .setTitle(`☀️ Daily Quests (${periodKey.slice(2)} • IST)`)
        .setDescription(`Resets daily at 00:00 IST (<t:${getNextIstDailyResetUnix(now)}:R>)\n\n${formatQuestLines(quests)}`);

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`blitz_quest:${userId}:daily`)
      .setLabel('☀️ Daily Quests')
      .setStyle(isWeekly ? ButtonStyle.Secondary : ButtonStyle.Primary)
      .setDisabled(!isWeekly),
    new ButtonBuilder()
      .setCustomId(`blitz_quest:${userId}:weekly`)
      .setLabel('🗓️ Weekly Quests')
      .setStyle(isWeekly ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(isWeekly),
  );
  return { embeds: [embed], components: [row] };
}

/** Handle Daily <-> Weekly swap buttons attached to `/quests`. */
export async function handleQuestTabButton(interaction: ButtonInteraction, store: IMatchStore): Promise<void> {
  const parts = interaction.customId.split(':');
  if (parts[0] !== 'blitz_quest' || parts.length < 3) return;
  const ownerUserId = parts[1]!;
  const tab = parts[2] === 'weekly' ? 'weekly' : 'daily';
  if (interaction.user.id !== ownerUserId) {
    await interaction.reply({ content: 'Run `/quests` to view and switch between your own Daily & Weekly quests!', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferUpdate();
  const payload = await buildQuestsTabPayload(store, interaction.guildId!, ownerUserId, tab);
  await interaction.editReply(payload).catch(() => {});
}

/** Handle `/quests` (5 Daily default + Weekly swap button) and `/questadmin`. */
export async function handleQuestsCommand(
  interaction: ChatInputCommandInteraction,
  store: IMatchStore,
  ownerIds: Set<string>,
): Promise<void> {
  const guildId = interaction.guildId!;
  const now = Date.now();
  const dailyKey = getIstDateKey(now);
  const weeklyKey = getIstWeekKey(now);

  if (interaction.commandName === 'quests') {
    const deferred = await safeDefer(interaction);
    const viewType = interaction.options.getString('type') === 'weekly' ? 'weekly' : 'daily';
    const payload = await buildQuestsTabPayload(store, guildId, interaction.user.id, viewType, now);
    await safeRespond(interaction, payload, deferred);
    return;
  }

  // /questadmin
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (!(await hasBotPermission(guildId, interaction.user.id, 'community', store, ownerIds))) {
    await interaction.editReply('❌ Only the **Bot Owner** or **Community Admins** can edit Daily or Weekly Quests.');
    return;
  }

  const sub = interaction.options.getSubcommand(false) ?? 'set';
  const period = interaction.options.getString('period') ?? 'daily';
  const periodKey = period === 'weekly' ? weeklyKey : dailyKey;
  const periodLabel = period === 'weekly' ? 'Weekly' : 'Daily';

  if (sub === 'clear') {
    const slot = interaction.options.getInteger('slot') ?? undefined;
    await store.economy.clearDailyQuestOverrides(guildId, periodKey, slot);
    await interaction.editReply(
      slot
        ? `🧹 Cleared custom **${periodLabel}** Quest override on **Slot #${slot}** (restored per-player random quest).`
        : `🧹 Cleared all custom **${periodLabel}** Quest overrides (restored per-player random quests).`,
    );
    return;
  }

  const slotIndex = interaction.options.getInteger('slot', true) as DailyQuestDef['slotIndex'];
  const title = interaction.options.getString('title', true);
  const description = interaction.options.getString('description', true);
  const statType = interaction.options.getString('stat', true) as QuestStatType;
  const targetValue = interaction.options.getInteger('target', true);
  const rewardBsc = interaction.options.getInteger('reward') ?? (period === 'weekly' ? 20000 : 6000);

  await store.economy.setDailyQuests([
    { guildId, questDate: periodKey, slotIndex, title, description, statType, targetValue, rewardBsc },
  ]);
  await interaction.editReply(
    `✅ Set **${periodLabel}** Quest **Slot #${slotIndex}**: **${title}** (${statType} >= ${targetValue} → **${rewardBsc.toLocaleString()} BFC**).`,
  );
}
