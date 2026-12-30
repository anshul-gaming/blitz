import crypto from 'node:crypto';
import {
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type PermissionsBitField,
} from 'discord.js';
import { attachSecondLegTie, createMatch, getAggregateScores, joinMatch } from '../engine/stateMachine.js';
import type { IMatchStore } from '../storage/types.js';
import type { TeamSize } from '../types/fiveVfive.js';
import type { ControllerContext } from './interactionHandlers.js';
import { getCrestOverrideUrls, getOptionalImage, resolveLobbyImageKey } from './imageHelper.js';
import { safeDefer } from './interactionReply.js';
import { toUserIdentity } from './matchCommands.js';
import { buildMatchCreatedPayloadAsync } from './matchPreGameEmbeds.js';
import { hasAnyBotPermission } from './permissionHelper.js';

export const twolegCommandBuilder = new SlashCommandBuilder()
  .setName('twoleg')
  .setDescription('Create or link a 2-Legged Tournament Knockout match (Leg 1 Classic -> Leg 2 Aggregate)')
  .addSubcommand((s) =>
    s
      .setName('start')
      .setDescription('Start a Leg 2 Knockout match in this channel from a finished Leg 1 Match ID (Mod/Admin)')
      .addStringOption((o) => o.setName('leg1_id').setDescription('Leg 1 Match ID (see Full-Time footer or pick recent)').setRequired(true).setAutocomplete(true))
      .addBooleanOption((o) => o.setName('flip_home_away').setDescription('Swap Team 1 & Team 2 from Leg 1 (default false)').setRequired(false))
      .addStringOption((o) => o.setName('tournament').setDescription('Official Tournament name (optional)').setRequired(false).setAutocomplete(true))
      .addStringOption((o) =>
        o.setName('size').setDescription('Team size (default 3v3)').setRequired(false)
          .addChoices({ name: '3v3', value: '3v3' }, { name: '5v5', value: '5v5' }),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('link')
      .setDescription('Convert current pre-kickoff lobby into Leg 2 of a Leg 1 Match ID (Mod/Admin)')
      .addStringOption((o) => o.setName('leg1_id').setDescription('Leg 1 Match ID').setRequired(true).setAutocomplete(true))
      .addBooleanOption((o) => o.setName('flip_home_away').setDescription('Swap Team 1 & Team 2 from Leg 1 (default false)').setRequired(false))
      .addStringOption((o) => o.setName('tournament').setDescription('Official Tournament name (optional)').setRequired(false).setAutocomplete(true)),
  )
  .addSubcommand((s) =>
    s
      .setName('manual')
      .setDescription('Start Leg 2 directly with manual Leg 1 team names & scores (Mod/Admin)')
      .addStringOption((o) => o.setName('team1_name').setDescription('Team 1 name (Leg 2 Home)').setRequired(true).setMaxLength(32))
      .addIntegerOption((o) => o.setName('team1_leg1_score').setDescription('Team 1 goals in Leg 1').setRequired(true).setMinValue(0).setMaxValue(30))
      .addStringOption((o) => o.setName('team2_name').setDescription('Team 2 name (Leg 2 Away)').setRequired(true).setMaxLength(32))
      .addIntegerOption((o) => o.setName('team2_leg1_score').setDescription('Team 2 goals in Leg 1').setRequired(true).setMinValue(0).setMaxValue(30))
      .addStringOption((o) => o.setName('tournament').setDescription('Official Tournament name (optional)').setRequired(false).setAutocomplete(true))
      .addStringOption((o) =>
        o.setName('size').setDescription('Team size (default 3v3)').setRequired(false)
          .addChoices({ name: '3v3', value: '3v3' }, { name: '5v5', value: '5v5' }),
      ),
  )
  .addSubcommand((s) => s.setName('status').setDescription('Check live Leg 1, Leg 2 & Aggregate score in this channel'));

async function hasTwoLegModPower(
  guildId: string,
  userId: string,
  perms: Readonly<PermissionsBitField> | null | undefined,
  store: IMatchStore,
  ownerIds?: Set<string>,
): Promise<boolean> {
  if (ownerIds?.has(userId)) return true;
  if (perms?.has('Administrator') || perms?.has('ManageGuild') || perms?.has('ModerateMembers')) return true;
  return hasAnyBotPermission(guildId, userId, ['moderation', 'community'], store, ownerIds ?? new Set());
}

export async function handleTwoLegAutocomplete(interaction: AutocompleteInteraction, store: IMatchStore): Promise<void> {
  if (!interaction.guildId) return void interaction.respond([]);
  const focused = interaction.options.getFocused(true);
  const q = focused.value.trim().toLowerCase();
  if (focused.name === 'tournament') {
    const names = await store.listTournaments(interaction.guildId);
    await interaction.respond(
      names.filter((n) => n.toLowerCase().includes(q)).slice(0, 25).map((n) => ({ name: n.slice(0, 100), value: n.slice(0, 100) })),
    );
    return;
  }
  const recent = await store.listRecentMatches(interaction.guildId, 25);
  await interaction.respond(
    recent
      .filter((m) => m.id.toLowerCase().includes(q) || m.team1Name.toLowerCase().includes(q) || m.team2Name.toLowerCase().includes(q))
      .slice(0, 25)
      .map((m) => ({
        name: `[${m.id}] ${m.team1Name} ${m.team1Score}-${m.team2Score} ${m.team2Name}`.slice(0, 100),
        value: m.id,
      })),
  );
}

export async function handleTwoLegCommand(ctx: ControllerContext, interaction: ChatInputCommandInteraction): Promise<void> {
  const guildId = interaction.guildId!;
  const channelId = interaction.channelId;
  const sub = interaction.options.getSubcommand(true);

  if (sub === 'status') {
    const active = ctx.matches.get(channelId);
    if (!active?.twoLeg) {
      await interaction.reply({ content: 'ℹ️ No active 2nd-Leg tie in this channel.', flags: MessageFlags.Ephemeral });
      return;
    }
    const agg = getAggregateScores(active)!;
    const embed = new EmbedBuilder()
      .setColor(0x0ea5e9)
      .setTitle(`🔁 2-Legged Tie Aggregate • ${active.teams[1].name} vs ${active.teams[2].name}`)
      .setDescription(
        [
          `• **Leg 1 ID:** \`${active.twoLeg.leg1MatchId}\` (**${active.twoLeg.leg1Score[1]} - ${active.twoLeg.leg1Score[2]}**)`,
          `• **Leg 2 Live:** **${active.teams[1].score} - ${active.teams[2].score}**`,
          `• **Aggregate:** **${active.teams[1].name} ${agg[1]} - ${agg[2]} ${active.teams[2].name}**`,
          '',
          `⚖️ *Rule: If Aggregate is tied after 90', the match goes straight to Penalty Shootout!*`,
        ].join('\n'),
      );
    await interaction.reply({ embeds: [embed] });
    return;
  }

  await safeDefer(interaction);
  const isMod = await hasTwoLegModPower(guildId, interaction.user.id, interaction.memberPermissions, ctx.store, ctx.ownerIds);
  if (!isMod) {
    await interaction.editReply('❌ Only **Mods / Admins / Bot Owner** can configure 2-Legged matches.');
    return;
  }

  const rawTournament = interaction.options.getString('tournament')?.trim() || null;
  const existing = ctx.matches.get(channelId);

  if (sub === 'link') {
    if (!existing) {
      await interaction.editReply('❌ No active lobby in this channel. Use `/twoleg start` to open Leg 2 directly.');
      return;
    }
    const leg1Id = interaction.options.getString('leg1_id', true).trim();
    const flip = Boolean(interaction.options.getBoolean('flip_home_away'));
    const rec = await ctx.store.getMatchHistoryById(guildId, leg1Id);
    if (!rec) {
      await interaction.editReply(`❌ Finished Match ID \`${leg1Id}\` not found in match history. Check the Full-Time report footer or use \`/twoleg manual\`.`);
      return;
    }
    const res = attachSecondLegTie(existing, {
      leg1MatchId: rec.id,
      leg1Team1Name: rec.team1Name,
      leg1Team2Name: rec.team2Name,
      leg1Team1Score: rec.team1Score,
      leg1Team2Score: rec.team2Score,
      flipHomeAway: flip,
      tournamentName: rawTournament,
    });
    if (!res.ok) {
      await interaction.editReply(`❌ ${res.error}`);
      return;
    }
    await ctx.persistAndReschedule(existing);
    const [lobbyImg, tournaments, crestUrls] = await Promise.all([
      getOptionalImage(ctx.store, guildId, resolveLobbyImageKey(existing.mode, existing.matchType)),
      existing.tournamentKind === 'pending' ? ctx.store.listTournaments(guildId) : Promise.resolve([]),
      getCrestOverrideUrls(ctx.store, guildId),
    ]);
    await interaction.editReply(await buildMatchCreatedPayloadAsync(existing, interaction.client.user?.displayAvatarURL({ size: 256 }), lobbyImg, tournaments, crestUrls));
    return;
  }

  if (existing) {
    await interaction.editReply(`❌ A match is already active in <#${channelId}>. Finish or \`/yeet\` it first, or use \`/twoleg link\` inside a pre-kickoff lobby.`);
    return;
  }

  const rawSize = interaction.options.getString('size');
  const teamSize: TeamSize = rawSize === '5v5' ? '5v5' : '3v3';
  if (teamSize === '5v5' && !(await ctx.store.economy.getGuildSettings(guildId)).fiveVFiveEnabled) {
    await interaction.editReply('🔒 **5v5 is currently disabled.** Play `3v3` or enable 5v5 with `/econadmin fivevfive enabled:True`.');
    return;
  }

  let leg1Payload: Parameters<typeof attachSecondLegTie>[1];
  if (sub === 'start') {
    const leg1Id = interaction.options.getString('leg1_id', true).trim();
    const flip = Boolean(interaction.options.getBoolean('flip_home_away'));
    const rec = await ctx.store.getMatchHistoryById(guildId, leg1Id);
    if (!rec) {
      await interaction.editReply(`❌ Finished Match ID \`${leg1Id}\` not found in match history. Use \`/twoleg manual\` if needed.`);
      return;
    }
    leg1Payload = {
      leg1MatchId: rec.id, leg1Team1Name: rec.team1Name, leg1Team2Name: rec.team2Name,
      leg1Team1Score: rec.team1Score, leg1Team2Score: rec.team2Score, flipHomeAway: flip, tournamentName: rawTournament,
    };
  } else {
    leg1Payload = {
      leg1MatchId: `manual_${crypto.randomUUID().slice(0, 6)}`,
      leg1Team1Name: interaction.options.getString('team1_name', true),
      leg1Team1Score: interaction.options.getInteger('team1_leg1_score', true),
      leg1Team2Name: interaction.options.getString('team2_name', true),
      leg1Team2Score: interaction.options.getInteger('team2_leg1_score', true),
      flipHomeAway: false,
      tournamentName: rawTournament,
    };
  }

  const tournaments = await ctx.store.listTournaments(guildId);
  const resolvedTournament = rawTournament ?? (tournaments.length === 1 ? tournaments[0]! : null);
  const channelName = interaction.channel && 'name' in interaction.channel && typeof interaction.channel.name === 'string'
    ? interaction.channel.name : undefined;
  const match = createMatch({
    id: crypto.randomUUID().slice(0, 8),
    guildId, channelId, channelName,
    hostId: interaction.user.id,
    mode: 'Knockout',
    matchType: 'Tournament',
    tournamentKind: resolvedTournament ? 'official' : tournaments.length > 0 ? 'pending' : 'official',
    tournamentName: resolvedTournament,
    teamSize,
    design: 'modern',
  });
  attachSecondLegTie(match, { ...leg1Payload, tournamentName: resolvedTournament });
  joinMatch(match, toUserIdentity(interaction.user));
  ctx.matches.set(channelId, match);
  try {
    await ctx.store.saveActiveMatch(match);
    ctx.scheduleTimersForMatch(match);
  } catch (err) {
    ctx.matches.delete(channelId);
    throw err;
  }

  const [lobbyImg, crestUrls] = await Promise.all([
    getOptionalImage(ctx.store, guildId, resolveLobbyImageKey(match.mode, match.matchType)),
    getCrestOverrideUrls(ctx.store, guildId),
  ]);
  await interaction.editReply(await buildMatchCreatedPayloadAsync(match, interaction.client.user?.displayAvatarURL({ size: 256 }), lobbyImg, tournaments, crestUrls));
}
