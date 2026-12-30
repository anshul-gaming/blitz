import crypto from 'node:crypto';
import {
  MessageFlags, type ButtonInteraction, type ChatInputCommandInteraction,
  type Message, type StringSelectMenuInteraction, type TextBasedChannel,
} from 'discord.js';
import { DEFAULT_GIF_URLS, getPenaltyComboGifUrl, isStockShootoutGifUrl } from '../engine/defaultGifs.js';
import {
  choosePenaltyDuelOrder, createPenaltyDuel, forceResolvePenaltyDuelTimeout, getPenaltyDuelOrder,
  respondPenaltyDuelChallenge, submitPenaltyDuelSave, submitPenaltyDuelShot,
  type PenaltyDuelKickRecord, type PenaltyDuelResult, type PenaltyDuelState,
} from '../engine/penaltyDuelEngine.js';
import type { IMatchStore } from '../storage/types.js';
import type { GifEventKey, MatchState, ShootoutDirection } from '../types/match.js';
import { logAuditEvent } from './botLogBus.js';
import { attachGifToPayload, resolveGifFromStore } from './gifHelper.js';
import { buildForfeitNoticePayload } from './imageHelper.js';
import { toUserIdentity } from './matchCommands.js';
import { hasMatchAdminPower } from './matchPostEffects.js';
import {
  buildChallengePayload, buildFinalShootoutResultEmbed, buildKickOutcomeEmbed,
  buildTossOrderPayload, buildTurnPromptPayload,
} from './penaltyDuelEmbeds.js';

export { buildChallengePayload, buildTossOrderPayload, buildTurnPromptPayload };

export interface PenaltyDuelHost {
  matches: Map<string, MatchState>;
  store: IMatchStore;
  ownerIds: Set<string>;
  enqueue(channelId: string, work: () => Promise<void>): Promise<void>;
  getSendableChannel(channelId: string): Promise<(TextBasedChannel & { send: Function }) | null>;
}

