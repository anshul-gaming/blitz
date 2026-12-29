import crypto from 'node:crypto';
import {
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Message,
  type TextBasedChannel,
} from 'discord.js';
import { DEFAULT_GIF_URLS } from '../engine/defaultGifs.js';
import {
  createPenaltyDuel,
  forceResolvePenaltyDuelTimeout,
  getPenaltyDuelActor,
  respondPenaltyDuelChallenge,
  submitPenaltyDuelSave,
  submitPenaltyDuelShot,
  type PenaltyDuelState,
} from '../engine/penaltyDuelEngine.js';
import type { IMatchStore } from '../storage/types.js';
import type { GifEventKey, MatchState, ShootoutDirection } from '../types/match.js';
import { attachGifToPayload, resolveGifFromStore } from './gifHelper.js';
import { toUserIdentity } from './matchCommands.js';
import {
  buildChallengePayload,
  buildTurnPromptPayload,
  formatPenaltyDuelScoreboard,
} from './penaltyDuelEmbeds.js';

export { buildChallengePayload, buildTurnPromptPayload };

export interface PenaltyDuelHost {
  matches: Map<string, MatchState>;
  store: IMatchStore;
  ownerIds: Set<string>;
  enqueue(channelId: string, work: () => Promise<void>): Promise<void>;
  getSendableChannel(channelId: string): Promise<(TextBasedChannel & { send: Function }) | null>;
}

const CHALLENGE_WINDOW_MS = 60_000;
const KICK_TIMEOUT_MS = 30_000;

export class PenaltyDuelController {
  readonly activeDuels = new Map<string, PenaltyDuelState>();
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(private readonly host: PenaltyDuelHost) {}

  clearTimer(channelId: string): void {
    const t = this.timers.get(channelId);
    if (t) {
      clearTimeout(t);
      this.timers.delete(channelId);
    }
  }

  clearAllTimers(): void {
    for (const chId of [...this.timers.keys()]) this.clearTimer(chId);
  }

  private async clearMessageButtons(channelId: string, messageId?: string | null): Promise<void> {
    if (!messageId) return;
    const ch = await this.host.getSendableChannel(channelId);
    if (ch && 'messages' in ch) {
      const m = await (ch as unknown as { messages: { fetch: (id: string) => Promise<{ edit: (p: unknown) => Promise<unknown> }> } }).messages
        .fetch(messageId)
        .catch(() => null);
      await m?.edit({ components: [] }).catch(() => {});
    }
  }

  private scheduleTimeout(channelId: string, duel: PenaltyDuelState, ms: number): void {
    this.clearTimer(channelId);
    const id = duel.id;
    const t = setTimeout(() => {
      void this.host.enqueue(channelId, async () => {
        const cur = this.activeDuels.get(channelId);
        if (!cur || cur.id !== id) return;
        const prevStage = cur.stage;
        const res = forceResolvePenaltyDuelTimeout(cur);
        if (!res.ok) return;
        await this.clearMessageButtons(channelId, cur.activeMessageId);
        const ch = await this.host.getSendableChannel(channelId);
        if (ch) await this.dispatchDuelUpdate(ch, cur, res.eventText ?? '', res.gifKey, prevStage !== 'ACCEPT');
      });
    }, ms);
    this.timers.set(channelId, t);
  }

  private async resolveGif(guildId: string, key?: string): Promise<string | null> {
    if (!key) return null;
    const k = key as GifEventKey;
    return (await resolveGifFromStore(this.host.store, guildId, k)) ?? DEFAULT_GIF_URLS[k] ?? null;
  }

  private async dispatchDuelUpdate(
    channel: TextBasedChannel & { send: Function },
    duel: PenaltyDuelState,
    headline: string,
    gifKey?: string,
    prefixTimeout = false,
  ): Promise<void> {
    if (duel.status === 'CANCELLED') {
      this.clearTimer(duel.channelId);
      this.activeDuels.delete(duel.channelId);
      await channel.send({ content: headline, embeds: [], components: [] }).catch(() => {});
      return;
    }

    if (duel.status === 'FINISHED') {
      this.clearTimer(duel.channelId);
      this.activeDuels.delete(duel.channelId);
      const gifUrl = await this.resolveGif(duel.guildId, gifKey);
      const winner = duel.winnerSlot ? getPenaltyDuelActor(duel, duel.winnerSlot) : null;
      const embed = new EmbedBuilder()
        .setColor(0x22c55e)
        .setTitle(`🏆 1v1 Shootout Result • ${duel.challenger.displayName} ${duel.scores[1]} - ${duel.scores[2]} ${duel.opponent.displayName}`)
        .setDescription([formatPenaltyDuelScoreboard(duel), '', headline].join('\n'))
        .setFooter({ text: winner ? `Winner: ${winner.displayName} • 1v1 Shootout` : '1v1 Penalty Shootout' });
      await channel.send(attachGifToPayload({ content: prefixTimeout ? '⏰ **Time Expired (Auto-Centre)**' : undefined, embeds: [embed] }, gifUrl)).catch(() => {});
      return;
    }

    if (headline && gifKey) {
      const gifUrl = await this.resolveGif(duel.guildId, gifKey);
      const isKickOutcome = gifKey.startsWith('shootout_') && gifKey !== 'shootout_kick';
      if (isKickOutcome || gifKey === 'penalty') {
        const eventEmbed = new EmbedBuilder()
          .setColor(headline.includes('GOAL!!') ? 0x22c55e : headline.includes('SAVED!!') ? 0xec4899 : 0xfacc15)
          .setDescription(headline);
        await channel.send(attachGifToPayload({ content: prefixTimeout ? '⏰ **Time Expired (Auto-Centre)**' : undefined, embeds: [eventEmbed] }, gifUrl)).catch(() => {});
      }
    }

    const timeoutUnix = Math.floor((Date.now() + KICK_TIMEOUT_MS) / 1000);
    const prompt = buildTurnPromptPayload(duel, timeoutUnix);
    if (prefixTimeout && duel.stage === 'DEF_PICK') {
      prompt.content = `⏰ **Shooter timed out (auto-shot Centre)!**\n${prompt.content}`;
    }
    const msg = await channel.send(prompt).catch(() => null);
    if (msg && 'id' in msg) duel.activeMessageId = msg.id;
    this.scheduleTimeout(duel.channelId, duel, KICK_TIMEOUT_MS);
  }

