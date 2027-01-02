import crypto from 'node:crypto';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, SlashCommandBuilder,
  type ButtonInteraction, type ChatInputCommandInteraction, type TextBasedChannel,
} from 'discord.js';
import { MAX_MINIGAME_BET_BFC, MIN_MINIGAME_BET_BFC } from '../engine/constants.js';
import { computeMinigameWagerSettlement } from '../engine/minigameWager.js';
import { createSolo1v1Match, type UserIdentity } from '../engine/stateMachine.js';
import type { IMatchStore } from '../storage/types.js';
import type { GameMode, MatchState } from '../types/match.js';
import { getCrestOverrideUrls, getOptionalImage, resolveLobbyImageKey } from './imageHelper.js';
import { checkLockAccess } from './lockCommands.js';
import { toUserIdentity } from './matchCommands.js';
import { hasMatchAdminPower } from './matchPostEffects.js';
import { buildMatchCreatedPayloadAsync } from './matchPreGameEmbeds.js';
import { checkMinigameChallengePreconditions } from './minigameWagerHelper.js';
import type { PenaltyDuelController } from './penaltyDuelController.js';
import type { ArcadeDuelController } from './arcadeDuelController.js';

export const minigameCommandBuilder = new SlashCommandBuilder()
  .setName('minigame')
  .setDescription('Play 1v1 minigames (Penalty Shootout, Arcade Street, or 1v1 Full Match)')
  .addSubcommand((s) =>
    s
      .setName('penalty')
      .setDescription('Challenge a player to a 1v1 Penalty Shootout')
      .addUserOption((o) => o.setName('opponent').setDescription('Player to challenge').setRequired(true))
      .addIntegerOption((o) =>
        o.setName('bet').setDescription('Optional BFC wager (10,000 - 50,000; omit for free)').setRequired(false).setMinValue(MIN_MINIGAME_BET_BFC).setMaxValue(MAX_MINIGAME_BET_BFC),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('arcade')
      .setDescription('Challenge a player to Arcade 1v1 (Box Duel + 2-try GK Saves, 20s turns)')
      .addUserOption((o) => o.setName('opponent').setDescription('Player to challenge').setRequired(true))
      .addIntegerOption((o) =>
        o.setName('bet').setDescription('Optional BFC wager (10,000 - 50,000; omit for free)').setRequired(false).setMinValue(MIN_MINIGAME_BET_BFC).setMaxValue(MAX_MINIGAME_BET_BFC),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('full1v1')
      .setDescription('Play a full 3v3-rules match where each player controls ATK, MID & DEF')
      .addUserOption((o) => o.setName('opponent').setDescription('Player to challenge').setRequired(true))
      .addStringOption((o) =>
        o.setName('mode').setDescription('Match format (default Classic)').setRequired(false)
          .addChoices({ name: 'Classic (90m)', value: 'Classic' }, { name: 'Knockout (ET + Pens)', value: 'Knockout' }),
      )
      .addIntegerOption((o) =>
        o.setName('bet').setDescription('Optional BFC wager (10,000 - 50,000; omit for free)').setRequired(false).setMinValue(MIN_MINIGAME_BET_BFC).setMaxValue(MAX_MINIGAME_BET_BFC),
      ),
  );

interface PendingFull1v1 {
  id: string;
  guildId: string;
  channelId: string;
  channelName?: string;
  challenger: UserIdentity;
  opponent: UserIdentity;
  mode: GameMode;
  betPerPlayer: number;
  expiresAt: number;
  messageId?: string;
}

export interface MinigameHost {
  matches: Map<string, MatchState>;
  store: IMatchStore;
  ownerIds: Set<string>;
  penaltyDuels: PenaltyDuelController;
  arcadeDuels: ArcadeDuelController;
  enqueue(channelId: string, work: () => Promise<void>): Promise<void>;
  scheduleTimersForMatch(match: MatchState): void;
  getSendableChannel(channelId: string): Promise<(TextBasedChannel & { send: Function }) | null>;
  getBotAvatarUrl?: () => string | undefined;
}

export class MinigameCoordinator {
  private readonly pendingFull1v1 = new Map<string, PendingFull1v1>();
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(private readonly host: MinigameHost) {}

  hasPendingChallenge(channelId: string): boolean {
    return this.pendingFull1v1.has(channelId);
  }

  clearAllTimers(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  private clearPending(channelId: string): void {
    this.pendingFull1v1.delete(channelId);
    const t = this.timers.get(channelId);
    if (t) { clearTimeout(t); this.timers.delete(channelId); }
  }

  async handleSlashCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    const guildId = interaction.guildId!;
    const channelId = interaction.channelId;
    const sub = interaction.options.getSubcommand(true) as 'penalty' | 'arcade' | 'full1v1';
    const opponent = interaction.options.getUser('opponent', true);
    const modeKey = sub === 'penalty' ? 'pen' : sub === 'arcade' ? 'arcade' : '1v1';
    const check = await checkMinigameChallengePreconditions({
      store: this.host.store, ownerIds: this.host.ownerIds, guildId,
      challengerId: interaction.user.id, opponent, rawBet: interaction.options.getInteger?.('bet') ?? null, modeKey,
    });
    if (!check.ok) return void interaction.reply({ content: check.error, flags: MessageFlags.Ephemeral });

    await this.host.enqueue(channelId, async () => {
      const busy =
        this.host.matches.has(channelId) ||
        this.host.penaltyDuels.activeDuels.has(channelId) ||
        this.host.arcadeDuels.activeDuels.has(channelId) ||
        this.pendingFull1v1.has(channelId);
      if (busy) {
        return void interaction.reply({ content: '❌ Another match or minigame is already active in this channel.', flags: MessageFlags.Ephemeral });
      }
      if (sub === 'penalty') return this.host.penaltyDuels.startChallenge(interaction, opponent, check.bet);
      if (sub === 'arcade') return this.host.arcadeDuels.startChallenge(interaction, opponent, check.bet);

      const mode: GameMode = interaction.options.getString('mode') === 'Knockout' ? 'Knockout' : 'Classic';
      const channelName = interaction.channel && 'name' in interaction.channel && typeof interaction.channel.name === 'string' ? interaction.channel.name : undefined;
      const pending: PendingFull1v1 = {
        id: crypto.randomUUID().slice(0, 8),
        guildId, channelId, channelName,
        challenger: toUserIdentity(interaction.user),
        opponent: toUserIdentity(opponent),
        mode, betPerPlayer: check.bet, expiresAt: Date.now() + 60_000,
      };
      this.pendingFull1v1.set(channelId, pending);

      const betLine = check.bet > 0
        ? `\n💰 Bet: **${check.bet.toLocaleString()}** BFC each (Win **${computeMinigameWagerSettlement(check.bet, 'p1', '1', '2').payouts[0]!.amount.toLocaleString()}** · Draw **${Math.floor(check.bet * 0.8).toLocaleString()}** each)`
        : '\nCasual • **No Wager**';
      const embed = new EmbedBuilder()
        .setColor(0x38bdf8)
        .setTitle('⚔️ 1v1 Full Match Challenge!')
        .setDescription(
          `<@${pending.challenger.id}> challenges <@${pending.opponent.id}> to a **${mode} 1v1 Full Match**!\n*Each player controls ATK, MID & DEF (30s turns · Ranked RP unaffected).*${betLine}\n\n⏳ Expires <t:${Math.floor(pending.expiresAt / 1000)}:R>`,
        );
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`mini1v1:${pending.id}:accept`).setLabel('✅ Accept').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`mini1v1:${pending.id}:reject`).setLabel('❌ Reject').setStyle(ButtonStyle.Danger),
      );
      await interaction.reply({ content: `<@${pending.opponent.id}>`, embeds: [embed], components: [row] });
      const msg = await interaction.fetchReply().catch(() => null);
      if (msg?.id) pending.messageId = msg.id;

      const pid = pending.id;
      this.timers.set(channelId, setTimeout(() => {
        void this.host.enqueue(channelId, async () => {
          const cur = this.pendingFull1v1.get(channelId);
          if (!cur || cur.id !== pid) return;
          this.clearPending(channelId);
          const ch = await this.host.getSendableChannel(channelId);
          if (ch && cur.messageId && 'messages' in ch) {
            const old = await (ch as unknown as { messages: { fetch: (id: string) => Promise<{ edit: (p: unknown) => Promise<unknown> }> } }).messages.fetch(cur.messageId).catch(() => null);
            await old?.edit({ content: `⌛ **${cur.opponent.displayName}** did not respond — 1v1 Full Match cancelled.`, embeds: [], components: [] }).catch(() => {});
          }
        });
      }, 60_000));
    });
  }

  async handleButton(interaction: ButtonInteraction): Promise<void> {
    const [, id, action] = interaction.customId.split(':');
    if (!id || !action) return;
    if (!interaction.deferred && !interaction.replied) await interaction.deferUpdate().catch(() => {});
    await this.host.enqueue(interaction.channelId, async () => {
      const cur = this.pendingFull1v1.get(interaction.channelId);
      if (!cur || cur.id !== id) {
        return void interaction.followUp({ content: '⌛ This 1v1 Full Match challenge expired.', flags: MessageFlags.Ephemeral }).catch(() => {});
      }
      if (interaction.user.id !== cur.opponent.id) {
        return void interaction.followUp({ content: `❌ Only **${cur.opponent.displayName}** can respond.`, flags: MessageFlags.Ephemeral }).catch(() => {});
      }
      this.clearPending(interaction.channelId);
      if (action === 'reject') {
        await interaction.editReply({ content: `❌ **${cur.opponent.displayName}** declined the 1v1 Full Match.`, embeds: [], components: [] }).catch(() => {});
        return;
      }
      const lock = await checkLockAccess(this.host.store, cur.guildId, '1v1');
      if (!lock.allowed) {
        await interaction.editReply({ content: lock.reason!, embeds: [], components: [] }).catch(() => {});
        return;
      }
      if (cur.betPerPlayer > 0) {
        const esc = await this.host.store.economy.escrowMinigameWager(cur.guildId, cur.challenger.id, cur.opponent.id, cur.betPerPlayer);
        if (!esc.ok) {
          await interaction.editReply({ content: `❌ Challenge cancelled: ${esc.error}`, embeds: [], components: [] }).catch(() => {});
          return;
        }
      }
      const match = createSolo1v1Match({
        id: crypto.randomUUID().slice(0, 8),
        guildId: cur.guildId, channelId: cur.channelId, channelName: cur.channelName,
        player1: cur.challenger, player2: cur.opponent, mode: cur.mode, betPerPlayer: cur.betPerPlayer,
      });
      this.host.matches.set(cur.channelId, match);
      await this.host.store.saveActiveMatch(match);
      this.host.scheduleTimersForMatch(match);
      await interaction.editReply({ components: [] }).catch(() => {});
      const [lobbyImg, crestUrls] = await Promise.all([
        getOptionalImage(this.host.store, cur.guildId, resolveLobbyImageKey(match.mode, match.matchType)),
        getCrestOverrideUrls(this.host.store, cur.guildId),
      ]);
      const card = await buildMatchCreatedPayloadAsync(match, this.host.getBotAvatarUrl?.(), lobbyImg, [], crestUrls);
      const ch = await this.host.getSendableChannel(cur.channelId);
      if (ch) await ch.send(card).catch(() => {});
    });
  }

  async handleYeetPending(interaction: ChatInputCommandInteraction): Promise<boolean> {
    const cur = this.pendingFull1v1.get(interaction.channelId);
    if (!cur) return false;
    const isAdmin = await hasMatchAdminPower(interaction.guildId!, interaction.user.id, interaction.memberPermissions, this.host.store, this.host.ownerIds);
    if (interaction.user.id !== cur.challenger.id && interaction.user.id !== cur.opponent.id && !isAdmin) {
      await interaction.followUp({ content: '❌ Only participants or Admin can cancel.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return true;
    }
    this.clearPending(interaction.channelId);
    await interaction.editReply({ content: `💥 **1v1 Full Match challenge cancelled** by <@${interaction.user.id}>!` }).catch(() => {});
    return true;
  }
}
