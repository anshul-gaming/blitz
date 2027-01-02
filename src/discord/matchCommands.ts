import crypto from 'node:crypto';
import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import {
  canShowLivescore, createMatch, getRequiredPlayerCount, joinMatch, leaveMatch,
  maybeAutoPickBotToss, performToss, setFormation5v5, startMatch, type UserIdentity,
} from '../engine/stateMachine.js';
import { findPlayerSlot } from '../engine/matchUtils.js';
import { DEFAULT_GIF_URLS } from '../engine/defaultGifs.js';
import type { TeamSize } from '../types/fiveVfive.js';
import type { GameMode, MatchType } from '../types/match.js';
import {
  buildJoinNoticeText, buildLeaveNoticeText, buildLineupPayload, buildLivescorePayloadAsync,
  buildStartPingsText, buildTossChoicePayload, buildYeetConfirmPayload,
} from './embeds.js';
import { resolveSafeDisplayName } from '../renderers/avatarCache.js';
import { attachGifToPayload, resolveGifFromStore } from './gifHelper.js';
import { getCrestOverrideUrls, getOptionalImage, getScoreboardCoverUrl, resolveLobbyImageKey } from './imageHelper.js';
import { dispatchPostTransitionEffects, type ControllerContext } from './interactionHandlers.js';
import { checkLockAccess } from './lockCommands.js';
import { hasMatchAdminPower, sendStartVenueAndKickoffGraphics } from './matchPostEffects.js';
import { buildMatchCreatedPayloadAsync, buildRatingsBreakdownPayloads, buildTimeLeftPayload } from './matchPreGameEmbeds.js';
import { handleTeamMatchCommand } from './teamMatchCommands.js';
import { buildPendingTournamentPromptPayload } from './tournamentCommands.js';

export function toUserIdentity(user: {
  id: string; username: string; displayName?: string; globalName?: string | null; displayAvatarURL?: () => string;
}): UserIdentity {
  const cleanName = resolveSafeDisplayName(user.displayName || user.globalName, user.username);
  return {
    id: user.id,
    username: user.username,
    displayName: cleanName,
    avatarUrl: typeof user.displayAvatarURL === 'function' ? user.displayAvatarURL() : undefined,
  };
}

async function replyEphemeralError(interaction: ChatInputCommandInteraction, message: string): Promise<void> {
  if (interaction.deferred) {
    await interaction.deleteReply().catch(() => {});
    await interaction.followUp({ content: message, flags: MessageFlags.Ephemeral }).catch(() => {});
    return;
  }
  await interaction.reply({ content: message, flags: MessageFlags.Ephemeral }).catch(() => {});
}

async function replySuccess(interaction: ChatInputCommandInteraction, payload: Record<string, unknown>): Promise<{ id?: string } | null> {
  if (interaction.deferred || interaction.replied) {
    return interaction.editReply(payload as never).catch(() => null);
  }
  await interaction.reply(payload as never);
  return null;
}