  async handleSlashCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    const guildId = interaction.guildId!;
    const channelId = interaction.channelId;
    const opponent = interaction.options.getUser('opponent', true);

    if (opponent.bot || opponent.id === interaction.user.id) {
      await interaction.reply({ content: '❌ Challenge another human player (not yourself or a bot).', flags: MessageFlags.Ephemeral });
      return;
    }
    if (!this.host.ownerIds.has(interaction.user.id) && (await this.host.store.economy.isBlacklisted(guildId, interaction.user.id))) {
      await interaction.reply({ content: '🚫 You are blacklisted from Blitz Football.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (!this.host.ownerIds.has(opponent.id) && (await this.host.store.economy.isBlacklisted(guildId, opponent.id))) {
      await interaction.reply({ content: `🚫 **${opponent.username}** is blacklisted.`, flags: MessageFlags.Ephemeral });
      return;
    }

    await this.host.enqueue(channelId, async () => {
      if (this.host.matches.has(channelId)) {
        await interaction.reply({ content: '❌ There is already an active 3v3/5v5 match in this channel.', flags: MessageFlags.Ephemeral });
        return;
      }
      if (this.activeDuels.has(channelId)) {
        await interaction.reply({ content: '❌ A 1v1 Penalty Shootout is already active in this channel.', flags: MessageFlags.Ephemeral });
        return;
      }
      const duel = createPenaltyDuel({
        id: crypto.randomUUID().slice(0, 8),
        guildId,
        channelId,
        challenger: toUserIdentity(interaction.user),
        opponent: toUserIdentity(opponent),
      });
      this.activeDuels.set(channelId, duel);
      await interaction.reply(buildChallengePayload(duel));
      const sent = await interaction.fetchReply().catch(() => null);
      if (sent?.id) duel.activeMessageId = sent.id;
      this.scheduleTimeout(channelId, duel, CHALLENGE_WINDOW_MS);
    });
  }

  async handleButton(interaction: ButtonInteraction): Promise<void> {
    const parts = interaction.customId.split(':');
    if (parts[0] !== 'pen1v1' || !parts[1] || !parts[2]) return;
    const [, duelId, action, dirArg] = parts;
    if (!interaction.deferred && !interaction.replied) await interaction.deferUpdate().catch(() => {});
    await this.host.enqueue(interaction.channelId, async () => {
      const duel = this.activeDuels.get(interaction.channelId);
      if (!duel || duel.id !== duelId) {
        await interaction.followUp({ content: '⌛ This 1v1 shootout prompt has expired.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      const res =
        action === 'accept'
          ? respondPenaltyDuelChallenge(duel, interaction.user.id, true)
          : action === 'reject'
            ? respondPenaltyDuelChallenge(duel, interaction.user.id, false)
            : action === 'shot'
              ? submitPenaltyDuelShot(duel, interaction.user.id, dirArg as ShootoutDirection)
              : submitPenaltyDuelSave(duel, interaction.user.id, dirArg as ShootoutDirection);
      if (!res.ok) {
        await interaction.followUp({ content: `❌ ${res.error}`, flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      await interaction.editReply({ components: [] }).catch(() => {});
      const ch = await this.host.getSendableChannel(interaction.channelId);
      if (ch) await this.dispatchDuelUpdate(ch, duel, res.eventText ?? '', res.gifKey, false);
    });
  }

  async handleTextResponse(message: Message): Promise<boolean> {
    if (message.author.bot || !message.guildId) return false;
    const clean = message.content.trim().toLowerCase();
    if (clean !== 'accept' && clean !== 'reject') return false;
    const duel = this.activeDuels.get(message.channelId);
    if (!duel || duel.status !== 'PENDING_ACCEPT' || message.author.id !== duel.opponent.id) return false;

    await this.host.enqueue(message.channelId, async () => {
      const cur = this.activeDuels.get(message.channelId);
      if (!cur || cur.id !== duel.id || cur.status !== 'PENDING_ACCEPT') return;
      const res = respondPenaltyDuelChallenge(cur, message.author.id, clean === 'accept');
      if (!res.ok) return;
      await this.clearMessageButtons(message.channelId, cur.activeMessageId);
      const ch = await this.host.getSendableChannel(message.channelId);
      if (ch) await this.dispatchDuelUpdate(ch, cur, res.eventText ?? '', res.gifKey, false);
    });
    return true;
  }
}
