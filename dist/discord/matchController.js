import { MessageFlags } from 'discord.js';
import { forceResolveActivePhaseTimeout, forceResolveShootoutTimeout, maybeAutoPickBotToss, resumeSecondHalf, yeetMatch } from '../engine/stateMachine.js';
import { handleGifCommand, handleGifPickerSelect } from './adminCommands.js';
import { handleBotAdminCommand } from './botAdminCommands.js';
import { runBotAutoStep } from './botAutoPlay.js';
import { handleDesignCommand } from './designCommands.js';
import { handleHelpButton, handleHelpCommand } from './helpCommands.js';
import { routeAutocomplete, routeExtraSlashCommand } from './extraCommandRouter.js';
import { capturePreMatchSnapshots } from './hallOfFameService.js';
import { handleImpactButton, handleImpactMessageReply, handleImpactSelectMenu } from './matchImpactService.js';
import { ArcadeDuelController } from './arcadeDuelController.js';
import { PenaltyDuelController } from './penaltyDuelController.js';
import { MinigameCoordinator } from './minigameCommands.js';
import { handleProfileTabSelect } from './minigameProfileEmbeds.js';
import { handleLeaderboardCommand, handleLeaderboardSelect } from './leaderboardCommands.js';
import { logAuditEvent, logMatchSummary } from './botLogBus.js';
import { handleLogSetupCommand } from './logAdminCommands.js';
import { safeDefer } from './interactionReply.js';
import { handleLfmCommand } from './lfmCommands.js';
import { handleRenameTeamModal } from './renameHandlers.js';
import { resolveOwnerIds } from './gifHelper.js';
import { buildForfeitNoticePayload } from './imageHelper.js';
import { dispatchPostTransitionEffects, handleButtonInteraction, handleSelectMenuInteraction } from './interactionHandlers.js';
import { executeMatchCommand } from './matchCommands.js';
import { handleFillBotsCommand, sendTurnOutcomeToChannel } from './matchPostEffects.js';
import { MatchTimerManager, getPendingTurnUserIds } from './matchTimers.js';
import { handleRankButton } from './rankCommands.js';
import { handleTwoLegCommand } from './twoLegCommands.js';
import { resolveSafeDisplayName } from '../renderers/avatarCache.js';
import { handleProfileAdminCommand, handleProfileCommand } from './profileCommands.js';
import { buildProfileDisplayPayload, buildTournamentProfilePayload } from './profileEmbeds.js';
import { handleQuestTabButton } from './questCommands.js';
export class MatchController {
    client;
    store;
    config;
    logger;
    matches = new Map();
    channelQueues = new Map();
    preFinishSnapshots = new Map();
    timerMgr;
    penaltyDuels;
    arcadeDuels;
    minigames;
    ownerIds = new Set();
    logService = null;
    constructor(client, store, config, logger) {
        this.client = client;
        this.store = store;
        this.config = config;
        this.logger = logger;
        this.penaltyDuels = new PenaltyDuelController(this);
        this.arcadeDuels = new ArcadeDuelController(this);
        this.minigames = new MinigameCoordinator(this);
        this.timerMgr = new MatchTimerManager(config, {
            enqueue: (ch, work) => this.enqueue(ch, work),
            onBotTurn: (ch, id, key) => runBotAutoStep(this, ch, id, key),
            onTurnWarning: (ch, id, turn, sub, rem) => this.handleTurnWarning(ch, id, turn, sub, rem),
            onPhaseTimeout: (ch, id) => this.handlePhaseTimeout(ch, id),
            onHalftimeExpiry: (ch, id) => this.handleHalftimeExpiry(ch, id),
            onShootoutTimeout: (ch, id) => this.handleShootoutTimeout(ch, id),
            onLobbyWarning: (ch, id) => this.handleLobbyInactivityWarning(ch, id),
            onLobbyTimeout: (ch, id) => this.handleLobbyTimeout(ch, id),
        });
    }
    refreshOwnerIds() {
        this.ownerIds = resolveOwnerIds(this.config, this.client);
        this.logger.info({ owners: [...this.ownerIds] }, 'Resolved bot owner IDs');
    }
    getBotAvatarUrl() {
        return this.client.user?.displayAvatarURL?.({ size: 256 });
    }
    async restoreMatches() {
        const saved = await this.store.loadAllActiveMatches();
        for (const m of saved) {
            if (m.status === 'FINISHED' || m.status === 'YEETED') {
                await this.store.deleteActiveMatch(m.channelId);
                continue;
            }
            if (maybeAutoPickBotToss(m))
                await this.store.saveActiveMatch(m);
            this.matches.set(m.channelId, m);
            this.scheduleTimersForMatch(m);
        }
        if (saved.length > 0)
            this.logger.info({ restored: this.matches.size }, 'Restored active matches');
    }
    enqueue(channelId, work) {
        const prev = this.channelQueues.get(channelId) ?? Promise.resolve();
        const next = prev
            .then(work)
            .catch((err) => {
            this.logger.error({ err, channelId }, 'Match queue failed');
            logAuditEvent('command-error-logs', 'Match Queue Error', 0xef4444, [
                `**Channel:** <#${channelId}> (\`${channelId}\`)`,
                `\`\`\`\n${String(err?.stack ?? err).slice(0, 900)}\n\`\`\``,
            ]);
        })
            .finally(() => { if (this.channelQueues.get(channelId) === next)
            this.channelQueues.delete(channelId); });
        this.channelQueues.set(channelId, next);
        return next;
    }
    scheduleTimersForMatch(match) {
        this.timerMgr.schedule(match);
    }
    clearAllTimers() { this.timerMgr.clearAll(); this.penaltyDuels.clearAllTimers(); this.arcadeDuels.clearAllTimers(); this.minigames.clearAllTimers(); }
    async handleTurnWarning(channelId, matchId, expectedTurn, expectedSub, remainingSec) {
        const match = this.matches.get(channelId);
        if (!match || match.id !== matchId || match.turn !== expectedTurn)
            return;
        const curSub = match.status === 'PENALTY_SHOOTOUT' ? (match.shootout?.stage ?? null) : match.subPhase;
        if ((match.status !== 'IN_PROGRESS' && match.status !== 'PENALTY_SHOOTOUT') || curSub !== expectedSub)
            return;
        const pendingIds = getPendingTurnUserIds(match);
        if (pendingIds.length === 0)
            return;
        const channel = await this.getSendableChannel(channelId);
        if (channel)
            await channel.send({ content: `⏰ ${pendingIds.map((id) => `<@${id}>`).join(' ')} **${remainingSec}s left** before auto-turn / possession forfeit!` }).catch(() => { });
    }
    async handleLobbyInactivityWarning(channelId, matchId) {
        const match = this.matches.get(channelId);
        if (!match || match.id !== matchId || (match.status !== 'LOBBY' && match.status !== 'READY'))
            return;
        match.lobbyWarnedAt = Date.now();
        await this.store.saveActiveMatch(match);
        const channel = await this.getSendableChannel(channelId);
        if (channel) {
            await channel.send({ content: `⚠️ <@${match.hostId}> **Lobby will close in 3 minutes due to inactivity.**` }).catch(() => { });
        }
        this.scheduleTimersForMatch(match);
    }
    async handleLobbyTimeout(channelId, matchId) {
        const match = this.matches.get(channelId);
        if (!match || match.id !== matchId || (match.status !== 'LOBBY' && match.status !== 'READY'))
            return;
        yeetMatch(match, match.hostId, true);
        await this.saveMatchState(match);
        const channel = await this.getSendableChannel(channelId);
        if (channel) {
            await channel.send(await buildForfeitNoticePayload(this.store, match.guildId, '⌛ **Lobby Deleted:** closed automatically after 16 minutes of inactivity.')).catch(() => { });
        }
    }
    async getSendableChannel(channelId) {
        const cached = this.client.channels.cache.get(channelId) ?? (await this.client.channels.fetch(channelId).catch(() => null));
        if (!cached || !cached.isTextBased() || !('send' in cached))
            return null;
        return cached;
    }
    async finishTimerTransition(channelId, match, res, showOutcome) {
        await this.saveMatchState(match);
        const channel = await this.getSendableChannel(channelId);
        if (channel) {
            if (showOutcome)
                await sendTurnOutcomeToChannel(this.store, channel, match, res, true);
            else if (!res.triggeredFulltime)
                await channel.send({ content: res.events.join('\n') });
            await dispatchPostTransitionEffects(this, channel, match, res);
        }
        this.scheduleTimersForMatch(match);
    }
    async handlePhaseTimeout(channelId, matchId) {
        const match = this.matches.get(channelId);
        if (!match || match.id !== matchId || match.status !== 'IN_PROGRESS')
            return;
        const res = forceResolveActivePhaseTimeout(match);
        if (res.ok)
            await this.finishTimerTransition(channelId, match, res, true);
    }
    async handleHalftimeExpiry(channelId, matchId) {
        const match = this.matches.get(channelId);
        if (!match || match.id !== matchId || match.status !== 'HALFTIME')
            return;
        const res = resumeSecondHalf(match);
        if (res.ok)
            await this.finishTimerTransition(channelId, match, res, true);
    }
    async handleShootoutTimeout(channelId, matchId) {
        const match = this.matches.get(channelId);
        if (!match || match.id !== matchId || match.status !== 'PENALTY_SHOOTOUT')
            return;
        const res = forceResolveShootoutTimeout(match);
        if (res.ok)
            await this.finishTimerTransition(channelId, match, res, Boolean(res.shootoutKickResult));
    }
    consumePreMatchSnapshots(matchId) {
        const snap = this.preFinishSnapshots.get(matchId);
        if (snap)
            this.preFinishSnapshots.delete(matchId);
        return snap;
    }
    async saveMatchState(match) {
        this.timerMgr.clearTimer(match.channelId);
        if (match.status === 'FINISHED') {
            const snaps = await capturePreMatchSnapshots(this.store, match).catch(() => new Map());
            if (snaps.size > 0) {
                if (this.preFinishSnapshots.size > 100)
                    this.preFinishSnapshots.clear();
                this.preFinishSnapshots.set(match.id, snaps);
            }
            await this.store.recordCompletedMatch(match);
            this.matches.delete(match.channelId);
            logMatchSummary(match, 'ENDED', this.client.guilds.cache.get(match.guildId)?.name);
        }
        else if (match.status === 'YEETED') {
            await this.store.deleteActiveMatch(match.channelId);
            this.matches.delete(match.channelId);
            logMatchSummary(match, 'YEETED', this.client.guilds.cache.get(match.guildId)?.name, match.hostId);
        }
        else {
            await this.store.saveActiveMatch(match);
        }
    }
    async persistAndReschedule(match) {
        await this.saveMatchState(match);
        this.scheduleTimersForMatch(match);
    }
    async handleSlashCommand(interaction) {
        if (!interaction.guildId) {
            await interaction.reply({ content: 'Server channels only.', flags: MessageFlags.Ephemeral });
            return;
        }
        const cmd = interaction.commandName;
        if (cmd === 'help')
            return handleHelpCommand(interaction, this.config);
        if (!this.ownerIds.has(interaction.user.id)) {
            if (await this.store.economy.isBlacklisted(interaction.guildId, interaction.user.id)) {
                await interaction.reply({ content: '🚫 You are globally blacklisted from Blitz Football.', flags: MessageFlags.Ephemeral });
                return;
            }
        }
        if (cmd === 'gif')
            return handleGifCommand(interaction, this.store, this.ownerIds);
        if (cmd === 'penalty')
            return this.penaltyDuels.handleSlashCommand(interaction);
        if (cmd === 'minigame')
            return this.minigames.handleSlashCommand(interaction);
        if (cmd === 'lfm' || cmd === 'lfmadmin')
            return handleLfmCommand(this, interaction);
        if (cmd === 'twoleg') {
            if (interaction.options.getSubcommand(false) !== 'status')
                await safeDefer(interaction);
            return this.enqueue(interaction.channelId, () => handleTwoLegCommand(this, interaction));
        }
        if (cmd === 'botadmin') {
            return interaction.options.getSubcommand() === 'fillbots' ? handleFillBotsCommand(this, interaction) : handleBotAdminCommand(interaction, this.store, this.ownerIds);
        }
        if (cmd === 'logsetup')
            return handleLogSetupCommand(interaction, this.store, this.ownerIds, this.logService);
        if (await routeExtraSlashCommand(interaction, this.store, this.ownerIds))
            return;
        if (cmd === 'design')
            return handleDesignCommand(interaction, this.store);
        if (cmd === 'profile')
            return handleProfileCommand(interaction, this.store);
        if (cmd === 'profileadmin')
            return handleProfileAdminCommand(interaction, this.store, this.ownerIds);
        if (cmd === 'stats' || cmd === 'tprofile') {
            await interaction.deferReply();
            const target = interaction.options.getUser('player') ?? interaction.user;
            const [stats, profile, badgeIds] = await Promise.all([
                this.store.getPlayerStats(interaction.guildId, target.id),
                this.store.getProfile(interaction.guildId, target.id),
                this.store.economy.getBadges(interaction.guildId, target.id),
            ]);
            const params = {
                guildId: interaction.guildId, userId: target.id, username: resolveSafeDisplayName(target.displayName || target.globalName, target.username),
                discordAvatarUrl: target.displayAvatarURL({ size: 512 }), botIconUrl: this.getBotAvatarUrl(), stats, profile, badgeIds,
            };
            return void (await interaction.editReply(cmd === 'tprofile' ? buildTournamentProfilePayload(params) : await buildProfileDisplayPayload(params)));
        }
        if (cmd === 'leaderboard')
            return handleLeaderboardCommand(interaction, this.store);
        if (!interaction.deferred && !interaction.replied) {
            try {
                await interaction.deferReply();
            }
            catch (err) {
                this.logger.warn({ err, cmd, channelId: interaction.channelId }, 'Failed to acknowledge interaction before queueing');
                return;
            }
        }
        await this.enqueue(interaction.channelId, () => executeMatchCommand(this, interaction));
    }
    handleButton(interaction) {
        if (interaction.customId.startsWith('blitz_help:'))
            return handleHelpButton(interaction, this.config);
        if (interaction.customId.startsWith('blitz_quest:'))
            return handleQuestTabButton(interaction, this.store);
        if (interaction.customId.startsWith('blitz_rank:'))
            return handleRankButton(interaction, this.store);
        if (interaction.customId.startsWith('blitz_impact:'))
            return handleImpactButton(interaction, this.store);
        if (interaction.customId.startsWith('pen1v1:'))
            return this.penaltyDuels.handleButton(interaction);
        if (interaction.customId.startsWith('arc1v1:'))
            return this.arcadeDuels.handleButton(interaction);
        if (interaction.customId.startsWith('mini1v1:'))
            return this.minigames.handleButton(interaction);
        return handleButtonInteraction(this, interaction);
    }
    handleModalSubmit(interaction) {
        return handleRenameTeamModal(this, interaction);
    }
    handleSelectMenu(interaction) {
        if (interaction.customId.startsWith('blitz_gif:'))
            return handleGifPickerSelect(interaction, this.store, this.ownerIds);
        if (interaction.customId === 'blitz_lb:metric')
            return handleLeaderboardSelect(interaction, this.store);
        if (interaction.customId.startsWith('blitz_profile:tab:'))
            return handleProfileTabSelect(interaction, this.store, this.client);
        if (interaction.customId.startsWith('blitz_impact:'))
            return handleImpactSelectMenu(interaction, this.store);
        if (interaction.customId.startsWith('pen1v1:'))
            return this.penaltyDuels.handleSelectMenu(interaction);
        if (interaction.customId.startsWith('arc1v1:'))
            return this.arcadeDuels.handleSelectMenu(interaction);
        return handleSelectMenuInteraction(this, interaction);
    }
    async handleMessage(message) {
        if (await this.penaltyDuels.handleTextResponse(message))
            return;
        if (await this.arcadeDuels.handleTextResponse(message))
            return;
        await handleImpactMessageReply(message, this.store);
    }
    handleAutocomplete(interaction) {
        return routeAutocomplete(interaction, this.store, this.ownerIds, this.matches.get(interaction.channelId) ?? null);
    }
}
