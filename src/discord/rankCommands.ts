import fs from 'node:fs';
import path from 'node:path';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import {
  RANK_TIERS_ASC,
  RANK_TRACKS,
  computeUnlockableRankRewards,
  getChampionsRankPoints,
  getGlobalRankPoints,
  getHighestRankTier,
  resolveRankTier,
} from '../engine/rankSystem.js';
import { BSC_EMOJI } from '../engine/shopCatalog.js';
import { resolveSafeDisplayName } from '../renderers/avatarCache.js';
import { loadRankCrestBuffer, renderRankLadderCard } from '../renderers/rankLadderCanvas.js';
import type { CareerStatsRow, IMatchStore } from '../storage/types.js';
import { getOptionalImage } from './imageHelper.js';

const NANO_LADDER_PATH = path.resolve(process.cwd(), 'assets', 'ranks', 'rank_ladder_banner.png');
const NANO_LADDER_NAME = 'rank_ladder_banner.png';
const DYNAMIC_LADDER_NAME = 'season_ranks.webp';

function emptyRankStats(guildId: string, userId: string, username: string): CareerStatsRow {
  return {
    userId, guildId, username,
    matchesPlayed: 0, wins: 0, draws: 0, losses: 0, goals: 0, assists: 0,
    shotsTaken: 0, successfulDribbles: 0, passesCompleted: 0, possessionWon: 0, possessionLost: 0,
    saves: 0, interceptions: 0, tacklesWon: 0, foulsCommitted: 0, foulsEarned: 0,
    impactPoints: 0, rankPoints: 0, tournamentRankPoints: 0, mvps: 0,
    penaltiesWon: 0, penaltiesLost: 0, penaltyGoals: 0, penaltySaves: 0,
    tournamentMatches: 0, tournamentGoals: 0, tournamentAssists: 0, tournamentSaves: 0,
  };
}

export async function buildRankDisplayPayload(params: {
  guildId: string;
  userId: string;
  username: string;
  stats: CareerStatsRow | null;
  store?: IMatchStore;
  botIconUrl?: string;
}) {
  const s = params.stats ?? emptyRankStats(params.guildId, params.userId, params.username);
  const globalPts = getGlobalRankPoints(s);
  const championsPts = getChampionsRankPoints(s);
  const globalTier = resolveRankTier(globalPts);
  const championsTier = resolveRankTier(championsPts);
  const bestTier = getHighestRankTier(globalPts, championsPts);

  const files: AttachmentBuilder[] = [];
  const crestBuf = loadRankCrestBuffer(bestTier.id);
  const thumbName = `crest_${bestTier.id}.png`;
  if (crestBuf) files.push(new AttachmentBuilder(crestBuf, { name: thumbName }));

  const customLadderUrl = params.store ? await getOptionalImage(params.store, params.guildId, 'rank_ladder') : null;
  let bannerImageUrl: string;
  if (customLadderUrl) {
    bannerImageUrl = customLadderUrl;
  } else if (fs.existsSync(NANO_LADDER_PATH)) {
    files.push(new AttachmentBuilder(NANO_LADDER_PATH, { name: NANO_LADDER_NAME }));
    bannerImageUrl = `attachment://${NANO_LADDER_NAME}`;
  } else {
    const ladderBuf = await renderRankLadderCard({
      globalTierId: globalTier.id,
      championsTierId: championsTier.id,
      botIconUrl: params.botIconUrl ?? null,
    });
    files.push(new AttachmentBuilder(ladderBuf, { name: DYNAMIC_LADDER_NAME }));
    bannerImageUrl = `attachment://${DYNAMIC_LADDER_NAME}`;
  }

  const embed = new EmbedBuilder()
    .setColor(0x0ea5e9)
    .setDescription(
      [
        `### ${params.username}'s Season Ranks!`,
        '',
        `**${RANK_TRACKS.global.icon} ${RANK_TRACKS.global.name}** *(${RANK_TRACKS.global.subtitle})* :`,
        `${globalTier.emoji} **${globalTier.name}** (${globalPts})`,
        '',
        `**${RANK_TRACKS.champions.icon} ${RANK_TRACKS.champions.name}** *(${RANK_TRACKS.champions.subtitle})* :`,
        `${championsTier.emoji} **${championsTier.name}** (${championsPts})`,
      ].join('\n'),
    )
    .setImage(bannerImageUrl)
    .setFooter({
      text: 'Blitz Soccer • Impact / 10 Rank System (Official Tournaments only for Champions)',
      iconURL: params.botIconUrl,
    });

  if (crestBuf) embed.setThumbnail(`attachment://${thumbName}`);

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`blitz_rank:rewards:${params.userId}`).setLabel('Rank Rewards').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`blitz_rank:claim:${params.userId}`).setLabel('Claim Rewards').setStyle(ButtonStyle.Secondary),
  );

  return { embeds: [embed], files, components: [row] };
}

