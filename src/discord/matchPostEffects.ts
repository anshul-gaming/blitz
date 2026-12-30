import { MessageFlags, type ChatInputCommandInteraction, type PermissionsBitField, type TextBasedChannel } from 'discord.js';
import type { AppConfig } from '../config.js';
import { SHOOTOUT_WINDOW_SECONDS } from '../engine/constants.js';
import { getPenaltyComboGifUrl, isStockShootoutGifUrl } from '../engine/defaultGifs.js';
import { getRequiredPlayerCount } from '../engine/fiveVfiveEngine.js';
import { BSC_EMOJI } from '../engine/shopCatalog.js';
import {
  canShowLivescore, evaluateHiddenBadgeUnlocks, getBotTurnStepKey, isCasualBotLobbyMatch, isOfficialTournamentMatch, joinMatch, prelockBotDuelSidesIfMixed,
} from '../engine/stateMachine.js';
import { MATCH_CASH_PAYOUTS_ENABLED, computeMatchRewards, getIstDateKey, getIstWeekKey, getUtcDateKey } from '../engine/matchRewards.js';
import { computeMvpUserId, type IMatchStore } from '../storage/types.js';
import type { EngineResult, MatchState } from '../types/match.js';
import { logMatchEconomyBatch } from './botLogBus.js';
import { buildTurnOutcomePayload } from './duelEmbeds.js';
import { buildActivePhasePromptAsync, buildLivescorePayloadAsync, buildLobbyPayloadAsync, buildShootoutPromptPayload } from './embeds.js';
import { resolveGifFromStore } from './gifHelper.js';
import { getCrestOverrideUrls, getOptionalImage, getScoreboardCoverUrl, resolveLobbyImageKey, resolveStadiumImageKey } from './imageHelper.js';
import { buildKickoffGraphicPayload, buildVenueMatchPayload } from './matchPreGameEmbeds.js';
import { hasAnyBotPermission, hasBotPermission } from './permissionHelper.js';
import { publishHallOfFameEvents, type PreMatchPlayerSnapshot } from './hallOfFameService.js';
import { stripPeriodBannerLines } from './turnCommentary.js';

export async function sendTurnOutcomeToChannel(
  store: IMatchStore,
  channel: TextBasedChannel & { send: Function },
  match: MatchState,
  res: EngineResult,
  clearActivePrompt = false,
): Promise<void> {
  if (clearActivePrompt && match.activePromptMessageId && 'messages' in channel) {
    const oldMsg = await (channel as unknown as { messages: { fetch: (id: string) => Promise<unknown> } }).messages
      .fetch(match.activePromptMessageId)
      .catch(() => null);
    if (oldMsg && typeof oldMsg === 'object' && 'edit' in oldMsg) {
      await (oldMsg as { edit: (p: unknown) => Promise<unknown> }).edit({ components: [] }).catch(() => {});
    }
  }
  const actionEvents = stripPeriodBannerLines(res.events);
  if (actionEvents.length === 0 && !res.triggeredGoal && !res.shootoutKickResult) return;
  const gifKey = res.triggeredGoal ? (res.gifEvent ?? 'goal') : res.gifEvent;
  const inlineGif = await resolvePersonalizedCelebrationGif(
    store,
    match,
    res,
    await resolveGifFromStore(store, match.guildId, gifKey),
  );
  await channel.send(buildTurnOutcomePayload(match, { ...res, events: actionEvents }, inlineGif)).catch(() => {});
}

