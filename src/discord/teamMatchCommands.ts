import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { SHOOTOUT_WINDOW_SECONDS } from '../engine/constants.js';
import {
  changeCaptain, changeHost, changeTeamName, confirmSubstitution, getMatchTurnTimeoutSeconds, kickPlayer, requestSubstitution, swapPlayers, type UserIdentity,
} from '../engine/stateMachine.js';
import type { MatchState, Position, SlotNumber, TeamId } from '../types/match.js';
import {
  buildActivePhasePromptAsync,
  buildCaptainChangeNoticeText,
  buildHalftimePayload,
  buildHostChangeNoticeText,
  buildLivescorePayloadAsync,
  buildShootoutPromptPayload,
  buildSwapNoticeText,
  buildTeamRenameNoticeText,
} from './embeds.js';
import { attachGifToPayload, resolveGifFromStore } from './gifHelper.js';
import { getCrestOverrideUrls, getOptionalImage, getScoreboardCoverUrl } from './imageHelper.js';
import type { ControllerContext } from './interactionHandlers.js';
import { hasMatchAdminPower } from './matchPostEffects.js';

export type ReplyHelpers = {
  replyEphemeralError: (interaction: ChatInputCommandInteraction, msg: string) => Promise<void>;
  replySuccess: (interaction: ChatInputCommandInteraction, payload: Record<string, unknown>) => Promise<{ id?: string } | null>;
  toUserIdentity: (user: {
    id: string;
    username: string;
    displayName?: string;
    globalName?: string | null;
    displayAvatarURL?: () => string;
  }) => UserIdentity;
};

async function refreshPromptAfterRosterChange(ctx: ControllerContext, match: MatchState): Promise<void> {
  const ch = await ctx.getSendableChannel(match.channelId);
  if (!ch) return;

  if (match.status === 'HALFTIME' && match.activePromptMessageId) {
    const endsAt = match.halfTimeEndsAt ?? Date.now() + ctx.config.HALFTIME_SECONDS * 1000;
    const msg = await ch.messages.fetch(match.activePromptMessageId).catch(() => null);
    if (msg && 'edit' in msg) {
      await msg.edit(buildHalftimePayload(match, Math.floor(endsAt / 1000)) as never).catch(() => {});
    }
    return;
  }

  if (match.activePromptMessageId) {
    const oldMsg = await ch.messages.fetch(match.activePromptMessageId).catch(() => null);
    if (oldMsg && 'edit' in oldMsg) await oldMsg.edit({ components: [] }).catch(() => {});
  }

  const prompt =
    match.status === 'PENALTY_SHOOTOUT'
      ? buildShootoutPromptPayload(match, Math.floor(Date.now() / 1000) + SHOOTOUT_WINDOW_SECONDS)
      : await buildActivePhasePromptAsync(
          match,
          Math.floor(Date.now() / 1000) + getMatchTurnTimeoutSeconds(match, ctx.config.TURN_TIMEOUT_SECONDS),
          await getOptionalImage(ctx.store, match.guildId, 'vs_cover'),
        );
  if (prompt) {
    const sent = await ch.send(prompt).catch(() => null);
    if (sent && 'id' in sent) {
      match.activePromptMessageId = sent.id;
      await ctx.store.saveActiveMatch(match);
    }
  }
}

