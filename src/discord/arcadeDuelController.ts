import crypto from 'node:crypto';
import {
  MessageFlags, type ButtonInteraction, type ChatInputCommandInteraction,
  type Message, type StringSelectMenuInteraction, type TextBasedChannel, type User,
} from 'discord.js';
import {
  chooseArcadeOrder, createArcadeDuel, forceResolveArcadeTimeout, getArcadeActor,
  respondArcadeChallenge, submitArcadeDuelPick, submitArcadeSave, submitArcadeShot,
  type ArcadeDuelResult,
} from '../engine/arcadeDuelEngine.js';
import { ARCADE_TURN_TIMEOUT_SECONDS } from '../engine/constants.js';
import { DEFAULT_GIF_URLS } from '../engine/defaultGifs.js';
import type { ArcadeApproachMove, ArcadeDefenseMove, ArcadeDuelState } from '../types/minigame.js';
import type { GifEventKey, MatchState } from '../types/match.js';
import { attachGifToPayload, resolveGifFromStore } from './gifHelper.js';
import { buildForfeitNoticePayload } from './imageHelper.js';
import { checkLockAccess } from './lockCommands.js';
import { toUserIdentity } from './matchCommands.js';
import { hasMatchAdminPower } from './matchPostEffects.js';
import { settleWagerAndRecordMinigame } from './minigameWagerHelper.js';
import {
  buildArcadeChallengePayload, buildArcadeFinalEmbed, buildArcadeOutcomeEmbed,
  buildArcadePromptPayload, buildArcadeTossPayload,
} from './arcadeDuelEmbeds.js';
import type { IMatchStore } from '../storage/types.js';

export interface ArcadeDuelHost {
  matches: Map<string, MatchState>;
  store: IMatchStore;
  ownerIds: Set<string>;
  penaltyDuels?: { activeDuels: Map<string, unknown> };
  enqueue(channelId: string, work: () => Promise<void>): Promise<void>;
  getSendableChannel(channelId: string): Promise<(TextBasedChannel & { send: Function }) | null>;
}

const CHALLENGE_WINDOW_MS = 60_000;
const TURN_TIMEOUT_MS = ARCADE_TURN_TIMEOUT_SECONDS * 1000;

export class ArcadeDuelController {
  readonly activeDuels = new Map<string, ArcadeDuelState>();
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(private readonly host: ArcadeDuelHost) {}

  clearTimer(channelId: string): void {
    const t = this.timers.get(channelId);
    if (t) { clearTimeout(t); this.timers.delete(channelId); }
  }

  clearAllTimers(): void {
    for (const id of [...this.timers.keys()]) this.clearTimer(id);
  }

  private async clearMessageComponents(channelId: string, messageId?: string | null): Promise<void> {
    if (!messageId) return;
    const ch = await this.host.getSendableChannel(channelId);
    if (ch && 'messages' in ch) {
      const m = await (ch as unknown as { messages: { fetch: (id: string) => Promise<{ edit: (p: unknown) => Promise<unknown> }> } })
        .messages.fetch(messageId).catch(() => null);
      await m?.edit({ components: [] }).catch(() => {});
    }
  }

  private scheduleTimeout(channelId: string, duel: ArcadeDuelState, ms: number): void {
    this.clearTimer(channelId);
    const id = duel.id;
    const t = setTimeout(() => {
      void this.host.enqueue(channelId, async () => {
        const cur = this.activeDuels.get(channelId);
        if (!cur || cur.id !== id) return;
        const res = forceResolveArcadeTimeout(cur);
        if (!res.ok) return;
        await this.clearMessageComponents(channelId, cur.activeMessageId);
        const ch = await this.host.getSendableChannel(channelId);
        if (ch) await this.dispatchUpdate(ch, cur, res, !res.afkGkWarn);
      });
    }, ms);
    this.timers.set(channelId, t);
  }

  private async sendCustomCeleb(channel: TextBasedChannel & { send: Function }, duel: ArcadeDuelState, res: ArcadeDuelResult): Promise<void> {
    const actorSlot = res.goalBySlot ?? res.savedBySlot;
    if (!actorSlot) return;
    const actor = getArcadeActor(duel, actorSlot);
    const celebs = await this.host.store.economy.getCelebrationUrls(duel.guildId, actor.id).catch(() => null);
    const url = res.goalBySlot ? celebs?.goalCelebUrl : celebs?.saveCelebUrl;
    if (!url) return;
    const tag = res.goalBySlot ? '⚽ Goal Celebration' : '🧤 Save Celebration';
    await channel.send({ content: `# ⚡ [${actor.displayName} ${tag}](${url})` }).catch(() => {});
  }