export async function sendPendingHumanPromptIfReady(
  ctx: { store: IMatchStore; config: Pick<AppConfig, 'TURN_TIMEOUT_SECONDS'> },
  channel: TextBasedChannel & { send: Function },
  match: MatchState,
  deferSave = false,
): Promise<void> {
  if (match.status === 'PENALTY_SHOOTOUT') {
    if (getBotTurnStepKey(match)) return;
    const prompt = buildShootoutPromptPayload(match, Math.floor(Date.now() / 1000) + SHOOTOUT_WINDOW_SECONDS);
    if (prompt) {
      const msg = await channel.send(prompt);
      match.activePromptMessageId = msg.id;
      if (!deferSave) await ctx.store.saveActiveMatch(match);
    }
    return;
  }
  if (match.status === 'IN_PROGRESS') {
    prelockBotDuelSidesIfMixed(match);
    if (getBotTurnStepKey(match)) return;
    const timeoutUnix = Math.floor(Date.now() / 1000) + ctx.config.TURN_TIMEOUT_SECONDS;
    const prompt = await buildActivePhasePromptAsync(match, timeoutUnix, await getOptionalImage(ctx.store, match.guildId, 'vs_cover'));
    if (prompt) {
      const msg = await channel.send(prompt);
      match.activePromptMessageId = msg.id;
      if (!deferSave) await ctx.store.saveActiveMatch(match);
    }
  }
}

export async function hasMatchAdminPower(
  guildId: string,
  userId: string,
  perms: Readonly<PermissionsBitField> | null | undefined,
  store: IMatchStore,
  ownerIds?: Set<string>,
): Promise<boolean> {
  if (ownerIds?.has(userId)) return true;
  if (perms?.has('Administrator')) return true;
  return hasBotPermission(guildId, userId, 'moderation', store, ownerIds ?? new Set());
}

export function fillLobbyWithPracticeBots(match: MatchState): number {
  const target = getRequiredPlayerCount(match);
  let added = 0;
  for (let i = 1; Object.keys(match.slots).length < target && i <= 12; i++) {
    const num = 10000 + Math.floor(Math.random() * 89999);
    const res = joinMatch(match, {
      id: `bot_${num}_${i}`,
      username: `Bot_${num}`,
      displayName: `Bot_${num}`,
    });
    if (res.ok) added++;
  }
  return added;
}

