import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { getPenaltyDuelActor, type PenaltyDuelState } from '../engine/penaltyDuelEngine.js';
import type { ShootoutDirection } from '../types/match.js';

export function formatPenaltyDuelScoreboard(duel: PenaltyDuelState): string {
  const row = (slot: 1 | 2) => {
    const actor = getPenaltyDuelActor(duel, slot);
    const icons = duel.history.filter((h) => h.turnSlot === slot).map((h) => (h.scored ? '✅' : '❌'));
    return `**${actor.displayName}** (**${duel.scores[slot]}**): ${icons.join(' ') || '*Waiting*'}`;
  };
  return `${row(1)}\n${row(2)}`;
}

export function buildPenaltyDuelDirectionRow(duel: PenaltyDuelState, kind: 'shot' | 'save') {
  const dirs: Array<{ dir: ShootoutDirection; label: string; style: ButtonStyle }> = [
    { dir: 'LEFT', label: '⬅️ Left', style: ButtonStyle.Primary },
    { dir: 'CENTRE', label: '⬆️ Centre', style: kind === 'save' ? ButtonStyle.Success : ButtonStyle.Secondary },
    { dir: 'RIGHT', label: '➡️ Right', style: ButtonStyle.Danger },
  ];
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    dirs.map((d) =>
      new ButtonBuilder()
        .setCustomId(`pen1v1:${duel.id}:${kind}:${d.dir}`)
        .setLabel(d.label)
        .setStyle(d.style),
    ),
  );
}

export function buildChallengePayload(duel: PenaltyDuelState) {
  const expiresUnix = Math.floor(duel.expiresAt / 1000);
  const embed = new EmbedBuilder()
    .setColor(0xfacc15)
    .setTitle('🥅 1v1 Penalty Shootout Challenge!')
    .setDescription(
      [
        `<@${duel.challenger.id}> challenges <@${duel.opponent.id}> to a **1v1 Penalty Shootout**!`,
        '*Best of 5 kicks each (plus Sudden Death if tied).*',
        '',
        'Click a button below or type **`accept`** / **`reject`** in this channel.',
        '',
        `⏳ Expires <t:${expiresUnix}:R>`,
      ].join('\n'),
    )
    .setFooter({ text: 'Blitz Football • 1v1 Penalty Shootout' });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`pen1v1:${duel.id}:accept`).setLabel('✅ Accept').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`pen1v1:${duel.id}:reject`).setLabel('❌ Reject').setStyle(ButtonStyle.Danger),
  );
  return { content: `<@${duel.opponent.id}>`, embeds: [embed], components: [row] };
}

export function buildTurnPromptPayload(duel: PenaltyDuelState, timeoutUnix: number) {
  const roundLabel = duel.round > 5 ? `⚡ Sudden Death • Round ${duel.round}` : `Round ${duel.round}/5`;
  const kicker = getPenaltyDuelActor(duel, duel.turnSlot);
  const keeper = getPenaltyDuelActor(duel, duel.turnSlot === 1 ? 2 : 1);
  const board = formatPenaltyDuelScoreboard(duel);
  const isShot = duel.stage === 'STRIKER_PICK';
  const target = isShot ? kicker : keeper;

  const embed = new EmbedBuilder()
    .setColor(isShot ? 0xf97316 : 0xec4899)
    .setTitle(isShot ? `🎯 Penalty Kick! • ${roundLabel}` : `🧤 Keeper Dive! • ${roundLabel}`)
    .setDescription(
      [
        board,
        '',
        isShot
          ? `⚽ <@${kicker.id}> (**Shooter**) vs <@${keeper.id}> (**GK**)`
          : `🎯 **${kicker.displayName}** placed their shot!\n🧤 <@${keeper.id}> pick dive direction!`,
        '',
        `⏳ **30s** to decide • <t:${timeoutUnix}:R>`,
      ].join('\n'),
    )
    .setFooter({ text: 'Blitz Football • 1v1 Penalty Shootout' });

  return {
    content: `<@${target.id}>`,
    embeds: [embed],
    components: [buildPenaltyDuelDirectionRow(duel, isShot ? 'shot' : 'save')],
  };
}
