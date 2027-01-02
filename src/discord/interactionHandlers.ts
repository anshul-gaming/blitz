import { MessageFlags, type ButtonInteraction, type StringSelectMenuInteraction, type TextBasedChannel } from 'discord.js';
import type { AppConfig } from '../config.js';
import { SHOOTOUT_WINDOW_SECONDS } from '../engine/constants.js';
import {
  agreeHalftimeResume, chooseTossOption, getAggregateScores, getBotTurnStepKey, getMatchTurnTimeoutSeconds, pickSetPiecePlayer,
  resumeSecondHalf, selectFreeKickMode, submitCornerInterceptChoice, submitCornerPass, submitDuelChoice,
  submitKickoff, submitSaveAttempt, submitShotChoice, yeetMatch,
} from '../engine/stateMachine.js';
import type { IMatchStore } from '../storage/types.js';
import type { EngineResult, GifEventKey, MatchState, Position, TeamId } from '../types/match.js';
import {
  buildActivePhasePromptAsync, buildFulltimeRawStatsPayload, buildFulltimeSummaryPayload, buildHalftimePayload,
  buildLivescorePayloadAsync, buildShootoutBeginNoticePayload, buildTurnOutcomePayload, handleShootoutAction,
} from './embeds.js';
import { attachGifToPayload, resolveGifFromStore } from './gifHelper.js';
import { buildForfeitNoticePayload, getCrestOverrideUrls, getOptionalImage, getScoreboardCoverUrl } from './imageHelper.js';
import { sendCustomCelebrationMessage } from './celebrationHelper.js';
import { applyPostMatchEconomyAndRewards, hasMatchAdminPower, resolveTurnOutcomeGif, sendPendingHumanPromptIfReady } from './matchPostEffects.js';
import { settleSolo1v1MatchOutcome } from './minigameWagerHelper.js';
import { buildGoalLivescorePayload } from './matchPreGameEmbeds.js';
import { handleRenameTeamButton } from './renameHandlers.js';
import { handleTournamentSetupComponent } from './tournamentCommands.js';
import { stripPeriodBannerLines } from './turnCommentary.js';

export interface ControllerContext {
  matches: Map<string, MatchState>;
  store: IMatchStore;
  config: AppConfig;
  ownerIds?: Set<string>;
  enqueue(channelId: string, work: () => Promise<void>): Promise<void>;
  saveMatchState(match: MatchState): Promise<void>;
  scheduleTimersForMatch(match: MatchState): void;
  persistAndReschedule(match: MatchState): Promise<void>;
  consumePreMatchSnapshots?(matchId: string): Map<string, import('./hallOfFameService.js').PreMatchPlayerSnapshot> | undefined;
  getSendableChannel(channelId: string): Promise<(TextBasedChannel & { send: Function }) | null>;
}

export async function resolveGif(ctx: ControllerContext, guildId: string, key?: GifEventKey): Promise<string | null> {
  return resolveGifFromStore(ctx.store, guildId, key);
}

