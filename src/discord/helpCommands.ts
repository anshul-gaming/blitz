import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import type { AppConfig } from '../config.js';
import { UI_THEME } from '../renderers/broadcastTheme.js';
import { buildHelpEmbed, SUPPORT_SERVER_URL } from './lobbyEmbeds.js';

export function buildHelpComponents() {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId('blitz_help:privacy').setLabel('📜 Privacy Policy').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('blitz_help:terms').setLabel('📋 Terms of Service').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setLabel('Support Server').setStyle(ButtonStyle.Link).setURL(SUPPORT_SERVER_URL),
    ),
  ];
}

export async function handleHelpCommand(
  interaction: ChatInputCommandInteraction,
  config: Pick<AppConfig, 'PRIVACY_POLICY_URL' | 'TERMS_OF_SERVICE_URL'>,
): Promise<void> {
  const embed = buildHelpEmbed({
    privacyUrl: config.PRIVACY_POLICY_URL,
    termsUrl: config.TERMS_OF_SERVICE_URL,
  });
  await interaction.reply({
    embeds: [embed],
    components: buildHelpComponents(),
    flags: MessageFlags.Ephemeral,
  });
}

export async function handleHelpButton(
  interaction: ButtonInteraction,
  config: Pick<AppConfig, 'PRIVACY_POLICY_URL' | 'TERMS_OF_SERVICE_URL'>,
): Promise<void> {
  const kind = interaction.customId.split(':')[1];
  if (kind === 'privacy') {
    const ext = config.PRIVACY_POLICY_URL?.trim();
    const embed = new EmbedBuilder()
      .setColor(UI_THEME.embedBrand)
      .setTitle('📜 Privacy Policy — Blitz Football')
      .setDescription(
        [
          '**1. Data Stored:** Discord User ID, username/display name, match stats, career rank/badges, virtual currency (`BFC`/Tokens), shop items, quests, and server/match telemetry.',
          '**2. Message Content:** Blitz Football does **not** use Discord\'s `MessageContent`, `GuildMembers`, or `Presence` intents and never tracks or stores chat messages.',
          '**3. AI & Sharing:** User data is **never** sold or used to train ML/AI models.',
          '**4. Data Deletion:** Request full stat/profile removal anytime in the [Support Server](' + SUPPORT_SERVER_URL + ').',
          ext ? `\n🌐 **Web Copy:** ${ext}` : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
      );
    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    return;
  }

  const ext = config.TERMS_OF_SERVICE_URL?.trim();
  const embed = new EmbedBuilder()
    .setColor(UI_THEME.embedBrand)
    .setTitle('📋 Terms of Service — Blitz Football')
    .setDescription(
      [
        '**1. Virtual Economy:** All `BFC`, tokens, cosmetics, and ranks have zero real-world monetary value.',
        '**2. Fair Play:** No command spam, macros, self-bots, match-fixing, alt farming, or NSFW asset uploads. Abuse triggers automatic spam blacklisting.',
        '**3. Availability & Support:** Provided as-is. Reach staff or appeal restrictions in the [Support Server](' + SUPPORT_SERVER_URL + ').',
        ext ? `\n🌐 **Web Copy:** ${ext}` : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
    );
  await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}
