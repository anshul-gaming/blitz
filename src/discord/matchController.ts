import { MessageFlags, type AutocompleteInteraction, type ButtonInteraction, type ChatInputCommandInteraction, type Client, type Message, type ModalSubmitInteraction, type StringSelectMenuInteraction, type TextBasedChannel } from 'discord.js';
import type { Logger } from 'pino';
import type { AppConfig } from '../config.js';
import { canShowLivescore, forceResolveActivePhaseTimeout, forceResolveShootoutTimeout, maybeAutoPickBotToss, resumeSecondHalf, yeetMatch } from '../engine/stateMachine.js';
import type { IMatchStore } from '../storage/types.js';
import type { MatchState } from '../types/match.js';
import { handleGifCommand, handleGifPickerSelect } from './adminCommands.js';
import { handleBotAdminCommand } from './botAdminCommands.js';
import { runBotAutoStep } from './botAutoPlay.js';
import { handleDesignCommand } from './designCommands.js';
import { handleHelpButton, handleHelpCommand } from './helpCommands.js';
import { routeAutocomplete, routeExtraSlashCommand } from './extraCommandRouter.js';
import { capturePreMatchSnapshots, type PreMatchPlayerSnapshot } from './hallOfFameService.js';
import { handleImpactButton, handleImpactMessageReply, handleImpactSelectMenu } from './matchImpactService.js';
import { ArcadeDuelController } from './arcadeDuelController.js';
import { PenaltyDuelController } from './penaltyDuelController.js';
import { MinigameCoordinator } from './minigameCommands.js';
import { handleProfileTabSelect } from './minigameProfileEmbeds.js';
import { handleLeaderboardCommand, handleLeaderboardSelect } from './leaderboardCommands.js';
import { logAuditEvent, logMatchSummary } from './botLogBus.js';
import type { BotLogService } from './botLogService.js';
import { handleLogSetupCommand } from './logAdminCommands.js';
import { safeDefer } from './interactionReply.js';
import { handleLfmCommand } from './lfmCommands.js';
import { handleRenameTeamModal } from './renameHandlers.js';
import { resolveOwnerIds } from './gifHelper.js';
import { buildForfeitNoticePayload } from './imageHelper.js';
import { dispatchPostTransitionEffects, handleButtonInteraction, handleSelectMenuInteraction, type ControllerContext } from './interactionHandlers.js';
import { executeMatchCommand } from './matchCommands.js';
import { handleFillBotsCommand, sendTurnOutcomeToChannel } from './matchPostEffects.js';
import { MatchTimerManager, getPendingTurnUserIds } from './matchTimers.js';
import { handleRankButton } from './rankCommands.js';
import { handleTwoLegCommand } from './twoLegCommands.js';
import { resolveSafeDisplayName } from '../renderers/avatarCache.js';
import { handleProfileAdminCommand, handleProfileCommand } from './profileCommands.js';
import { buildProfileDisplayPayload, buildTournamentProfilePayload } from './profileEmbeds.js';
import { handleQuestTabButton } from './questCommands.js';

export class MatchController implements ControllerContext {
  readonly matches = new Map<string, MatchState>();
  private readonly channelQueues = new Map<string, Promise<void>>();
  private readonly preFinishSnapshots = new Map<string, Map<string, PreMatchPlayerSnapshot>>();
  private readonly timerMgr: MatchTimerManager;
  readonly penaltyDuels: PenaltyDuelController;
  readonly arcadeDuels: ArcadeDuelController;
  readonly minigames: MinigameCoordinator;
  ownerIds = new Set<string>();
  logService: BotLogService | null = null;