export async function dispatchPostTransitionEffects(
  ctx: ControllerContext,
  channel: TextBasedChannel & { send: Function },
  match: MatchState,
  res: EngineResult,
  deferSave = false,
): Promise<void> {
  await sendCustomCelebrationMessage(ctx.store, channel, match, res);
  if (res.triggeredGoal) {
    const [goalCover, crestUrls] = await Promise.all([
      getOptionalImage(ctx.store, match.guildId, 'goal_cover'),
      getCrestOverrideUrls(ctx.store, match.guildId),
    ]);
    const goalCard = await buildGoalLivescorePayload(match, res.triggeredGoal, res.events, goalCover, crestUrls);
    const sent = await channel.send(goalCard);
    match.livescoreMessageId = sent.id;
  }

  if (res.triggeredHalftime) {
    match.halfTimeEndsAt = Date.now() + ctx.config.HALFTIME_SECONDS * 1000;
    const resumeUnix = Math.floor(match.halfTimeEndsAt / 1000);
    const [gifUrl, sbCover, crestUrls] = await Promise.all([resolveGif(ctx, match.guildId, 'halftime'), getScoreboardCoverUrl(ctx.store, match), getCrestOverrideUrls(ctx.store, match.guildId)]);
    const htBanner = res.events.filter((e) => e.includes('Half-Time (') || e.includes('Extra Time Break (') || e.includes('Added Time')).join('\n') || res.events.join('\n');
    await channel.send(await buildLivescorePayloadAsync(match, htBanner, sbCover, crestUrls));
    const htMsg = await channel.send(attachGifToPayload(buildHalftimePayload(match, resumeUnix), gifUrl));
    match.activePromptMessageId = htMsg.id;
    await ctx.store.saveActiveMatch(match);
    return;
  }
  if (res.triggeredShootout) {
    const gifUrl = await resolveGif(ctx, match.guildId, 'penalty');
    const agg = getAggregateScores(match);
    const soTitle = agg ? `🥅 **90' Aggregate Tie (${agg[1]}-${agg[2]} Agg • Leg 2: ${match.teams[1].score}-${match.teams[2].score})!**` : `🥅 **120' AET Tie (${match.teams[1].score}-${match.teams[2].score})!**`;
    await channel.send(await buildLivescorePayloadAsync(match, soTitle, await getScoreboardCoverUrl(ctx.store, match)));
    await channel.send(buildShootoutBeginNoticePayload(soTitle, gifUrl));
  }
  if (res.triggeredFulltime) {
    const [gifUrl, ftCover, crestUrls] = await Promise.all([resolveGif(ctx, match.guildId, 'fulltime'), getScoreboardCoverUrl(ctx.store, match), getCrestOverrideUrls(ctx.store, match.guildId)]);
    await channel.send(attachGifToPayload(await buildFulltimeSummaryPayload(match, ftCover, crestUrls), gifUrl));
    const rawPayload = buildFulltimeRawStatsPayload(match);
    if (rawPayload) await channel.send(rawPayload).catch(() => {});
    await applyPostMatchEconomyAndRewards(ctx.store, channel, match, ctx.consumePreMatchSnapshots?.(match.id));
    return;
  }
  if (match.status === 'PENALTY_SHOOTOUT' || match.status === 'IN_PROGRESS') await sendPendingHumanPromptIfReady(ctx, channel, match, deferSave);
}

async function handleInPlaceOrFinalize(
  ctx: ControllerContext,
  interaction: ButtonInteraction | StringSelectMenuInteraction,
  match: MatchState,
  res: EngineResult,
  lockMsg?: string,
): Promise<void> {
  if (!res.phaseChanged && !getBotTurnStepKey(match)) {
    const timeoutUnix = Math.floor(Date.now() / 1000) + getMatchTurnTimeoutSeconds(match, ctx.config.TURN_TIMEOUT_SECONDS);
    const updated = await buildActivePhasePromptAsync(match, timeoutUnix, await getOptionalImage(ctx.store, match.guildId, 'vs_cover'));
    if (updated) await interaction.editReply(updated).catch(() => {});
    if (lockMsg) await interaction.followUp({ content: lockMsg, flags: MessageFlags.Ephemeral });
    await ctx.persistAndReschedule(match);
    return;
  }
  await finalizeComponentTransition(ctx, interaction, match, res);
}

async function finalizeComponentTransition(
  ctx: ControllerContext,
  interaction: ButtonInteraction | StringSelectMenuInteraction,
  match: MatchState,
  res: EngineResult,
): Promise<void> {
  const actionEvents = stripPeriodBannerLines(res.events);
  const hasActionBody = actionEvents.length > 0 || Boolean(res.triggeredGoal) || Boolean(res.shootoutKickResult);
  const gifKey = res.triggeredGoal ? (res.gifEvent ?? 'goal') : res.gifEvent;
  const inlineGif = hasActionBody
    ? resolveTurnOutcomeGif(res, await resolveGif(ctx, match.guildId, gifKey))
    : null;

  const editPayload = hasActionBody
    ? buildTurnOutcomePayload(match, { ...res, events: actionEvents }, inlineGif)
    : { content: res.events.join('\n') || '✅ Resolved.', embeds: [], components: [], files: [] };
  await interaction.editReply(editPayload).catch(() => {});

  const channel = await ctx.getSendableChannel(match.channelId);
  const deferSave = Boolean(channel) && (match.status === 'IN_PROGRESS' || match.status === 'PENALTY_SHOOTOUT');
  if (!deferSave) await ctx.saveMatchState(match);
  try {
    if (channel) await dispatchPostTransitionEffects(ctx, channel, match, res, deferSave);
  } finally {
    if (deferSave) await ctx.saveMatchState(match);
  }
  ctx.scheduleTimersForMatch(match);
}

