import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, StringSelectMenuBuilder,
} from 'discord.js';
import { getArcadeActor, getArcadeDefenderSlot } from '../engine/arcadeDuelEngine.js';
import { ARCADE_TURN_TIMEOUT_SECONDS } from '../engine/constants.js';
import { computeMinigameWagerSettlement } from '../engine/minigameWager.js';
import { GOAL_EMOJI } from '../engine/shopCatalog.js';
import type { ArcadeDuelState } from '../types/minigame.js';

function formatWagerSummary(betPerPlayer: number): string {
  if (betPerPlayer <= 0) return 'Casual • **No Wager**';
  const s = computeMinigameWagerSettlement(betPerPlayer, 'p1', 'p1', 'p2');
  return `💰 Bet: **${betPerPlayer.toLocaleString()}** BFC each (Pot: **${s.totalPot.toLocaleString()}** · Winner gets **${s.payouts[0]!.amount.toLocaleString()}** BFC)`;
}

export function buildArcadeChallengePayload(duel: ArcadeDuelState) {
  const expiresUnix = Math.floor(duel.expiresAt / 1000);
  const embed = new EmbedBuilder()
    .setColor(0xf97316)
    .setTitle('⚡ 1v1 Arcade Street Challenge!')
    .setDescription(
      [
        `<@${duel.challenger.id}> challenges <@${duel.opponent.id}> to **Arcade 1v1 (Break the Box)**!`,
        '*Approach mind game + 2-try GK saves • First to 3 Goals or best of 5 attacks each!*',
        formatWagerSummary(duel.betPerPlayer),
        '',
        `⏳ Expires <t:${expiresUnix}:R>`,
      ].join('\n'),
    )
    .setFooter({ text: 'Blitz Football • /minigame arcade • /yeet to cancel' });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`arc1v1:${duel.id}:accept`).setLabel('✅ Accept').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`arc1v1:${duel.id}:reject`).setLabel('❌ Reject').setStyle(ButtonStyle.Danger),
  );
  return { content: `<@${duel.opponent.id}>`, embeds: [embed], components: [row] };
}

export function buildArcadeTossPayload(duel: ArcadeDuelState, timeoutUnix: number) {
  const winner = getArcadeActor(duel, duel.tossWinnerSlot ?? 1);
  const embed = new EmbedBuilder()
    .setColor(0x0ea5e9)
    .setTitle('🪙 Coin Toss — Pick Attack Order!')
    .setDescription(
      `🎉 **${winner.displayName}** won the toss!\n\n<@${winner.id}> pick whether to attack **First** or **Second**.\n\n⏳ **${ARCADE_TURN_TIMEOUT_SECONDS}s** • <t:${timeoutUnix}:R>`,
    )
    .setFooter({ text: 'Blitz Football • Arcade 1v1' });
  if (winner.avatarUrl) embed.setThumbnail(winner.avatarUrl);
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`arc1v1:${duel.id}:order:FIRST`).setLabel('1️⃣ Attack First').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`arc1v1:${duel.id}:order:SECOND`).setLabel('2️⃣ Attack Second').setStyle(ButtonStyle.Secondary),
  );
  return { content: `<@${winner.id}>`, embeds: [embed], components: [row] };
}

