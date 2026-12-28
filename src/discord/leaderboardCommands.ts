import {
  ActionRowBuilder,
  AttachmentBuilder,
  EmbedBuilder,
  StringSelectMenuBuilder,
  type ChatInputCommandInteraction,
  type Client,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { renderLeaderboardCard, type LeaderboardRenderRow } from '../renderers/leaderboardCanvas.js';
import type { CareerStatsRow, IMatchStore, LeaderboardMetric } from '../storage/types.js';

export interface LeaderboardMeta {
  key: LeaderboardMetric;
  label: string;
  emoji: string;
  subtitle: string;
  unitLabel: string;
  dropdownDesc: string;
  formatValue: (row: CareerStatsRow) => string;
}

export const LEADERBOARD_CATEGORIES: readonly LeaderboardMeta[] = [
  { key: 'rank_points', label: 'Global Rank Points', emoji: '🌐', subtitle: 'All Matches Ranking (0–1500 RP)', unitLabel: 'RP', dropdownDesc: 'All-match season rank points', formatValue: (r) => String(r.rankPoints ?? 0) },
  { key: 'tournament_rank_points', label: 'Champions Rank Points', emoji: '🏆', subtitle: 'Official Tournaments Ranking (0–550 RP)', unitLabel: 'RP', dropdownDesc: 'Official tournament rank points', formatValue: (r) => String(r.tournamentRankPoints ?? 0) },
  { key: 'impact', label: 'Total Impact', emoji: '⚡', subtitle: 'Career Match Impact Points', unitLabel: 'IMP', dropdownDesc: 'Combined Blitz match impact', formatValue: (r) => r.impactPoints.toFixed(1) },
  { key: 'matches_played', label: 'Matches Played', emoji: '🏟️', subtitle: 'Most Matches Completed', unitLabel: 'MP', dropdownDesc: 'Total career matches played', formatValue: (r) => String(r.matchesPlayed) },
  { key: 'goals', label: 'Goals Scored', emoji: '⚽', subtitle: 'All-Time Top Scorers', unitLabel: 'Goals', dropdownDesc: 'Career goals scored', formatValue: (r) => String(r.goals) },
  { key: 'assists', label: 'Assists Delivered', emoji: '🎯', subtitle: 'Top Playmakers', unitLabel: 'Assists', dropdownDesc: 'Career assists delivered', formatValue: (r) => String(r.assists) },
  { key: 'mvps', label: 'Match MVPs', emoji: '⭐', subtitle: 'Man of the Match Leaders', unitLabel: 'MVPs', dropdownDesc: 'Most MVP awards won', formatValue: (r) => String(r.mvps) },
  { key: 'saves', label: 'Saves Made', emoji: '🧤', subtitle: 'Top Goalkeepers & Defenders', unitLabel: 'Saves', dropdownDesc: 'Career shot saves made', formatValue: (r) => String(r.saves) },
  { key: 'wins', label: 'Match Wins', emoji: '🏅', subtitle: 'Winningest Players', unitLabel: 'Wins', dropdownDesc: 'Most career match wins', formatValue: (r) => String(r.wins) },
  { key: 'interceptions', label: 'Interceptions', emoji: '🧲', subtitle: 'Midfield & Pass Readers', unitLabel: 'Ints', dropdownDesc: 'Most career interceptions', formatValue: (r) => String(r.interceptions) },
  { key: 'tackles_won', label: 'Tackles Won', emoji: '⚔️', subtitle: 'Ball-Winning Enforcers', unitLabel: 'Tackles', dropdownDesc: 'Most tackles won', formatValue: (r) => String(r.tacklesWon) },
  { key: 'tournament_goals', label: 'Tournament Goals', emoji: '🏆', subtitle: 'Official Tournament Scorers', unitLabel: 'T-Goals', dropdownDesc: 'Official tournament goals scored', formatValue: (r) => String(r.tournamentGoals) },
  { key: 'tournament_assists', label: 'Tournament Assists', emoji: '🏆', subtitle: 'Official Tournament Playmakers', unitLabel: 'T-Ast', dropdownDesc: 'Official tournament assists', formatValue: (r) => String(r.tournamentAssists) },
  { key: 'tournament_saves', label: 'Tournament Saves', emoji: '🏆', subtitle: 'Official Tournament Keepers', unitLabel: 'T-Saves', dropdownDesc: 'Official tournament saves made', formatValue: (r) => String(r.tournamentSaves) },
] as const;

export function getLeaderboardMeta(metric: LeaderboardMetric): LeaderboardMeta {
  return LEADERBOARD_CATEGORIES.find((c) => c.key === metric) ?? LEADERBOARD_CATEGORIES[2]!;
}

async function resolveTopAvatars(client: Client | undefined, rows: readonly CareerStatsRow[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  if (!client?.users?.fetch) return out;
  await Promise.all(
    rows.map(async (r) => {
      const cached = client.users.cache?.get(r.userId);
      if (cached) {
        out.set(r.userId, cached.displayAvatarURL({ extension: 'png', size: 128 }));
        return;
      }
      const fetched = await client.users.fetch(r.userId).catch(() => null);
      out.set(r.userId, fetched ? fetched.displayAvatarURL({ extension: 'png', size: 128 }) : null);
    }),
  );
  return out;
}

export function buildLeaderboardDropdown(activeMetric: LeaderboardMetric): ActionRowBuilder<StringSelectMenuBuilder> {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('blitz_lb:metric')
      .setPlaceholder('📊 Switch Leaderboard Category...')
      .addOptions(
        LEADERBOARD_CATEGORIES.map((c) => ({
          label: `${c.emoji} ${c.label}`,
          description: c.dropdownDesc,
          value: c.key,
          default: c.key === activeMetric,
        })),
      ),
  );
}

export async function buildLeaderboardPayload(params: {
  metric: LeaderboardMetric;
  rows: CareerStatsRow[];
  guildName?: string;
  botIconUrl?: string;
  avatars?: Map<string, string | null>;
}) {
  const meta = getLeaderboardMeta(params.metric);
  const renderRows: LeaderboardRenderRow[] = params.rows.map((r) => ({
    stats: r,
    valueText: meta.formatValue(r),
    unitLabel: meta.unitLabel,
    subText: `${r.wins}W-${r.draws}D-${r.losses}L • ${r.matchesPlayed} MP`,
    avatarUrl: params.avatars?.get(r.userId) ?? null,
  }));

  const imgBuf = await renderLeaderboardCard({
    title: meta.label,
    subtitle: meta.subtitle,
    guildName: params.guildName ?? 'Blitz Football',
    metric: params.metric,
    rows: renderRows,
  });
  const fileName = `leaderboard_${params.metric}.webp`;
  const file = new AttachmentBuilder(imgBuf, { name: fileName });

  const medals = ['🥇', '🥈', '🥉'];
  const summaryLines =
    params.rows.length > 0
      ? params.rows
          .map((r, i) => {
            const prefix = medals[i] ?? `**#${i + 1}**`;
            return `${prefix} <@${r.userId}> — **${meta.formatValue(r)} ${meta.unitLabel}** *(${r.matchesPlayed} MP)*`;
          })
          .join('\n')
      : '*No matches recorded yet. Use `/create` to claim #1!*';

  const embed = new EmbedBuilder()
    .setColor(params.metric.startsWith('tournament_') ? 0xfacc15 : 0x0ea5e9)
    .setTitle(`${meta.emoji} ${meta.label} Leaderboard`)
    .setDescription(`${summaryLines}\n\n*Select any category below to switch leaderboards!*`)
    .setImage(`attachment://${fileName}`)
    .setFooter({ text: `Blitz Football • ${meta.subtitle}`, iconURL: params.botIconUrl });

  return { embeds: [embed], files: [file], components: [buildLeaderboardDropdown(params.metric)] };
}

export async function handleLeaderboardCommand(
  interaction: ChatInputCommandInteraction,
  store: IMatchStore,
): Promise<void> {
  await interaction.deferReply();
  const metric = (interaction.options.getString('metric') ?? 'rank_points') as LeaderboardMetric;
  const rows = await store.getLeaderboard(interaction.guildId!, metric, 10);
  const avatars = await resolveTopAvatars(interaction.client, rows);
  const payload = await buildLeaderboardPayload({
    metric,
    rows,
    guildName: interaction.guild?.name,
    botIconUrl: interaction.client?.user?.displayAvatarURL?.({ size: 256 }),
    avatars,
  });
  await interaction.editReply(payload);
}

export async function handleLeaderboardSelect(
  interaction: StringSelectMenuInteraction,
  store: IMatchStore,
): Promise<void> {
  const chosen = interaction.values[0] as LeaderboardMetric | undefined;
  if (!chosen || !LEADERBOARD_CATEGORIES.some((c) => c.key === chosen)) return;
  await interaction.deferUpdate();
  const rows = await store.getLeaderboard(interaction.guildId!, chosen, 10);
  const avatars = await resolveTopAvatars(interaction.client, rows);
  const payload = await buildLeaderboardPayload({
    metric: chosen,
    rows,
    guildName: interaction.guild?.name,
    botIconUrl: interaction.client?.user?.displayAvatarURL?.({ size: 256 }),
    avatars,
  });
  await interaction.editReply(payload);
}