export async function handleButtonInteraction(
  ctx: ControllerContext,
  interaction: ButtonInteraction,
): Promise<void> {
  const parts = interaction.customId.split(':');
  if (parts[0] !== 'blitz' || parts.length < 3) return;
  const matchId = parts[1]!;
  const action = parts[2]!;
  const arg = parts[3];

  if (action === 'rename_team' && (arg === '1' || arg === '2')) {
    await handleRenameTeamButton(ctx, interaction, matchId, Number(arg) as TeamId);
    return;
  }

  if (!interaction.deferred && !interaction.replied) {
    try {
      await interaction.deferUpdate();
    } catch {
      return;
    }
  }

  await ctx.enqueue(interaction.channelId, async () => {
    const match = ctx.matches.get(interaction.channelId);
    if (!match || match.id !== matchId) {
      await interaction.followUp({ content: '⌛ Expired prompt.', flags: MessageFlags.Ephemeral });
      return;
    }

    if (action === 'tourn_casual') {
      return handleTournamentSetupComponent(ctx, interaction, match, 'tourn_casual');
    }

    if (action === 'yeet_no' || action === 'yeet_yes') {
      const isAdmin = await hasMatchAdminPower(interaction.guildId!, interaction.user.id, interaction.memberPermissions, ctx.store, ctx.ownerIds);
      const isSoloPart = Boolean(match.solo1v1 && (interaction.user.id === match.solo1v1.player1Id || interaction.user.id === match.solo1v1.player2Id));
      if (action === 'yeet_no') {
        if (interaction.user.id !== match.hostId && !isAdmin && !isSoloPart) return void interaction.followUp({ content: '❌ Host/Admin only.', flags: MessageFlags.Ephemeral });
        return void interaction.editReply({ content: '✅ Match continues.', embeds: [], components: [] });
      }
      const soloOutcome: 'p1' | 'p2' | 'draw' | 'refund' | undefined = match.solo1v1
        ? (match.turn === 0 ? 'refund' : isAdmin ? 'draw' : (interaction.user.id === match.solo1v1.player1Id ? 'p2' : 'p1'))
        : undefined;
      const res = yeetMatch(match, interaction.user.id, isAdmin || isSoloPart);
      if (!res.ok) return void interaction.followUp({ content: `❌ ${res.error}`, flags: MessageFlags.Ephemeral });
      const wagerLine = match.solo1v1 ? await settleSolo1v1MatchOutcome(ctx.store, match, soloOutcome) : undefined;
      await interaction.editReply({ content: '💥 Match yeeted.', embeds: [], components: [] });
      await ctx.persistAndReschedule(match);
      const notice = await buildForfeitNoticePayload(ctx.store, match.guildId, `💥 Match cancelled.${wagerLine ? `\n${wagerLine}` : ''}`);
      const ch = await ctx.getSendableChannel(match.channelId);
      return void (await (ch ? ch.send(notice) : interaction.followUp(notice)));
    }

    if (action === 'toss_centre' || action === 'toss_side') {
      const res = chooseTossOption(match, interaction.user.id, action === 'toss_centre' ? 'CENTRE' : 'SIDE', Boolean(ctx.ownerIds?.has(interaction.user.id)));
      if (!res.ok) return void interaction.followUp({ content: `❌ ${res.error}`, flags: MessageFlags.Ephemeral });
      await interaction.editReply({ content: res.events.join('\n'), embeds: [], components: [] });
      return void (await ctx.persistAndReschedule(match));
    }
    if (action === 'ht_agree') {
      const res = agreeHalftimeResume(match, interaction.user.id);
      if (!res.ok) return void interaction.followUp({ content: `❌ ${res.error}`, flags: MessageFlags.Ephemeral });
      if (!res.phaseChanged) {
        const endsAt = match.halfTimeEndsAt ?? Date.now() + ctx.config.HALFTIME_SECONDS * 1000;
        await interaction.editReply(buildHalftimePayload(match, Math.floor(endsAt / 1000))).catch(() => {});
        await interaction.followUp({ content: res.events.join('\n'), flags: MessageFlags.Ephemeral });
        return void (await ctx.persistAndReschedule(match));
      }
      return finalizeComponentTransition(ctx, interaction, match, res);
    }
    if (action === 'halftime_resume') {
      if (interaction.user.id !== match.hostId && !ctx.ownerIds?.has(interaction.user.id)) return void interaction.followUp({ content: '❌ Host only.', flags: MessageFlags.Ephemeral });
      const res = resumeSecondHalf(match);
      return res.ok ? finalizeComponentTransition(ctx, interaction, match, res) : void interaction.followUp({ content: `❌ ${res.error}`, flags: MessageFlags.Ephemeral });
    }
    if (action === 'kickoff_mid' || action === 'kickoff_def') {
      const res = submitKickoff(match, interaction.user.id, action === 'kickoff_mid' ? 'PASS_TO_MID' : 'PASS_TO_DEF');
      return res.ok ? finalizeComponentTransition(ctx, interaction, match, res) : void interaction.followUp({ content: `❌ ${res.error}`, flags: MessageFlags.Ephemeral });
    }

    if (action.startsWith('so_')) {
      return handleShootoutAction(ctx, interaction, match, action, arg, (soRes) => finalizeComponentTransition(ctx, interaction, match, soRes));
    }

    if (action === 'duel_tackle') {
      const res = submitDuelChoice(match, interaction.user.id, 'FACING', 'TACKLE');
      if (!res.ok) return void interaction.followUp({ content: `❌ ${res.error}`, flags: MessageFlags.Ephemeral });
      return handleInPlaceOrFinalize(ctx, interaction, match, res, '✅ Locked in Tackle.');
    }

    if (action === 'setpiece_pick' && arg) {
      const res = pickSetPiecePlayer(match, interaction.user.id, arg as Position);
      if (!res.ok) return void interaction.followUp({ content: `❌ ${res.error}`, flags: MessageFlags.Ephemeral });
      return finalizeComponentTransition(ctx, interaction, match, res);
    }
  });
}