export async function handleTeamMatchCommand(
  ctx: ControllerContext,
  interaction: ChatInputCommandInteraction,
  existing: MatchState,
  helpers: ReplyHelpers,
): Promise<boolean> {
  const cmd = interaction.commandName;
  const guildId = interaction.guildId!;

  if (existing.solo1v1 && (cmd === 'ch' || cmd === 'kick' || cmd === 'swap' || cmd === 'cc' || cmd === 'sub' || cmd === 'subconfirm')) {
    await helpers.replyEphemeralError(interaction, '❌ Roster swaps/kicks/subs are disabled in **1v1 Full Match**.');
    return true;
  }

  if (cmd === 'ch') {
    const targetUser = interaction.options.getUser('player', true);
    if (targetUser.bot) {
      await helpers.replyEphemeralError(interaction, '❌ Cannot make a bot the match host.');
      return true;
    }
    const isAdmin = await hasMatchAdminPower(guildId, interaction.user.id, interaction.memberPermissions, ctx.store, ctx.ownerIds);
    const member = interaction.guild ? await interaction.guild.members.fetch(targetUser.id).catch(() => null) : null;
    const res = changeHost(
      existing,
      interaction.user.id,
      helpers.toUserIdentity(member?.user ? { ...member.user, displayName: member.displayName } : targetUser),
      isAdmin,
    );
    if (!res.ok) {
      await helpers.replyEphemeralError(interaction, `❌ ${res.error}`);
      return true;
    }
    await ctx.persistAndReschedule(existing);
    await helpers.replySuccess(interaction, { content: buildHostChangeNoticeText(existing, targetUser.id) });
    return true;
  }

  if (cmd === 'kick') {
    const targetUser = interaction.options.getUser('player');
    const slotOpt = interaction.options.getInteger('slot') ?? undefined;
    const isAdmin = await hasMatchAdminPower(guildId, interaction.user.id, interaction.memberPermissions, ctx.store, ctx.ownerIds);
    const res = kickPlayer(existing, interaction.user.id, { userId: targetUser?.id, slot: slotOpt }, isAdmin);
    if (!res.ok) {
      await helpers.replyEphemeralError(interaction, `❌ ${res.error}`);
      return true;
    }
    await ctx.persistAndReschedule(existing);
    await helpers.replySuccess(interaction, { content: res.events.join('\n') });
    return true;
  }

  if (cmd === 'swap' || cmd === 'cc' || cmd === 'ctn') {
    const isOwner = Boolean(ctx.ownerIds?.has(interaction.user.id));
    const slot1 = cmd === 'swap' ? (interaction.options.getInteger('player1', true) as SlotNumber) : null;
    const slot2 = cmd === 'swap' ? (interaction.options.getInteger('player2', true) as SlotNumber) : null;
    const teamArg = cmd !== 'swap' ? (interaction.options.getInteger('team', true) as TeamId) : null;
    const posArg = cmd === 'cc' ? (interaction.options.getString('pos', true) as Position) : null;

    const res =
      cmd === 'swap'
        ? swapPlayers(existing, interaction.user.id, slot1!, slot2!, isOwner)
        : cmd === 'cc'
          ? changeCaptain(existing, interaction.user.id, teamArg!, posArg!, isOwner)
          : changeTeamName(existing, interaction.user.id, teamArg!, interaction.options.getString('name', true), isOwner);
    if (!res.ok) {
      await helpers.replyEphemeralError(interaction, `❌ ${res.error}`);
      return true;
    }
    await ctx.persistAndReschedule(existing);
    const notice =
      cmd === 'swap'
        ? buildSwapNoticeText(existing, slot1!, slot2!, res.events[0])
        : cmd === 'cc'
          ? buildCaptainChangeNoticeText(existing, teamArg!, posArg!)
          : buildTeamRenameNoticeText(teamArg!, existing.teams[teamArg!].name);
    await helpers.replySuccess(interaction, { content: notice });
    if (res.refreshActivePrompt) await refreshPromptAfterRosterChange(ctx, existing);
    return true;
  }

  if (cmd === 'sub') {
    const targetUser = interaction.options.getUser('player', true);
    if (targetUser.bot) {
      await helpers.replyEphemeralError(interaction, '❌ No bots.');
      return true;
    }
    if (!ctx.ownerIds?.has(targetUser.id) && (await ctx.store.economy.isBlacklisted(guildId, targetUser.id))) {
      await helpers.replyEphemeralError(interaction, `🚫 **${targetUser.username}** is blacklisted and cannot sub in.`);
      return true;
    }
    const member = interaction.guild ? await interaction.guild.members.fetch(targetUser.id).catch(() => null) : null;
    const slotOpt = interaction.options.getInteger('slot') as SlotNumber | null;
    const teamOpt = interaction.options.getInteger('team') as TeamId | null;
    const isOwner = Boolean(ctx.ownerIds?.has(interaction.user.id));
    const res = requestSubstitution(
      existing,
      interaction.user.id,
      interaction.options.getString('pos', true) as Position,
      helpers.toUserIdentity(member?.user ? { ...member.user, displayName: member.displayName } : targetUser),
      slotOpt ?? undefined,
      Date.now(),
      isOwner,
      teamOpt ?? undefined,
    );
    if (!res.ok) {
      await helpers.replyEphemeralError(interaction, `❌ ${res.error}`);
      return true;
    }
    await ctx.persistAndReschedule(existing);
    await helpers.replySuccess(interaction, { content: res.events.join('\n') });
    return true;
  }

  if (cmd === 'subconfirm') {
    const member = interaction.guild ? await interaction.guild.members.fetch(interaction.user.id).catch(() => null) : null;
    const identity = helpers.toUserIdentity(member?.user ? { ...member.user, displayName: member.displayName } : interaction.user);
    const res = confirmSubstitution(existing, identity);
    if (!res.ok) {
      await helpers.replyEphemeralError(interaction, `❌ ${res.error}`);
      return true;
    }
    await ctx.persistAndReschedule(existing);
    const [gifUrl, sbCover, crestUrls] = await Promise.all([
      resolveGifFromStore(ctx.store, guildId, 'sub'),
      getScoreboardCoverUrl(ctx.store, existing),
      getCrestOverrideUrls(ctx.store, guildId),
    ]);
    await helpers.replySuccess(interaction, attachGifToPayload(await buildLivescorePayloadAsync(existing, res.events.join('\n'), sbCover, crestUrls), gifUrl));
    if (res.refreshActivePrompt) await refreshPromptAfterRosterChange(ctx, existing);
    return true;
  }

  return false;
}