export async function handleRankCommand(
  interaction: ChatInputCommandInteraction,
  store: IMatchStore,
): Promise<void> {
  await interaction.deferReply();
  const target = interaction.options.getUser('player') ?? interaction.user;
  const stats = await store.getPlayerStats(interaction.guildId!, target.id);
  const safeName = resolveSafeDisplayName(target.displayName || target.globalName, target.username);
  const payload = await buildRankDisplayPayload({
    guildId: interaction.guildId!,
    userId: target.id,
    username: safeName,
    stats,
    store,
    botIconUrl: interaction.client.user?.displayAvatarURL({ size: 256 }),
  });
  await interaction.editReply(payload);
}

export async function handleRankButton(
  interaction: ButtonInteraction,
  store: IMatchStore,
): Promise<void> {
  const parts = interaction.customId.split(':');
  const action = parts[1];
  const guildId = interaction.guildId;
  if (!guildId || (action !== 'rewards' && action !== 'claim')) return;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const [stats, claimed] = await Promise.all([
    store.getPlayerStats(guildId, interaction.user.id),
    store.economy.getClaimedRankRewards(guildId, interaction.user.id),
  ]);
  const globalPts = getGlobalRankPoints(stats);
  const championsPts = getChampionsRankPoints(stats);

  if (action === 'rewards') {
    const claimedSet = new Set(claimed.map((c) => `${c.track}:${c.tierId}`));
    const lines = RANK_TIERS_ASC.filter((t) => t.rewardBsc > 0).map((t) => {
      const gMark = claimedSet.has(`global:${t.id}`) ? '✅' : globalPts >= t.minPoints ? '🎁' : '🔒';
      const cMark = claimedSet.has(`champions:${t.id}`) ? '✅' : championsPts >= t.minPoints ? '🎁' : '🔒';
      return `${t.emoji} **${t.name}** (\`${t.minPoints}\` pts) — **${t.rewardBsc.toLocaleString()}** ${BSC_EMOJI}  |  Global ${gMark} • Champs ${cMark}`;
    });
    const embed = new EmbedBuilder()
      .setColor(0xfacc15)
      .setTitle('🏆 Season Rank Milestone Rewards')
      .setDescription(
        [
          `Each division (**${RANK_TRACKS.global.name}** & **${RANK_TRACKS.champions.name}**) pays rewards independently as you climb!`,
          `\`Impact / 10\` per match (e.g. \`68\` impact → \`+7\`, \`64\` → \`+6\`, \`-9.8\` → \`-1\`, \`-4.9\` → \`0\`).`,
          '',
          ...lines,
          '',
          `✅ Claimed  •  🎁 Ready (click **Claim Rewards**)  •  🔒 Locked`,
        ].join('\n'),
      );
    await interaction.editReply({ embeds: [embed] });
    return;
  }

  const unlockable = computeUnlockableRankRewards(globalPts, championsPts, claimed);
  if (unlockable.length === 0) {
    await interaction.editReply('⏳ No new rank milestone rewards ready to claim yet! Keep raising your **Global** or **Champions** rank.');
    return;
  }
  const res = await store.economy.claimRankRewards(guildId, interaction.user.id, unlockable);
  if (res.claimed.length === 0) {
    await interaction.editReply('⏳ Rewards already claimed.');
    return;
  }
  const summary = res.claimed
    .map((c) => {
      const tier = resolveRankTier(RANK_TIERS_ASC.find((t) => t.id === c.tierId)?.minPoints ?? 0);
      const trackLabel = c.track === 'champions' ? 'Champions Division' : 'Global Division';
      return `• ${tier.emoji} **${tier.name}** (${trackLabel}) — +**${c.rewardBsc.toLocaleString()}** ${BSC_EMOJI}`;
    })
    .join('\n');
  await interaction.editReply({
    embeds: [
      new EmbedBuilder()
        .setColor(0x22c55e)
        .setTitle('🎉 Rank Rewards Claimed!')
        .setDescription(`${summary}\n\n💰 **Total Received:** +**${res.totalBsc.toLocaleString()}** ${BSC_EMOJI}\n🏦 **New Balance:** **${res.cash.toLocaleString()}** ${BSC_EMOJI}`),
    ],
  });
}