  private async dispatchUpdate(
    channel: TextBasedChannel & { send: Function },
    duel: ArcadeDuelState,
    res: ArcadeDuelResult,
    isTimeout = false,
  ): Promise<void> {
    if (duel.status === 'CANCELLED') {
      this.clearTimer(duel.channelId);
      this.activeDuels.delete(duel.channelId);
      await channel.send({ content: res.eventText ?? '❌ Arcade 1v1 cancelled.', embeds: [], components: [] }).catch(() => {});
      return;
    }

    if (duel.stage === 'TOSS_ORDER' && res.gifKey === 'toss') {
      const tossGif = (await resolveGifFromStore(this.host.store, duel.guildId, 'toss')) ?? DEFAULT_GIF_URLS.toss;
      const msg = await channel.send(attachGifToPayload(buildArcadeTossPayload(duel, Math.floor((Date.now() + TURN_TIMEOUT_MS) / 1000)), tossGif)).catch(() => null);
      if (msg && 'id' in msg) duel.activeMessageId = msg.id;
      this.scheduleTimeout(duel.channelId, duel, TURN_TIMEOUT_MS);
      return;
    }

    if (!res.phaseChanged && duel.stage === 'DUEL_PICK') {
      const prompt = buildArcadePromptPayload(duel, Math.floor((Date.now() + TURN_TIMEOUT_MS) / 1000));
      if (duel.activeMessageId && 'messages' in channel) {
        const msg = await (channel as unknown as { messages: { fetch: (id: string) => Promise<{ edit: (p: unknown) => Promise<unknown> }> } })
          .messages.fetch(duel.activeMessageId).catch(() => null);
        await msg?.edit(prompt as never).catch(() => {});
      }
      return;
    }

    if (res.eventText) {
      const gkWarnColor = res.afkGkWarn ? 0xef4444 : res.goalBySlot ? 0x22c55e : 0x0ea5e9;
      const embed = buildArcadeOutcomeEmbed(duel, res.eventText, gkWarnColor, res.embedFooterNote);
      const gifKey = res.gifKey as GifEventKey | undefined;
      const gifUrl = res.afkGkWarn || !gifKey ? null : ((await resolveGifFromStore(this.host.store, duel.guildId, gifKey)) ?? DEFAULT_GIF_URLS[gifKey] ?? null);
      await channel.send(attachGifToPayload({ embeds: [embed] }, gifUrl)).catch(() => {});
      await this.sendCustomCeleb(channel, duel, res);
    }

    if (duel.status === 'FINISHED') {
      this.clearTimer(duel.channelId);
      this.activeDuels.delete(duel.channelId);
      let wagerLine: string | undefined;
      if (!duel.settled) {
        duel.settled = true;
        wagerLine = await settleWagerAndRecordMinigame({
          store: this.host.store,
          guildId: duel.guildId,
          mode: 'arcade',
          p1: { id: duel.challenger.id, username: duel.challenger.username, goals: duel.scores[1] },
          p2: { id: duel.opponent.id, username: duel.opponent.username, goals: duel.scores[2] },
          betPerPlayer: duel.betPerPlayer,
          outcome: duel.winnerSlot === 1 ? 'p1' : 'p2',
        });
      }
      await channel.send({ embeds: [buildArcadeFinalEmbed(duel, wagerLine)] }).catch(() => {});
      return;
    }

    const timeoutUnix = Math.floor((Date.now() + TURN_TIMEOUT_MS) / 1000);
    const prompt = buildArcadePromptPayload(duel, timeoutUnix);
    if (isTimeout && res.eventText?.includes('Timed Out') && duel.stage === 'SHOOT_PICK') {
      prompt.content = `⏰ **Defender timed out — attacker advances cleanly!**\n${prompt.content}`;
    }
    const msg = await channel.send(prompt as never).catch(() => null);
    if (msg && 'id' in msg) duel.activeMessageId = msg.id;
    this.scheduleTimeout(duel.channelId, duel, TURN_TIMEOUT_MS);
  }

  async startChallenge(interaction: ChatInputCommandInteraction, opponent: User, betPerPlayer: number): Promise<void> {
    const guildId = interaction.guildId!;
    const channelId = interaction.channelId;
    const duel = createArcadeDuel({
      id: crypto.randomUUID().slice(0, 8),
      guildId,
      channelId,
      challenger: toUserIdentity(interaction.user),
      opponent: toUserIdentity(opponent),
      betPerPlayer,
    });
    this.activeDuels.set(channelId, duel);
    await interaction.reply(buildArcadeChallengePayload(duel));
    const sent = await interaction.fetchReply().catch(() => null);
    if (sent?.id) duel.activeMessageId = sent.id;
    this.scheduleTimeout(channelId, duel, CHALLENGE_WINDOW_MS);
  }