export async function handleSelectMenuInteraction(
  ctx: ControllerContext,
  interaction: StringSelectMenuInteraction,
): Promise<void> {
  const parts = interaction.customId.split(':');
  if (parts[0] !== 'blitz' || parts.length < 3) return;
  const matchId = parts[1]!;
  const action = parts[2]!;
  const value = interaction.values[0];
  if (!value) return;

  if (!interaction.deferred && !interaction.replied) {
    try {
      await interaction.deferUpdate();
    } catch {
      return;
    }
  }

  await ctx.enqueue(interaction.channelId, async () => {
    const match = ctx.matches.get(interaction.channelId);
    if (!match || match.id !== matchId) {
      await interaction.followUp({ content: '⌛ Expired prompt.', flags: MessageFlags.Ephemeral });
      return;
    }

    if (action === 'tourn_pick') {
      return handleTournamentSetupComponent(ctx, interaction, match, 'tourn_pick', value);
    }

    if (action.startsWith('so_')) {
      await handleShootoutAction(ctx, interaction, match, action, value, (soRes) =>
        finalizeComponentTransition(ctx, interaction, match, soRes),
      );
      return;
    }
    const actions: Record<string, () => EngineResult> = {
      duel_pos: () => submitDuelChoice(match, interaction.user.id, 'POSSESSION', value),
      duel_fac: () => submitDuelChoice(match, interaction.user.id, 'FACING', interaction.values.length > 1 ? interaction.values : value),
      shoot: () => submitShotChoice(match, interaction.user.id, value),
      save: () => submitSaveAttempt(match, interaction.user.id, value),
      corner_pass: () => submitCornerPass(match, interaction.user.id, value),
      corner_intercept: () => submitCornerInterceptChoice(match, interaction.user.id, value),
      fk_mode: () => selectFreeKickMode(match, interaction.user.id, value as 'DIRECT' | 'INDIRECT'),
      setpiece_pick: () => pickSetPiecePlayer(match, interaction.user.id, value as Position),
    };
    const handler = actions[action];
    if (!handler) return;
    const res = handler();

    if (!res.ok) {
      await interaction.followUp({ content: `❌ ${res.error}`, flags: MessageFlags.Ephemeral });
      return;
    }

    if (action === 'corner_intercept' && !res.phaseChanged) {
      return finalizeComponentTransition(ctx, interaction, match, res);
    }

    const lockMsg = action === 'duel_pos' || action === 'duel_fac' ? '✅ Locked in.' : undefined;
    await handleInPlaceOrFinalize(ctx, interaction, match, res, lockMsg);
  });
}
