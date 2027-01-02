import crypto from 'node:crypto';
import { MessageFlags, } from 'discord.js';
import { DEFAULT_GIF_URLS, getPenaltyComboGifUrl, isStockShootoutGifUrl } from '../engine/defaultGifs.js';
import { choosePenaltyDuelOrder, createPenaltyDuel, forceResolvePenaltyDuelTimeout, getPenaltyDuelOrder, respondPenaltyDuelChallenge, submitPenaltyDuelSave, submitPenaltyDuelShot, } from '../engine/penaltyDuelEngine.js';
import { logAuditEvent } from './botLogBus.js';
import { attachGifToPayload, resolveGifFromStore } from './gifHelper.js';
import { buildForfeitNoticePayload } from './imageHelper.js';
import { checkLockAccess } from './lockCommands.js';
import { toUserIdentity } from './matchCommands.js';
import { hasMatchAdminPower } from './matchPostEffects.js';
import { checkMinigameChallengePreconditions, settlePenaltyDuelOutcome } from './minigameWagerHelper.js';
import { buildChallengePayload, buildFinalShootoutResultEmbed, buildKickOutcomeEmbed, buildTossOrderPayload, buildTurnPromptPayload, } from './penaltyDuelEmbeds.js';
export { buildChallengePayload, buildTossOrderPayload, buildTurnPromptPayload };
const CHALLENGE_WINDOW_MS = 60_000;
const TURN_TIMEOUT_MS = 30_000;
export class PenaltyDuelController {
    host;
    activeDuels = new Map();
    timers = new Map();
    constructor(host) {
        this.host = host;
    }
    clearTimer(channelId) {
        const t = this.timers.get(channelId);
        if (t) {
            clearTimeout(t);
            this.timers.delete(channelId);
        }
    }
    clearAllTimers() {
        for (const chId of [...this.timers.keys()])
            this.clearTimer(chId);
    }
    async clearMessageComponents(channelId, messageId) {
        if (!messageId)
            return;
        const ch = await this.host.getSendableChannel(channelId);
        if (ch && 'messages' in ch) {
            const m = await ch.messages
                .fetch(messageId)
                .catch(() => null);
            await m?.edit({ components: [] }).catch(() => { });
        }
    }
    scheduleTimeout(channelId, duel, ms) {
        this.clearTimer(channelId);
        const id = duel.id;
        const t = setTimeout(() => {
            void this.host.enqueue(channelId, async () => {
                const cur = this.activeDuels.get(channelId);
                if (!cur || cur.id !== id)
                    return;
                const prevStage = cur.stage;
                const res = forceResolvePenaltyDuelTimeout(cur);
                if (!res.ok)
                    return;
                await this.clearMessageComponents(channelId, cur.activeMessageId);
                const ch = await this.host.getSendableChannel(channelId);
                if (ch)
                    await this.dispatchDuelUpdate(ch, cur, res, prevStage !== 'ACCEPT');
            });
        }, ms);
        this.timers.set(channelId, t);
    }
    async resolveGif(guildId, key) {
        if (!key)
            return null;
        const k = key;
        return (await resolveGifFromStore(this.host.store, guildId, k)) ?? DEFAULT_GIF_URLS[k] ?? null;
    }
    async resolveKickGif(guildId, rec) {
        const storeUrl = await this.resolveGif(guildId, `shootout_${rec.shotDir.toLowerCase()}_${rec.scored ? 'goal' : 'miss'}`);
        if (storeUrl && !isStockShootoutGifUrl(storeUrl))
            return storeUrl;
        return getPenaltyComboGifUrl(rec.shotDir, rec.diveDir);
    }
    async dispatchDuelUpdate(channel, duel, res, prefixTimeout = false) {
        if (duel.status === 'CANCELLED') {
            this.clearTimer(duel.channelId);
            this.activeDuels.delete(duel.channelId);
            logAuditEvent('penalty-duel-logs', '🥅 1v1 Penalty Duel Cancelled', 0xf59e0b, [`**Matchup:** ${duel.challenger.displayName} vs ${duel.opponent.displayName}`, `**Guild:** \`${duel.guildId}\` • <#${duel.channelId}>`]);
            await channel.send({ content: res.eventText ?? '❌ Shootout cancelled.', embeds: [], components: [] }).catch(() => { });
            return;
        }
        if (duel.stage === 'TOSS_ORDER') {
            const tossGif = await this.resolveGif(duel.guildId, 'toss');
            const timeoutUnix = Math.floor((Date.now() + TURN_TIMEOUT_MS) / 1000);
            const tossPayload = attachGifToPayload(buildTossOrderPayload(duel, timeoutUnix), tossGif);
            const msg = await channel.send(tossPayload).catch(() => null);
            if (msg && 'id' in msg)
                duel.activeMessageId = msg.id;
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
                .catch(() => { });
        }
        else if (res.gifKey === 'penalty' && res.eventText) {
            await channel.send({ content: `${prefixTimeout ? '⏰ **Toss timeout — Start First picked automatically!**\n\n' : ''}${res.eventText}` }).catch(() => { });
        }
        if (duel.status === 'FINISHED') {
            this.clearTimer(duel.channelId);
            this.activeDuels.delete(duel.channelId);
            const wagerLine = await settlePenaltyDuelOutcome(this.host.store, duel);
            const finalEmbed = buildFinalShootoutResultEmbed(duel, prefixTimeout && !rec, wagerLine);
            logAuditEvent('penalty-duel-logs', '🥅 1v1 Penalty Duel Finished', 0x22c55e, [
                `**Players:** <@${duel.challenger.id}> vs <@${duel.opponent.id}>`,
                `**Score:** \`${duel.scores[1]} - ${duel.scores[2]}\` • **Guild:** \`${duel.guildId}\` • <#${duel.channelId}>`,
            ]);
            await channel.send({ embeds: [finalEmbed] }).catch(() => { });
            return;
        }
        const timeoutUnix = Math.floor((Date.now() + TURN_TIMEOUT_MS) / 1000);
        const prompt = buildTurnPromptPayload(duel, timeoutUnix);
        if (prefixTimeout && duel.stage === 'DEF_PICK') {
            prompt.content = `⏰ **Shooter timed out (auto-shot Centre)!**\n${prompt.content}`;
        }
        const msg = await channel.send(prompt).catch(() => null);
        if (msg && 'id' in msg)
            duel.activeMessageId = msg.id;
        this.scheduleTimeout(duel.channelId, duel, TURN_TIMEOUT_MS);
    }
    async startChallenge(interaction, opponent, betPerPlayer = 0) {
        const guildId = interaction.guildId;
        const channelId = interaction.channelId;
        const duel = createPenaltyDuel({
            id: crypto.randomUUID().slice(0, 8),
            guildId,
            channelId,
            challenger: toUserIdentity(interaction.user),
            opponent: toUserIdentity(opponent),
            betPerPlayer,
        });
        this.activeDuels.set(channelId, duel);
        await interaction.reply(buildChallengePayload(duel));
        const sent = await interaction.fetchReply().catch(() => null);
        if (sent?.id)
            duel.activeMessageId = sent.id;
        this.scheduleTimeout(channelId, duel, CHALLENGE_WINDOW_MS);
    }
    async handleSlashCommand(interaction) {
        const guildId = interaction.guildId;
        const channelId = interaction.channelId;
        const opponent = interaction.options.getUser('opponent', true);
        const check = await checkMinigameChallengePreconditions({
            store: this.host.store, ownerIds: this.host.ownerIds, guildId,
            challengerId: interaction.user.id, opponent, rawBet: interaction.options.getInteger?.('bet') ?? null, modeKey: 'pen',
        });
        if (!check.ok)
            return void interaction.reply({ content: check.error, flags: MessageFlags.Ephemeral });
        await this.host.enqueue(channelId, async () => {
            if (this.host.matches.has(channelId) || this.activeDuels.has(channelId) || this.host.arcadeDuels?.activeDuels.has(channelId) || this.host.minigames?.hasPendingChallenge(channelId)) {
                return void interaction.reply({ content: '❌ Another match or minigame is already active in this channel.', flags: MessageFlags.Ephemeral });
            }
            await this.startChallenge(interaction, opponent, check.bet);
        });
    }
    async acceptOrReject(duel, actorId, accept) {
        if (accept && duel.status === 'PENDING_ACCEPT' && actorId === duel.opponent.id) {
            const lock = await checkLockAccess(this.host.store, duel.guildId, 'pen');
            if (!lock.allowed) {
                duel.status = 'CANCELLED';
                return { ok: true, eventText: lock.reason };
            }
        }
        if (accept && (duel.betPerPlayer ?? 0) > 0 && duel.status === 'PENDING_ACCEPT' && actorId === duel.opponent.id) {
            const esc = await this.host.store.economy.escrowMinigameWager(duel.guildId, duel.challenger.id, duel.opponent.id, duel.betPerPlayer);
            if (!esc.ok) {
                duel.status = 'CANCELLED';
                return { ok: true, eventText: `❌ Challenge cancelled: ${esc.error}` };
            }
        }
        return respondPenaltyDuelChallenge(duel, actorId, accept);
    }
    async processAction(interaction, duelId, action, arg) {
        if (!interaction.deferred && !interaction.replied)
            await interaction.deferUpdate().catch(() => { });
        await this.host.enqueue(interaction.channelId, async () => {
            const duel = this.activeDuels.get(interaction.channelId);
            if (!duel || duel.id !== duelId) {
                await interaction.followUp({ content: '⌛ This 1v1 shootout prompt has expired.', flags: MessageFlags.Ephemeral }).catch(() => { });
                return;
            }
            const res = action === 'accept' ? await this.acceptOrReject(duel, interaction.user.id, true)
                : action === 'reject' ? await this.acceptOrReject(duel, interaction.user.id, false)
                    : action === 'order' ? choosePenaltyDuelOrder(duel, interaction.user.id, arg ?? 'FIRST')
                        : action === 'shot' ? submitPenaltyDuelShot(duel, interaction.user.id, arg)
                            : submitPenaltyDuelSave(duel, interaction.user.id, arg);
            if (!res.ok)
                return void interaction.followUp({ content: `❌ ${res.error}`, flags: MessageFlags.Ephemeral }).catch(() => { });
            await interaction.editReply({ components: [] }).catch(() => { });
            const ch = await this.host.getSendableChannel(interaction.channelId);
            if (ch)
                await this.dispatchDuelUpdate(ch, duel, res, false);
        });
    }
    async handleYeetCommand(interaction) {
        const duel = this.activeDuels.get(interaction.channelId);
        const fail = async (msg) => {
            if (interaction.deferred || interaction.replied) {
                await interaction.deleteReply().catch(() => { });
                await interaction.followUp({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => { });
            }
            else
                await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => { });
        };
        if (!duel)
            return fail('No active match or 1v1 penalty shootout in this channel.');
        const guildId = interaction.guildId;
        const isParticipant = interaction.user.id === duel.challenger.id || interaction.user.id === duel.opponent.id;
        const isAdmin = await hasMatchAdminPower(guildId, interaction.user.id, interaction.memberPermissions, this.host.store, this.host.ownerIds);
        if (!isParticipant && !isAdmin)
            return fail('❌ Only the 1v1 penalty participants or Host/Admin can `/yeet` this shootout.');
        this.clearTimer(interaction.channelId);
        this.activeDuels.delete(interaction.channelId);
        const wasActive = duel.status === 'ACTIVE';
        duel.status = 'CANCELLED';
        await this.clearMessageComponents(interaction.channelId, duel.activeMessageId);
        let wagerLine;
        if (wasActive && (duel.betPerPlayer ?? 0) > 0 && !duel.settled) {
            const progressed = duel.kicksTaken[1] > 0 || duel.kicksTaken[2] > 0;
            const outcome = !progressed ? 'refund' : isAdmin ? 'draw' : (interaction.user.id === duel.challenger.id ? 'p2' : 'p1');
            wagerLine = await settlePenaltyDuelOutcome(this.host.store, duel, outcome);
        }
        const notice = await buildForfeitNoticePayload(this.host.store, guildId, `💥 **1v1 Penalty Shootout yeeted** by <@${interaction.user.id}>!${wagerLine ? `\n${wagerLine}` : ''}`);
        if (interaction.deferred || interaction.replied)
            await interaction.editReply(notice).catch(() => { });
        else
            await interaction.reply(notice).catch(() => { });
    }
    async handleButton(interaction) {
        const [, id, action, arg] = interaction.customId.split(':');
        if (id && action)
            await this.processAction(interaction, id, action, arg);
    }
    async handleSelectMenu(interaction) {
        const [, id, action] = interaction.customId.split(':');
        const value = interaction.values[0];
        if (id && action && value)
            await this.processAction(interaction, id, action, value);
    }
    async handleTextResponse(message) {
        if (message.author.bot || !message.guildId)
            return false;
        const clean = message.content.replace(/^<@!?\d+>\s*/, '').trim().toLowerCase();
        if (clean !== 'accept' && clean !== 'reject')
            return false;
        const duel = this.activeDuels.get(message.channelId);
        if (!duel || duel.status !== 'PENDING_ACCEPT' || message.author.id !== duel.opponent.id)
            return false;
        await this.host.enqueue(message.channelId, async () => {
            const cur = this.activeDuels.get(message.channelId);
            if (!cur || cur.id !== duel.id || cur.status !== 'PENDING_ACCEPT')
                return;
            const res = await this.acceptOrReject(cur, message.author.id, clean === 'accept');
            if (!res.ok)
                return;
            await this.clearMessageComponents(message.channelId, cur.activeMessageId);
            const ch = await this.host.getSendableChannel(message.channelId);
            if (ch)
                await this.dispatchDuelUpdate(ch, cur, res, false);
        });
        return true;
    }
}