export function buildArcadePromptPayload(duel: ArcadeDuelState, timeoutUnix: number) {
  const atk = getArcadeActor(duel, duel.attackingSlot);
  const def = getArcadeActor(duel, getArcadeDefenderSlot(duel));
  const scoreLine = `**${duel.challenger.displayName} ${duel.scores[1]} - ${duel.scores[2]} ${duel.opponent.displayName}** (Atk ${duel.attacksTaken[1]}/5 vs ${duel.attacksTaken[2]}/5)`;

  if (duel.stage === 'DUEL_PICK') {
    const embed = new EmbedBuilder()
      .setColor(0x0ea5e9)
      .setTitle('⚡ Arcade 1v1 · Box Approach Duel')
      .setDescription(
        [
          scoreLine,
          '',
          `⚽ <@${atk.id}> (ATK): ${duel.duelPicks.atk ? '✅ Ready' : '⏳ Choosing'}`,
          `🛡️ <@${def.id}> (DEF): ${duel.duelPicks.def ? '✅ Ready' : '⏳ Choosing'}`,
          '',
          `⏳ **${ARCADE_TURN_TIMEOUT_SECONDS}s** • <t:${timeoutUnix}:R>`,
        ].join('\n'),
      );
    const atkMenu = new StringSelectMenuBuilder()
      .setCustomId(`arc1v1:${duel.id}:atk`)
      .setPlaceholder(`⚽ ${atk.displayName} — Attack move`)
      .addOptions(
        { label: 'Dribble', value: 'DRIBBLE', description: '6 shot options if unguessed; stopped by Hard Tackle' },
        { label: 'Skill Move', value: 'SKILL_MOVE', description: 'Wins Penalty vs Hard Tackle; 3 tight options otherwise' },
        { label: 'Quick Strike', value: 'QUICK_STRIKE', description: 'Fast 4-option shot; blocked by Jockey' },
      );
    const defMenu = new StringSelectMenuBuilder()
      .setCustomId(`arc1v1:${duel.id}:def`)
      .setPlaceholder(`🛡️ ${def.displayName} — Defense move`)
      .addOptions(
        { label: 'Hard Tackle', value: 'HARD_TACKLE', description: 'Stops Dribble cleanly; risks Penalty vs Skill Move' },
        { label: 'Jockey', value: 'JOCKEY', description: 'Blocks Quick Strike & tightens Skill Move' },
        { label: 'Close Down', value: 'CLOSE_DOWN', description: 'Shrinks Dribble to 3 shot options' },
      );
    return {
      content: `<@${atk.id}> vs <@${def.id}>`,
      embeds: [embed],
      components: [
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(atkMenu),
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(defMenu),
      ],
    };
  }

  if (duel.stage === 'SHOOT_PICK') {
    const embed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle(duel.isPenaltyShot ? '🎯 Arcade Penalty Shot!' : '🎯 Arcade Shot Placement')
      .setDescription(`${scoreLine}\n\n👟 <@${atk.id}> pick a shot (**${duel.shotOptions.length}** options)\n\n⏳ **${ARCADE_TURN_TIMEOUT_SECONDS}s** • <t:${timeoutUnix}:R>`);
    const menu = new StringSelectMenuBuilder()
      .setCustomId(`arc1v1:${duel.id}:shoot`)
      .setPlaceholder(`🎯 ${atk.displayName} — Pick corner`)
      .addOptions(duel.shotOptions.map((o) => ({ label: o, value: o })));
    return { content: `<@${atk.id}>`, embeds: [embed], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)] };
  }

  const remaining = duel.shotOptions.filter((o) => !duel.triedSaves.includes(o));
  const triedLine = duel.triedSaves.length ? `\nTried: ~~${duel.triedSaves.join('~~, ~~')}~~` : '';
  const embed = new EmbedBuilder()
    .setColor(0xef4444)
    .setTitle(`🧤 Arcade Save Try ${duel.saveAttempt}/2`)
    .setDescription(`${scoreLine}\n\n🧤 <@${def.id}> predict the shot!${triedLine}\n\n⏳ **${ARCADE_TURN_TIMEOUT_SECONDS}s** • <t:${timeoutUnix}:R>`);
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`arc1v1:${duel.id}:save`)
    .setPlaceholder(`🧤 ${def.displayName} — Save try ${duel.saveAttempt}/2`)
    .addOptions(remaining.map((o) => ({ label: o, value: o })));
  return { content: `<@${def.id}>`, embeds: [embed], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)] };
}

export function buildArcadeOutcomeEmbed(
  duel: ArcadeDuelState,
  text: string,
  color = 0x0ea5e9,
  footerNote?: string,
) {
  const cleanText = text.replace(/⚽🔥/g, GOAL_EMOJI);
  const embed = new EmbedBuilder()
    .setColor(color)
    .setAuthor({ name: footerNote ? 'Goalkeeper AFK · Arcade 1v1' : 'Arcade 1v1' })
    .setDescription(`${cleanText}\n\n**${duel.challenger.displayName} ${duel.scores[1]} - ${duel.scores[2]} ${duel.opponent.displayName}**`);
  if (footerNote) embed.setFooter({ text: footerNote });
  return embed;
}

export function buildArcadeFinalEmbed(duel: ArcadeDuelState, wagerLine?: string) {
  const winner = getArcadeActor(duel, duel.winnerSlot ?? 1);
  const embed = new EmbedBuilder()
    .setColor(0x22c55e)
    .setTitle(`🏆 ${winner.displayName} Wins Arcade 1v1!`)
    .setDescription(
      [
        `**Final Score:** ${duel.challenger.displayName} **${duel.scores[1]} - ${duel.scores[2]}** ${duel.opponent.displayName}`,
        wagerLine ?? null,
      ].filter(Boolean).join('\n\n'),
    )
    .setFooter({ text: 'Blitz Football • /profile view → Minigame Stats' });
  if (winner.avatarUrl) embed.setThumbnail(winner.avatarUrl);
  return embed;
}