export async function handleFillBotsCommand(
  ctx: { matches: Map<string, MatchState>; store: IMatchStore; ownerIds?: Set<string>; enqueue(ch: string, w: () => Promise<void>): Promise<void>; persistAndReschedule(m: MatchState): Promise<void> },
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  if (!interaction.deferred && !interaction.replied) {
    try { await interaction.deferReply(); } catch { return; }
  }
  const fail = async (msg: string) => {
    await interaction.deleteReply().catch(() => {});
    await interaction.followUp({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => {});
  };
  await ctx.enqueue(interaction.channelId, async () => {
    const match = ctx.matches.get(interaction.channelId);
    if (!match || match.status !== 'LOBBY') return fail('❌ Need an open `LOBBY` in this channel.');
    const canFill = await hasAnyBotPermission(interaction.guildId!, interaction.user.id, ['fillbots', 'moderation'], ctx.store, ctx.ownerIds ?? new Set());
    if (!canFill) return fail('❌ Only the **Bot Owner** or users granted **Fillbots** access (`/botadmin grant`) can fill practice bots.');
    const added = fillLobbyWithPracticeBots(match);
    await ctx.persistAndReschedule(match);
    const [lobbyImg, crestUrls] = await Promise.all([
      getOptionalImage(ctx.store, interaction.guildId!, resolveLobbyImageKey(match.mode, match.matchType)),
      getCrestOverrideUrls(ctx.store, interaction.guildId!),
    ]);
    const note = !isOfficialTournamentMatch(match) ? '\n*Casual bot match: career stats & quests disabled.*' : '';
    const banner = `🤖 Added **${added}** practice bot(s)!${note}`;
    const payload = canShowLivescore(match)
      ? await buildLivescorePayloadAsync(match, banner, await getScoreboardCoverUrl(ctx.store, match), crestUrls)
      : await buildLobbyPayloadAsync(match, banner, lobbyImg, crestUrls);
    await interaction.editReply(payload as never).catch(() => {});
  });
}

export async function sendStartVenueAndKickoffGraphics(
  channel: TextBasedChannel & { send: Function },
  match: MatchState,
  store?: Pick<IMatchStore, 'getImage'>,
): Promise<void> {
  const stadiumKey = resolveStadiumImageKey(match.matchVenue?.stadium);
  const [stadiumUrl, kickoffBaseUrl, crestUrls] = await Promise.all([
    getOptionalImage(store, match.guildId, stadiumKey),
    getOptionalImage(store, match.guildId, 'kickoff_base'),
    getCrestOverrideUrls(store, match.guildId),
  ]);
  try {
    const venuePayload = buildVenueMatchPayload(match, stadiumUrl);
    if (venuePayload) await channel.send(venuePayload).catch(() => {});
  } catch {
    // Non-fatal pre-game card failure must never block match kickoff
  }
  try {
    const koPayload = await buildKickoffGraphicPayload(match, {
      kickoffBaseUrl,
      t1CrestUrl: crestUrls.t1,
      t2CrestUrl: crestUrls.t2,
    });
    await channel.send(koPayload).catch(() => {});
  } catch {
    // Non-fatal pre-game card failure must never block match kickoff
  }
}

export async function resolvePersonalizedCelebrationGif(
  store: IMatchStore,
  match: MatchState,
  res: EngineResult,
  fallbackGif: string | null,
): Promise<string | null> {
  if (res.triggeredGoal) {
    const scorerId = res.triggeredGoal.scorerId;
    if (scorerId.startsWith('bot_')) return fallbackGif;
    const celebs = await store.economy.getCelebrationUrls(match.guildId, scorerId).catch(() => null);
    if (celebs) {
      const scorerGoals = match.stats[scorerId]?.goals ?? 0;
      if (scorerGoals >= 3 && celebs.hattrickCelebUrl) return celebs.hattrickCelebUrl;
      if (celebs.goalCelebUrl) return celebs.goalCelebUrl;
    }
    return fallbackGif;
  }

  const saveEvents = new Set(['save', 'corner_save', 'corner_cleared', 'dribble_shot_save', 'longshot_save', 'free_kick_save', 'penalty_save']);
  if (res.actorUserId && !res.actorUserId.startsWith('bot_') && res.gifEvent && saveEvents.has(res.gifEvent)) {
    const celebs = await store.economy.getCelebrationUrls(match.guildId, res.actorUserId).catch(() => null);
    if (celebs?.saveCelebUrl) return celebs.saveCelebUrl;
  }
  if (res.shootoutKickResult && res.gifEvent !== 'shootout_goal' && res.gifEvent !== 'shootout_save' && isStockShootoutGifUrl(fallbackGif)) {
    return getPenaltyComboGifUrl(res.shootoutKickResult.shotDir, res.shootoutKickResult.diveDir);
  }
  return fallbackGif;
}

export async function applyPostMatchEconomyAndRewards(
  store: IMatchStore,
  channel: TextBasedChannel & { send: Function },
  match: MatchState,
  preSnapshots?: ReadonlyMap<string, PreMatchPlayerSnapshot>,
): Promise<void> {
  if (isCasualBotLobbyMatch(match)) {
    await channel
      .send({ content: '🤖 *Casual match with bots — career stats, rank points, and quests were not credited.*' })
      .catch(() => {});
    return;
  }

  const mvpId = computeMvpUserId(match, null);
  const payouts = computeMatchRewards(match, mvpId);
  const now = Date.now();
  const dateKey = getUtcDateKey(now);
  const dailyKey = getIstDateKey(now);
  const weeklyKey = getIstWeekKey(now);
  const pointsMap: Record<string, number> = {};
  const questDoneLines: string[] = [];

  const [guildSettings, fantasySettings] = await Promise.all([
    MATCH_CASH_PAYOUTS_ENABLED ? store.economy.getGuildSettings(match.guildId).catch(() => null) : Promise.resolve(null),
    store.economy.getFantasySettings(match.guildId).catch(() => null),
  ]);
  const winnerTeam = match.shootout?.winnerTeam ?? (match.teams[1].score > match.teams[2].score ? 1 : match.teams[2].score > match.teams[1].score ? 2 : null);
  const stadiumName = match.matchVenue?.stadium;
  const payoutSummary: string[] = [];
  const economyLogRows: Array<{ userId: string; username: string; bfc: number; questLines: string[] }> = [];
  const secretUnlocksByUser = new Map<string, string[]>();

  for (const p of payouts) {
    if (p.userId.startsWith('bot_')) continue;
    if (await store.economy.isBlacklisted(match.guildId, p.userId).catch(() => false)) continue;
    pointsMap[p.userId] = p.fantasyPoints;
    let bfcGranted = 0;
    if (MATCH_CASH_PAYOUTS_ENABLED) {
      const bscAward = guildSettings?.earnLimitEnabled
        ? await store.economy.applyCappedDailyMatchBsc(match.guildId, p.userId, dateKey, p.bscEarned, guildSettings.dailyEarnCapBsc).catch(() => p.bscEarned)
        : p.bscEarned;
      if (bscAward > 0) await store.economy.addCash(match.guildId, p.userId, bscAward).catch(() => {});
      bfcGranted = bscAward;
      payoutSummary.push(`<@${p.userId}> +${bscAward.toLocaleString()} ${BSC_EMOJI}`);
    }
    const playerTeam = match.stats[p.userId]?.team;
    const [dailyDone, weeklyDone, visitedStadiums] = await Promise.all([
      store.economy.applyQuestIncrements(match.guildId, p.userId, dailyKey, p.questIncrements).catch(() => []),
      store.economy.applyQuestIncrements(match.guildId, p.userId, weeklyKey, p.questIncrements).catch(() => []),
      stadiumName ? store.economy.recordVisitedStadium(match.guildId, p.userId, stadiumName).catch(() => []) : Promise.resolve([]),
    ]);
    if (playerTeam) {
      const hiddenEarned = evaluateHiddenBadgeUnlocks({ match, userId: p.userId, playerTeam, winnerTeam, visitedStadiums });
      const beforeBadgeIds = preSnapshots?.get(p.userId)?.beforeBadgeIds ?? [];
      const freshSecrets: string[] = [];
      for (const hbId of hiddenEarned) {
        await store.economy.addBadge(match.guildId, p.userId, hbId, 'secret_system').catch(() => {});
        if (!beforeBadgeIds.includes(hbId)) freshSecrets.push(hbId);
      }
      if (freshSecrets.length > 0) secretUnlocksByUser.set(p.userId, freshSecrets);
    }
    const pQuestLines: string[] = [];
    for (const q of dailyDone) {
      const line = `☀️ <@${p.userId}> completed Daily Quest **${q.title}** (+**${q.rewardBsc.toLocaleString()}** ${BSC_EMOJI})!`;
      questDoneLines.push(line); pQuestLines.push(line);
    }
    for (const q of weeklyDone) {
      const line = `🗓️ <@${p.userId}> completed Weekly Quest **${q.title}** (+**${q.rewardBsc.toLocaleString()}** ${BSC_EMOJI})!`;
      questDoneLines.push(line); pQuestLines.push(line);
    }
    economyLogRows.push({ userId: p.userId, username: match.stats[p.userId]?.username ?? p.userId, bfc: bfcGranted, questLines: pQuestLines });
  }
  logMatchEconomyBatch(match, economyLogRows);

  if (fantasySettings?.enabled) {
    await store.economy.applyFantasyMatchPoints(match.guildId, pointsMap).catch(() => {});
  }

  if (payoutSummary.length > 0 || questDoneLines.length > 0) {
    const capNote = guildSettings?.earnLimitEnabled ? ` *(Daily cap ${guildSettings.dailyEarnCapBsc.toLocaleString()} ${BSC_EMOJI})*` : '';
    const summaryParts = [
      payoutSummary.length ? `💰 **Match Payouts:** ${payoutSummary.join(' • ')}${capNote}` : '',
      ...questDoneLines,
    ].filter(Boolean);
    await channel.send({ content: summaryParts.join('\n').slice(0, 1950) }).catch(() => {});
  }

  if (preSnapshots && preSnapshots.size > 0) {
    const guild = 'guild' in channel ? channel.guild : null;
    await publishHallOfFameEvents({ guild, store, match, snapshots: preSnapshots, secretUnlocksByUser }).catch(() => {});
  }
}