  private async handleAccept(duel: ArcadeDuelState, actorId: string, accept: boolean): Promise<ArcadeDuelResult> {
    if (accept && duel.status === 'PENDING_ACCEPT' && actorId === duel.opponent.id) {
      const lock = await checkLockAccess(this.host.store, duel.guildId, 'arcade');
      if (!lock.allowed) { duel.status = 'CANCELLED'; return { ok: true, eventText: lock.reason }; }
    }
    if (accept && duel.betPerPlayer > 0 && duel.status === 'PENDING_ACCEPT' && actorId === duel.opponent.id) {
      const esc = await this.host.store.economy.escrowMinigameWager(duel.guildId, duel.challenger.id, duel.opponent.id, duel.betPerPlayer);
      if (!esc.ok) {
        duel.status = 'CANCELLED';
        return { ok: true, eventText: `❌ Challenge cancelled: ${esc.error}` };
      }
    }
    return respondArcadeChallenge(duel, actorId, accept);
  }

  private async processAction(interaction: ButtonInteraction | StringSelectMenuInteraction, duelId: string, action: string, arg?: string): Promise<void> {
    if (!interaction.deferred && !interaction.replied) await interaction.deferUpdate().catch(() => {});
    await this.host.enqueue(interaction.channelId, async () => {
      const duel = this.activeDuels.get(interaction.channelId);
      if (!duel || duel.id !== duelId) {
        await interaction.followUp({ content: '⌛ This Arcade 1v1 prompt has expired.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      const res: ArcadeDuelResult =
        action === 'accept' ? await this.handleAccept(duel, interaction.user.id, true)
        : action === 'reject' ? await this.handleAccept(duel, interaction.user.id, false)
        : action === 'order' ? chooseArcadeOrder(duel, interaction.user.id, (arg as 'FIRST' | 'SECOND') ?? 'FIRST')
        : action === 'atk' || action === 'def' ? submitArcadeDuelPick(duel, interaction.user.id, action, arg as ArcadeApproachMove | ArcadeDefenseMove)
        : action === 'shoot' ? submitArcadeShot(duel, interaction.user.id, arg ?? '')
        : submitArcadeSave(duel, interaction.user.id, arg ?? '');

      if (!res.ok) {
        await interaction.followUp({ content: `❌ ${res.error}`, flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      if (res.phaseChanged || duel.status !== 'ACTIVE') await interaction.editReply({ components: [] }).catch(() => {});
      const ch = await this.host.getSendableChannel(interaction.channelId);
      if (ch) await this.dispatchUpdate(ch, duel, res);
    });
  }

  async handleYeetCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    const duel = this.activeDuels.get(interaction.channelId);
    if (!duel) return;
    const isAdmin = await hasMatchAdminPower(interaction.guildId!, interaction.user.id, interaction.memberPermissions, this.host.store, this.host.ownerIds);
    const isPart = interaction.user.id === duel.challenger.id || interaction.user.id === duel.opponent.id;
    if (!isPart && !isAdmin) {
      await interaction.followUp({ content: '❌ Only participants or Host/Admin can `/yeet` this Arcade duel.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return;
    }
    this.clearTimer(interaction.channelId);
    this.activeDuels.delete(interaction.channelId);
    const wasActive = duel.status === 'ACTIVE';
    duel.status = 'CANCELLED';
    await this.clearMessageComponents(interaction.channelId, duel.activeMessageId);

    let wagerLine: string | undefined;
    if (wasActive && duel.betPerPlayer > 0 && !duel.settled) {
      duel.settled = true;
      const progressed = duel.attacksTaken[1] > 0 || duel.attacksTaken[2] > 0;
      const outcome = !progressed ? 'refund' : isAdmin ? 'draw' : (interaction.user.id === duel.challenger.id ? 'p2' : 'p1');
      wagerLine = await settleWagerAndRecordMinigame({
        store: this.host.store, guildId: duel.guildId, mode: 'arcade',
        p1: { id: duel.challenger.id, username: duel.challenger.username, goals: duel.scores[1] },
        p2: { id: duel.opponent.id, username: duel.opponent.username, goals: duel.scores[2] },
        betPerPlayer: duel.betPerPlayer, outcome,
      });
    }
    const notice = await buildForfeitNoticePayload(this.host.store, duel.guildId, `💥 **Arcade 1v1 yeeted** by <@${interaction.user.id}>!${wagerLine ? `\n${wagerLine}` : ''}`);
    if (interaction.deferred || interaction.replied) await interaction.editReply(notice as never).catch(() => {});
    else await interaction.reply(notice as never).catch(() => {});
  }

  handleButton(i: ButtonInteraction): Promise<void> {
    const [, id, action, arg] = i.customId.split(':');
    return id && action ? this.processAction(i, id, action, arg) : Promise.resolve();
  }

  handleSelectMenu(i: StringSelectMenuInteraction): Promise<void> {
    const [, id, action] = i.customId.split(':');
    const val = i.values[0];
    return id && action && val ? this.processAction(i, id, action, val) : Promise.resolve();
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
      const res = await this.handleAccept(cur, message.author.id, clean === 'accept');
      if (!res.ok) return;
      await this.clearMessageComponents(message.channelId, cur.activeMessageId);
      const ch = await this.host.getSendableChannel(message.channelId);
      if (ch) await this.dispatchUpdate(ch, cur, res);
    });
    return true;
  }
}