  constructor(private readonly client: Client, readonly store: IMatchStore, readonly config: AppConfig, private readonly logger: Logger) {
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

  refreshOwnerIds(): void {
    this.ownerIds = resolveOwnerIds(this.config, this.client);
    this.logger.info({ owners: [...this.ownerIds] }, 'Resolved bot owner IDs');
  }

  getBotAvatarUrl(): string | undefined {
    return this.client.user?.displayAvatarURL?.({ size: 256 });
  }

  async restoreMatches(): Promise<void> {
    const saved = await this.store.loadAllActiveMatches();
    for (const m of saved) {
      if (m.status === 'FINISHED' || m.status === 'YEETED') {
        await this.store.deleteActiveMatch(m.channelId);
        continue;
      }
      if (maybeAutoPickBotToss(m)) await this.store.saveActiveMatch(m);
      this.matches.set(m.channelId, m);
      this.scheduleTimersForMatch(m);
    }
    if (saved.length > 0) this.logger.info({ restored: this.matches.size }, 'Restored active matches');
  }

  enqueue(channelId: string, work: () => Promise<void>): Promise<void> {
    const prev = this.channelQueues.get(channelId) ?? Promise.resolve();
    const next = prev
      .then(work)
      .catch((err) => {
        this.logger.error({ err, channelId }, 'Match queue failed');
        logAuditEvent('command-error-logs', 'Match Queue Error', 0xef4444, [
          `**Channel:** <#${channelId}> (\`${channelId}\`)`,
          `\`\`\`\n${String((err as Error)?.stack ?? err).slice(0, 900)}\n\`\`\``,
        ]);
      })
      .finally(() => { if (this.channelQueues.get(channelId) === next) this.channelQueues.delete(channelId); });
    this.channelQueues.set(channelId, next);
    return next;
  }

  scheduleTimersForMatch(match: MatchState): void {
    this.timerMgr.schedule(match);
  }

  clearAllTimers(): void { this.timerMgr.clearAll(); this.penaltyDuels.clearAllTimers(); this.arcadeDuels.clearAllTimers(); this.minigames.clearAllTimers(); }

  private async handleTurnWarning(channelId: string, matchId: string, expectedTurn: number, expectedSub: string | null, remainingSec: number): Promise<void> {
    const match = this.matches.get(channelId);
    if (!match || match.id !== matchId || match.turn !== expectedTurn) return;
    const curSub = match.status === 'PENALTY_SHOOTOUT' ? (match.shootout?.stage ?? null) : match.subPhase;
    if ((match.status !== 'IN_PROGRESS' && match.status !== 'PENALTY_SHOOTOUT') || curSub !== expectedSub) return;
    const pendingIds = getPendingTurnUserIds(match);
    if (pendingIds.length === 0) return;
    const channel = await this.getSendableChannel(channelId);
    if (channel) await channel.send({ content: `⏰ ${pendingIds.map((id) => `<@${id}>`).join(' ')} **${remainingSec}s left** before auto-turn / possession forfeit!` }).catch(() => {});
  }

  private async handleLobbyInactivityWarning(channelId: string, matchId: string): Promise<void> {
    const match = this.matches.get(channelId);
    if (!match || match.id !== matchId || (match.status !== 'LOBBY' && match.status !== 'READY')) return;
    match.lobbyWarnedAt = Date.now();
    await this.store.saveActiveMatch(match);
    const channel = await this.getSendableChannel(channelId);
    if (channel) {
      await channel.send({ content: `⚠️ <@${match.hostId}> **Lobby will close in 3 minutes due to inactivity.**` }).catch(() => {});
    }
    this.scheduleTimersForMatch(match);
  }

  private async handleLobbyTimeout(channelId: string, matchId: string): Promise<void> {
    const match = this.matches.get(channelId);
    if (!match || match.id !== matchId || (match.status !== 'LOBBY' && match.status !== 'READY')) return;
    yeetMatch(match, match.hostId, true);
    await this.saveMatchState(match);
    const channel = await this.getSendableChannel(channelId);
    if (channel) {
      await channel.send(await buildForfeitNoticePayload(this.store, match.guildId, '⌛ **Lobby Deleted:** closed automatically after 16 minutes of inactivity.')).catch(() => {});
    }
  }

  async getSendableChannel(channelId: string): Promise<(TextBasedChannel & { send: Function }) | null> {
    const cached =
      this.client.channels.cache.get(channelId) ?? (await this.client.channels.fetch(channelId).catch(() => null));
    if (!cached || !cached.isTextBased() || !('send' in cached)) return null;
    return cached as TextBasedChannel & { send: Function };
  }

  private async finishTimerTransition(channelId: string, match: MatchState, res: ReturnType<typeof forceResolveActivePhaseTimeout>, showOutcome: boolean): Promise<void> {
    await this.saveMatchState(match);
    const channel = await this.getSendableChannel(channelId);
    if (channel) {
      if (showOutcome) await sendTurnOutcomeToChannel(this.store, channel, match, res, true);
      else if (!res.triggeredFulltime) await channel.send({ content: res.events.join('\n') });
      await dispatchPostTransitionEffects(this, channel, match, res);
    }
    this.scheduleTimersForMatch(match);
  }

  private async handlePhaseTimeout(channelId: string, matchId: string): Promise<void> {
    const match = this.matches.get(channelId);
    if (!match || match.id !== matchId || match.status !== 'IN_PROGRESS') return;
    const res = forceResolveActivePhaseTimeout(match);
    if (res.ok) await this.finishTimerTransition(channelId, match, res, true);
  }

  private async handleHalftimeExpiry(channelId: string, matchId: string): Promise<void> {
    const match = this.matches.get(channelId);
    if (!match || match.id !== matchId || match.status !== 'HALFTIME') return;
    const res = resumeSecondHalf(match);
    if (res.ok) await this.finishTimerTransition(channelId, match, res, true);
  }

  private async handleShootoutTimeout(channelId: string, matchId: string): Promise<void> {
    const match = this.matches.get(channelId);
    if (!match || match.id !== matchId || match.status !== 'PENALTY_SHOOTOUT') return;
    const res = forceResolveShootoutTimeout(match);
    if (res.ok) await this.finishTimerTransition(channelId, match, res, Boolean(res.shootoutKickResult));
  }

  consumePreMatchSnapshots(matchId: string): Map<string, PreMatchPlayerSnapshot> | undefined {
    const snap = this.preFinishSnapshots.get(matchId);
    if (snap) this.preFinishSnapshots.delete(matchId);
    return snap;
  }

  async saveMatchState(match: MatchState): Promise<void> {
    this.timerMgr.clearTimer(match.channelId);
    if (match.status === 'FINISHED') {
      const snaps = await capturePreMatchSnapshots(this.store, match).catch(() => new Map());
      if (snaps.size > 0) {
        if (this.preFinishSnapshots.size > 100) this.preFinishSnapshots.clear();
        this.preFinishSnapshots.set(match.id, snaps);
      }
      await this.store.recordCompletedMatch(match);
      this.matches.delete(match.channelId);
      logMatchSummary(match, 'ENDED', this.client.guilds.cache.get(match.guildId)?.name);
    } else if (match.status === 'YEETED') {
      await this.store.deleteActiveMatch(match.channelId);
      this.matches.delete(match.channelId);
      logMatchSummary(match, 'YEETED', this.client.guilds.cache.get(match.guildId)?.name, match.hostId);
    } else {
      await this.store.saveActiveMatch(match);
    }
  }

  async persistAndReschedule(match: MatchState): Promise<void> {
    await this.saveMatchState(match);
    this.scheduleTimersForMatch(match);
  }

  async handleSlashCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.guildId) {
      await interaction.reply({ content: 'Server channels only.', flags: MessageFlags.Ephemeral });
      return;
    }
    const cmd = interaction.commandName;
    if (cmd === 'help') return handleHelpCommand(interaction, this.config);
    if (!this.ownerIds.has(interaction.user.id)) {
      if (await this.store.economy.isBlacklisted(interaction.guildId, interaction.user.id)) {
        await interaction.reply({ content: '🚫 You are globally blacklisted from Blitz Football.', flags: MessageFlags.Ephemeral });
        return;
      }
    }
    if (cmd === 'gif') return handleGifCommand(interaction, this.store, this.ownerIds);
    if (cmd === 'penalty') return this.penaltyDuels.handleSlashCommand(interaction);
    if (cmd === 'minigame') return this.minigames.handleSlashCommand(interaction);
    if (cmd === 'lfm' || cmd === 'lfmadmin') return handleLfmCommand(this, interaction);
    if (cmd === 'twoleg') {
      if (interaction.options.getSubcommand(false) !== 'status') await safeDefer(interaction);
      return this.enqueue(interaction.channelId, () => handleTwoLegCommand(this, interaction));
    }
    if (cmd === 'botadmin') {
      return interaction.options.getSubcommand() === 'fillbots' ? handleFillBotsCommand(this, interaction) : handleBotAdminCommand(interaction, this.store, this.ownerIds);
    }
    if (cmd === 'logsetup') return handleLogSetupCommand(interaction, this.store, this.ownerIds, this.logService);
    if (await routeExtraSlashCommand(interaction, this.store, this.ownerIds)) return;
    if (cmd === 'design') return handleDesignCommand(interaction, this.store);
    if (cmd === 'profile') return handleProfileCommand(interaction, this.store);
    if (cmd === 'profileadmin') return handleProfileAdminCommand(interaction, this.store, this.ownerIds);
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
    if (cmd === 'leaderboard') return handleLeaderboardCommand(interaction, this.store);
    if (!interaction.deferred && !interaction.replied) {
      try { await interaction.deferReply(); } catch (err) { this.logger.warn({ err, cmd, channelId: interaction.channelId }, 'Failed to acknowledge interaction before queueing'); return; }
    }
    await this.enqueue(interaction.channelId, () => executeMatchCommand(this, interaction));
  }

  handleButton(interaction: ButtonInteraction): Promise<void> {
    if (interaction.customId.startsWith('blitz_help:')) return handleHelpButton(interaction, this.config);
    if (interaction.customId.startsWith('blitz_quest:')) return handleQuestTabButton(interaction, this.store);
    if (interaction.customId.startsWith('blitz_rank:')) return handleRankButton(interaction, this.store);
    if (interaction.customId.startsWith('blitz_impact:')) return handleImpactButton(interaction, this.store);
    if (interaction.customId.startsWith('pen1v1:')) return this.penaltyDuels.handleButton(interaction);
    if (interaction.customId.startsWith('arc1v1:')) return this.arcadeDuels.handleButton(interaction);
    if (interaction.customId.startsWith('mini1v1:')) return this.minigames.handleButton(interaction);
    return handleButtonInteraction(this, interaction);
  }
  handleModalSubmit(interaction: ModalSubmitInteraction): Promise<void> {
    return handleRenameTeamModal(this, interaction);
  }
  handleSelectMenu(interaction: StringSelectMenuInteraction): Promise<void> {
    if (interaction.customId.startsWith('blitz_gif:')) return handleGifPickerSelect(interaction, this.store, this.ownerIds);
    if (interaction.customId === 'blitz_lb:metric') return handleLeaderboardSelect(interaction, this.store);
    if (interaction.customId.startsWith('blitz_profile:tab:')) return handleProfileTabSelect(interaction, this.store, this.client);
    if (interaction.customId.startsWith('blitz_impact:')) return handleImpactSelectMenu(interaction, this.store);
    if (interaction.customId.startsWith('pen1v1:')) return this.penaltyDuels.handleSelectMenu(interaction);
    if (interaction.customId.startsWith('arc1v1:')) return this.arcadeDuels.handleSelectMenu(interaction);
    return handleSelectMenuInteraction(this, interaction);
  }
  async handleMessage(message: Message): Promise<void> {
    if (await this.penaltyDuels.handleTextResponse(message)) return;
    if (await this.arcadeDuels.handleTextResponse(message)) return;
    await handleImpactMessageReply(message, this.store);
  }
  handleAutocomplete(interaction: AutocompleteInteraction): Promise<void> {
    return routeAutocomplete(interaction, this.store, this.ownerIds, this.matches.get(interaction.channelId) ?? null);
  }
}