const CHALLENGE_WINDOW_MS = 60_000;
const TURN_TIMEOUT_MS = 30_000;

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

  private async clearMessageComponents(channelId: string, messageId?: string | null): Promise<void> {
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
        await this.clearMessageComponents(channelId, cur.activeMessageId);
        const ch = await this.host.getSendableChannel(channelId);
        if (ch) await this.dispatchDuelUpdate(ch, cur, res, prevStage !== 'ACCEPT');
      });
    }, ms);
    this.timers.set(channelId, t);
  }

  private async resolveGif(guildId: string, key?: string): Promise<string | null> {
    if (!key) return null;
    const k = key as GifEventKey;
    return (await resolveGifFromStore(this.host.store, guildId, k)) ?? DEFAULT_GIF_URLS[k] ?? null;
  }

  private async resolveKickGif(guildId: string, rec: PenaltyDuelKickRecord): Promise<string> {
    const storeUrl = await this.resolveGif(
      guildId,
      `shootout_${rec.shotDir.toLowerCase()}_${rec.scored ? 'goal' : 'miss'}`,
    );
    if (storeUrl && !isStockShootoutGifUrl(storeUrl)) return storeUrl;
    return getPenaltyComboGifUrl(rec.shotDir, rec.diveDir);
  }

  private async dispatchDuelUpdate(
    channel: TextBasedChannel & { send: Function },
    duel: PenaltyDuelState,
    res: PenaltyDuelResult,
    prefixTimeout = false,
  ): Promise<void> {
    if (duel.status === 'CANCELLED') {
      this.clearTimer(duel.channelId);
      this.activeDuels.delete(duel.channelId);
      logAuditEvent('penalty-duel-logs', '🥅 1v1 Penalty Duel Cancelled', 0xf59e0b, [`**Matchup:** ${duel.challenger.displayName} vs ${duel.opponent.displayName}`, `**Guild:** \`${duel.guildId}\` • <#${duel.channelId}>`]);
      await channel.send({ content: res.eventText ?? '❌ Shootout cancelled.', embeds: [], components: [] }).catch(() => {});
      return;
    }

    if (duel.stage === 'TOSS_ORDER') {
      const tossGif = await this.resolveGif(duel.guildId, 'toss');
      const timeoutUnix = Math.floor((Date.now() + TURN_TIMEOUT_MS) / 1000);
      const tossPayload = attachGifToPayload(buildTossOrderPayload(duel, timeoutUnix), tossGif);
      const msg = await channel.send(tossPayload).catch(() => null);
      if (msg && 'id' in msg) duel.activeMessageId = msg.id;
      this.scheduleTimeout(duel.channelId, duel, TURN_TIMEOUT_MS);
      return;
    }

    const rec = res.kickResult;
    if (rec) {
      const kickGif = await this.resolveKickGif(duel.guildId, rec);
      const { first } = getPenaltyDuelOrder(duel);
      const sdPrefix = rec.round >= 6 && rec.turnSlot === first ? '⚡ **SUDDEN DEATH!**\n\n' : '';
      const prefix = `${prefixTimeout ? '⏰ **Time Expired (Auto-Centre)**\n\n' : ''}${sdPrefix}`;
      const kickEmbed = buildKickOutcomeEmbed(duel, rec);
      await channel
        .send(attachGifToPayload({ content: prefix.trim() || undefined, embeds: [kickEmbed] }, kickGif))
        .catch(() => {});
    } else if (res.gifKey === 'penalty' && res.eventText) {
      await channel.send({ content: `${prefixTimeout ? '⏰ **Toss timeout — Start First picked automatically!**\n\n' : ''}${res.eventText}` }).catch(() => {});
    }

    if (duel.status === 'FINISHED') {
      this.clearTimer(duel.channelId);
      this.activeDuels.delete(duel.channelId);
      const finalEmbed = buildFinalShootoutResultEmbed(duel, prefixTimeout && !rec);
      logAuditEvent('penalty-duel-logs', '🥅 1v1 Penalty Duel Finished', 0x22c55e, [
        `**Players:** <@${duel.challenger.id}> vs <@${duel.opponent.id}>`,
        `**Score:** \`${duel.scores[1]} - ${duel.scores[2]}\` • **Guild:** \`${duel.guildId}\` • <#${duel.channelId}>`,
      ]);
      await channel.send({ embeds: [finalEmbed] }).catch(() => {});
      return;
    }

    const timeoutUnix = Math.floor((Date.now() + TURN_TIMEOUT_MS) / 1000);
    const prompt = buildTurnPromptPayload(duel, timeoutUnix);
    if (prefixTimeout && duel.stage === 'DEF_PICK') {
      prompt.content = `⏰ **Shooter timed out (auto-shot Centre)!**\n${prompt.content}`;
    }
    const msg = await channel.send(prompt).catch(() => null);
    if (msg && 'id' in msg) duel.activeMessageId = msg.id;
    this.scheduleTimeout(duel.channelId, duel, TURN_TIMEOUT_MS);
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

  private async processAction(
    interaction: ButtonInteraction | StringSelectMenuInteraction,
    duelId: string,
    action: string,
    arg?: string,
  ): Promise<void> {
    if (!interaction.deferred && !interaction.replied) await interaction.deferUpdate().catch(() => {});
    await this.host.enqueue(interaction.channelId, async () => {
      const duel = this.activeDuels.get(interaction.channelId);
      if (!duel || duel.id !== duelId) {
        await interaction.followUp({ content: '⌛ This 1v1 shootout prompt has expired.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      const res: PenaltyDuelResult =
        action === 'accept'
          ? respondPenaltyDuelChallenge(duel, interaction.user.id, true)
          : action === 'reject'
            ? respondPenaltyDuelChallenge(duel, interaction.user.id, false)
            : action === 'order'
              ? choosePenaltyDuelOrder(duel, interaction.user.id, (arg as 'FIRST' | 'SECOND') ?? 'FIRST')
              : action === 'shot'
                ? submitPenaltyDuelShot(duel, interaction.user.id, arg as ShootoutDirection)
                : submitPenaltyDuelSave(duel, interaction.user.id, arg as ShootoutDirection);
      if (!res.ok) {
        await interaction.followUp({ content: `❌ ${res.error}`, flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      await interaction.editReply({ components: [] }).catch(() => {});
      const ch = await this.host.getSendableChannel(interaction.channelId);
      if (ch) await this.dispatchDuelUpdate(ch, duel, res, false);
    });
  }

  async handleYeetCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    const duel = this.activeDuels.get(interaction.channelId);
    const fail = async (msg: string) => {
      if (interaction.deferred || interaction.replied) {
        await interaction.deleteReply().catch(() => {});
        await interaction.followUp({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => {});
      } else {
        await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => {});
      }
    };
    if (!duel) return fail('No active match or 1v1 penalty shootout in this channel.');
    const guildId = interaction.guildId!;
    const isParticipant = interaction.user.id === duel.challenger.id || interaction.user.id === duel.opponent.id;
    const isAdmin = await hasMatchAdminPower(guildId, interaction.user.id, interaction.memberPermissions, this.host.store, this.host.ownerIds);
    if (!isParticipant && !isAdmin) {
      return fail('❌ Only the 1v1 penalty participants or a Host/Admin can `/yeet` this shootout.');
    }
    this.clearTimer(interaction.channelId);
    this.activeDuels.delete(interaction.channelId);
    duel.status = 'CANCELLED';
    await this.clearMessageComponents(interaction.channelId, duel.activeMessageId);
    const notice = await buildForfeitNoticePayload(this.host.store, guildId, `💥 **1v1 Penalty Shootout yeeted** by <@${interaction.user.id}>!`);
    if (interaction.deferred || interaction.replied) await interaction.editReply(notice as never).catch(() => {});
    else await interaction.reply(notice as never).catch(() => {});
  }

  async handleButton(interaction: ButtonInteraction): Promise<void> {
    const parts = interaction.customId.split(':');
    if (parts[0] !== 'pen1v1' || !parts[1] || !parts[2]) return;
    await this.processAction(interaction, parts[1], parts[2], parts[3]);
  }

  async handleSelectMenu(interaction: StringSelectMenuInteraction): Promise<void> {
    const parts = interaction.customId.split(':');
    if (parts[0] !== 'pen1v1' || !parts[1] || !parts[2]) return;
    const value = interaction.values[0];
    if (!value) return;
    await this.processAction(interaction, parts[1], parts[2], value);
  }

  async handleTextResponse(message: Message): Promise<boolean> {
    if (message.author.bot || !message.guildId) return false;
    const clean = message.content.replace(/^<@!?\d+>\s*/, '').trim().toLowerCase();
    if (clean !== 'accept' && clean !== 'reject') return false;
    const duel = this.activeDuels.get(message.channelId);
    if (!duel || duel.status !== 'PENDING_ACCEPT' || message.author.id !== duel.opponent.id) return false;

    await this.host.enqueue(message.channelId, async () => {
      const cur = this.activeDuels.get(message.channelId);
      if (!cur || cur.id !== duel.id || cur.status !== 'PENDING_ACCEPT') return;
      const res = respondPenaltyDuelChallenge(cur, message.author.id, clean === 'accept');
      if (!res.ok) return;
      await this.clearMessageComponents(message.channelId, cur.activeMessageId);
      const ch = await this.host.getSendableChannel(message.channelId);
      if (ch) await this.dispatchDuelUpdate(ch, cur, res, false);
    });
    return true;
  }
}