export async function executeMatchCommand(
  ctx: ControllerContext,
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  if (!interaction.deferred && !interaction.replied) {
    try {
      await interaction.deferReply();
    } catch {
      return;
    }
  }

  const channelId = interaction.channelId;
  const guildId = interaction.guildId!;
  const cmd = interaction.commandName;
  const existing = ctx.matches.get(channelId);

  if (cmd === 'create') {
    const ext = ctx as unknown as {
      penaltyDuels?: { activeDuels: Map<string, unknown> };
      arcadeDuels?: { activeDuels: Map<string, unknown> };
      minigames?: { hasPendingChallenge(ch: string): boolean };
    };
    const busyDuel = ext.penaltyDuels?.activeDuels.has(channelId) || ext.arcadeDuels?.activeDuels.has(channelId) || ext.minigames?.hasPendingChallenge(channelId);
    if (existing || busyDuel) {
      await replyEphemeralError(
        interaction,
        existing
          ? `A match is already active in <#${channelId}>. Use \`/yeet\` here first, or start a match in another channel.`
          : `A 1v1 minigame is active in <#${channelId}>. Use \`/yeet\` here first or pick another channel.`,
      );
      return;
    }
    const rawMode = interaction.options.getString('mode');
    const rawSize = interaction.options.getString('size');
    const rawType = interaction.options.getString('type');
    const mode: GameMode = rawMode === 'Knockout' ? 'Knockout' : 'Classic';
    const teamSize: TeamSize = rawSize === '5v5' ? '5v5' : '3v3';
    const matchType: MatchType = rawType === 'Tournament' ? 'Tournament' : 'Casual';
    if (teamSize === '5v5') {
      const lock = await checkLockAccess(ctx.store, guildId, '5v5');
      if (!lock.allowed) return replyEphemeralError(interaction, lock.reason!);
    }
    const channelName =
      interaction.channel && 'name' in interaction.channel && typeof interaction.channel.name === 'string'
        ? interaction.channel.name
        : undefined;
    const match = createMatch({
      id: crypto.randomUUID().slice(0, 8),
      guildId,
      channelId,
      channelName,
      hostId: interaction.user.id,
      mode,
      matchType,
      tournamentKind: matchType === 'Tournament' ? 'pending' : undefined,
      teamSize,
      design: 'modern',
    });
    joinMatch(match, toUserIdentity(interaction.user));
    ctx.matches.set(channelId, match);
    try {
      await ctx.store.saveActiveMatch(match);
      ctx.scheduleTimersForMatch(match);
    } catch (err) {
      ctx.matches.delete(channelId);
      throw err;
    }
    const botIcon = interaction.client?.user?.displayAvatarURL?.({ size: 256 });
    const [lobbyImg, tournaments, crestUrls] = await Promise.all([
      getOptionalImage(ctx.store, guildId, resolveLobbyImageKey(match.mode, match.matchType)),
      match.tournamentKind === 'pending' ? ctx.store.listTournaments(guildId) : Promise.resolve([]),
      getCrestOverrideUrls(ctx.store, guildId),
    ]);
    await replySuccess(interaction, await buildMatchCreatedPayloadAsync(match, botIcon, lobbyImg, tournaments, crestUrls));
    return;
  }

  if (!existing) {
    if (cmd === 'yeet') {
      const ext = ctx as unknown as {
        penaltyDuels?: { activeDuels: Map<string, unknown>; handleYeetCommand: (i: ChatInputCommandInteraction) => Promise<void> };
        arcadeDuels?: { activeDuels: Map<string, unknown>; handleYeetCommand: (i: ChatInputCommandInteraction) => Promise<void> };
        minigames?: { handleYeetPending: (i: ChatInputCommandInteraction) => Promise<boolean> };
      };
      if (ext.penaltyDuels?.activeDuels.has(channelId)) return void (await ext.penaltyDuels.handleYeetCommand(interaction));
      if (ext.arcadeDuels?.activeDuels.has(channelId)) return void (await ext.arcadeDuels.handleYeetCommand(interaction));
      if (await ext.minigames?.handleYeetPending(interaction)) return;
    }
    await replyEphemeralError(interaction, 'No active match in this channel. Run `/create mode:Classic`.');
    return;
  }

  if (cmd === 'join') {
    if (existing.solo1v1) return replyEphemeralError(interaction, '❌ Cannot join a locked **1v1 Full Match**.');
    const res = joinMatch(existing, toUserIdentity(interaction.user));
    if (!res.ok) return replyEphemeralError(interaction, `❌ ${res.error}`);
    const joinedSlot = findPlayerSlot(existing, interaction.user.id);
    const notice = joinedSlot ? buildJoinNoticeText(existing, joinedSlot) : res.events.join('\n');
    await replySuccess(interaction, { content: notice });
    try {
      if (res.triggeredLivescore && canShowLivescore(existing)) {
        const ch = await ctx.getSendableChannel(channelId);
        const [sbCover, crestUrls] = await Promise.all([
          getScoreboardCoverUrl(ctx.store, existing),
          getCrestOverrideUrls(ctx.store, guildId),
        ]);
        const payload = await buildLivescorePayloadAsync(existing, undefined, sbCover, crestUrls);
        const sent = ch
          ? await ch.send(payload).catch(() => null)
          : await interaction.followUp(payload as never).catch(() => null);
        if (sent && 'id' in sent) existing.livescoreMessageId = sent.id;
      }
    } finally {
      await ctx.persistAndReschedule(existing);
    }
    return;
  }

  if (cmd === 'leave') {
    if (existing.solo1v1) return replyEphemeralError(interaction, '❌ Cannot leave a locked **1v1 Full Match** (use `/yeet` to forfeit/cancel).');
    const res = leaveMatch(existing, interaction.user.id);
    if (!res.ok) return replyEphemeralError(interaction, `❌ ${res.error}`);
    await ctx.persistAndReschedule(existing);
    await replySuccess(interaction, { content: buildLeaveNoticeText(existing, interaction.user.id) });
    return;
  }

  if (cmd === 'lineup') {
    const lobbyImg = await getOptionalImage(ctx.store, guildId, resolveLobbyImageKey(existing.mode, existing.matchType));
    await replySuccess(interaction, buildLineupPayload(existing, lobbyImg));
    return;
  }

  if (cmd === 'tl') {
    await replySuccess(interaction, buildTimeLeftPayload(existing));
    return;
  }

  if (cmd === 'ratings') {
    const target = interaction.options.getUser('player')?.id;
    const payload = await buildRatingsBreakdownPayloads(existing, target);
    if (!payload) return replyEphemeralError(interaction, 'No player stats recorded yet.');
    await replySuccess(interaction, payload);
    return;
  }

  if (cmd === 'formation') {
    if (existing.solo1v1) return replyEphemeralError(interaction, '❌ Formations only apply in 5v5 matches.');
    const shape = interaction.options.getString('shape', true) as '2-1-2' | '2-2-1';
    const isOwner = Boolean(ctx.ownerIds?.has(interaction.user.id));
    const res = setFormation5v5(existing, interaction.user.id, shape, isOwner);
    if (!res.ok) return replyEphemeralError(interaction, `❌ ${res.error}`);
    await ctx.persistAndReschedule(existing);
    await replySuccess(interaction, { content: res.events.join('\n') });
    return;
  }

  if (cmd === 'livescore') {
    if (!canShowLivescore(existing)) {
      return replyEphemeralError(interaction, `⏳ Waiting for ${getRequiredPlayerCount(existing)} players.`);
    }
    const [sbCover, crestUrls] = await Promise.all([
      getScoreboardCoverUrl(ctx.store, existing),
      getCrestOverrideUrls(ctx.store, guildId),
    ]);
    const reply = await replySuccess(interaction, await buildLivescorePayloadAsync(existing, undefined, sbCover, crestUrls));
    if (reply?.id) {
      existing.livescoreMessageId = reply.id;
      await ctx.store.saveActiveMatch(existing);
    }
    return;
  }

  if (await handleTeamMatchCommand(ctx, interaction, existing, { replyEphemeralError, replySuccess, toUserIdentity })) {
    return;
  }

  if (cmd === 'yeet') {
    const isAdmin = await hasMatchAdminPower(guildId, interaction.user.id, interaction.memberPermissions, ctx.store, ctx.ownerIds);
    const isSoloPart = Boolean(existing.solo1v1 && (interaction.user.id === existing.solo1v1.player1Id || interaction.user.id === existing.solo1v1.player2Id));
    if (interaction.user.id !== existing.hostId && !isAdmin && !isSoloPart) {
      return replyEphemeralError(interaction, '❌ Host/Admin only.');
    }
    await replySuccess(interaction, buildYeetConfirmPayload(existing));
    return;
  }

  if (cmd === 'toss') {
    const isOwner = Boolean(ctx.ownerIds?.has(interaction.user.id));
    const gifUrl = (await resolveGifFromStore(ctx.store, guildId, 'toss')) ?? DEFAULT_GIF_URLS.toss;
    const unstuckBotPick = maybeAutoPickBotToss(existing);
    if (unstuckBotPick) {
      await ctx.persistAndReschedule(existing);
      const koTeam = existing.toss.firstHalfKickoffTeam!;
      await replySuccess(interaction, attachGifToPayload({ content: `🤖 ${unstuckBotPick.events[0]}\n⚽ **${existing.teams[koTeam].name}** kicks off 1st Half — Host can run \`/start\`!` }, gifUrl));
      return;
    }
    const res = performToss(existing, interaction.user.id, Math.random, isOwner);
    if (!res.ok) {
      if (existing.tournamentKind === 'pending') {
        await replySuccess(interaction, await buildPendingTournamentPromptPayload(ctx.store, guildId, existing, 'before `/toss`'));
        return;
      }
      return replyEphemeralError(interaction, `❌ ${res.error}`);
    }
    const botPick = maybeAutoPickBotToss(existing);
    await ctx.persistAndReschedule(existing);
    if (botPick) {
      const koTeam = existing.toss.firstHalfKickoffTeam!;
      const msg = `${res.events[0]}\n🤖 ${botPick.events[0]}\n⚽ **${existing.teams[koTeam].name}** kicks off 1st Half — Host can run \`/start\`!`;
      await replySuccess(interaction, attachGifToPayload({ content: msg }, gifUrl));
      return;
    }
    await replySuccess(interaction, attachGifToPayload(buildTossChoicePayload(existing), gifUrl));
    return;
  }

  if (cmd === 'start') {
    const isOwner = Boolean(ctx.ownerIds?.has(interaction.user.id));
    const res = startMatch(existing, interaction.user.id, Date.now(), isOwner);
    if (!res.ok) {
      if (existing.tournamentKind === 'pending') {
        await replySuccess(interaction, await buildPendingTournamentPromptPayload(ctx.store, guildId, existing, 'before `/start`'));
        return;
      }
      return replyEphemeralError(interaction, `❌ ${res.error}`);
    }
    await replySuccess(interaction, { content: `${buildStartPingsText(existing)}\n\n📣 **Match Started!**` });
    const ch = await ctx.getSendableChannel(channelId);
    try {
      if (ch) {
        await sendStartVenueAndKickoffGraphics(ch, existing, ctx.store);
        await dispatchPostTransitionEffects(ctx, ch, existing, res, true);
      }
    } finally {
      await ctx.persistAndReschedule(existing);
    }
  }
}
