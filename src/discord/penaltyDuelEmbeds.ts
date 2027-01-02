import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
} from 'discord.js';
import {
  getPenaltyDuelActor,
  getPenaltyDuelOrder,
  type PenaltyDuelKickRecord,
  type PenaltyDuelSlot,
  type PenaltyDuelState,
} from '../engine/penaltyDuelEngine.js';

export function formatOrdinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  const mod10 = n % 10;
  if (mod10 === 1) return `${n}st`;
  if (mod10 === 2) return `${n}nd`;
  if (mod10 === 3) return `${n}rd`;
  return `${n}th`;
}

function formatDirLabel(dir: PenaltyDuelKickRecord['shotDir']): string {
  return dir === 'LEFT' ? 'Left' : dir === 'RIGHT' ? 'Right' : 'Centre';
}

function formatSlotRoundStrip(duel: PenaltyDuelState, slot: PenaltyDuelSlot, totalSlots: number, pendingEmoji: string): string {
  const kicks = duel.history.filter((h) => h.turnSlot === slot);
  const tokens: string[] = [];
  for (let i = 0; i < totalSlots; i++) {
    const rec = kicks[i];
    const icon = rec ? (rec.scored ? '✅' : '❌') : pendingEmoji;
    tokens.push(`\`${formatOrdinal(i + 1)}\` ${icon}`);
  }
  const rows: string[] = [];
  for (let i = 0; i < tokens.length; i += 5) {
    rows.push(tokens.slice(i, i + 5).join('  '));
  }
  return rows.join('\n');
}

export function formatPenaltyDuelScoreboard(duel: PenaltyDuelState, pendingEmoji = '⏳'): string {
  const { first, second } = getPenaltyDuelOrder(duel);
  const maxTaken = Math.max(duel.kicksTaken[1], duel.kicksTaken[2], duel.round);
  const targetSlots = duel.status === 'FINISHED' ? Math.max(5, duel.kicksTaken[1], duel.kicksTaken[2]) : Math.max(5, maxTaken);

  const block = (slot: PenaltyDuelSlot, badge: string) => {
    const actor = getPenaltyDuelActor(duel, slot);
    const goals = duel.scores[slot];
    const strip = formatSlotRoundStrip(duel, slot, targetSlots, pendingEmoji);
    return `${badge} **${actor.displayName}** — **${goals}**\n${strip}`;
  };
  return `${block(first, '1️⃣')}\n\n${block(second, '2️⃣')}`;
}

export function buildChallengePayload(duel: PenaltyDuelState) {
  const expiresUnix = Math.floor(duel.expiresAt / 1000);
  const bet = duel.betPerPlayer ?? 0;
  const wagerLine = bet > 0 ? `\n💰 Bet: **${bet.toLocaleString()}** BFC each (Winner gets **${Math.floor(bet * 1.6).toLocaleString()}** BFC)` : '';
  const embed = new EmbedBuilder()
    .setColor(0xfacc15)
    .setTitle('🥅 1v1 Penalty Shootout Challenge!')
    .setDescription(
      [
        `<@${duel.challenger.id}> challenges <@${duel.opponent.id}> to a **1v1 Penalty Shootout**!`,
        `*Coin toss for kick order • Best of 5 (+ Sudden Death if tied).*${wagerLine}`,
        '',
        'Click a button below or type **`accept`** / **`reject`** in this channel.',
        '',
        `⏳ Expires <t:${expiresUnix}:R>`,
      ].join('\n'),
    )
    .setFooter({ text: 'Blitz Football • 1v1 Penalty • Use /yeet if AFK' });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`pen1v1:${duel.id}:accept`).setLabel('✅ Accept').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`pen1v1:${duel.id}:reject`).setLabel('❌ Reject').setStyle(ButtonStyle.Danger),
  );
  return { content: `<@${duel.opponent.id}>`, embeds: [embed], components: [row] };
}

export function buildTossOrderPayload(duel: PenaltyDuelState, timeoutUnix: number) {
  const tossSlot = duel.tossWinnerSlot ?? 1;
  const winner = getPenaltyDuelActor(duel, tossSlot);
  const other = getPenaltyDuelActor(duel, tossSlot === 1 ? 2 : 1);

  const embed = new EmbedBuilder()
    .setColor(0x0ea5e9)
    .setTitle('🪙 Coin Toss — Choose Kick Order!')
    .setDescription(
      [
        `🎉 **${winner.displayName}** won the coin toss against **${other.displayName}**!`,
        '',
        `<@${winner.id}>, pick whether you want to **Start First** or **Start Second**.`,
        '',
        `⏳ **30s** to choose • <t:${timeoutUnix}:R>`,
      ].join('\n'),
    )
    .setFooter({ text: 'Blitz Football • 1v1 Penalty • Use /yeet if AFK' });

  if (winner.avatarUrl) embed.setThumbnail(winner.avatarUrl);

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`pen1v1:${duel.id}:order:FIRST`).setLabel('1️⃣ Start First').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`pen1v1:${duel.id}:order:SECOND`).setLabel('2️⃣ Start Second').setStyle(ButtonStyle.Secondary),
  );
  return { content: `<@${winner.id}>`, embeds: [embed], components: [row] };
}

export function buildPenaltyDuelDirectionMenu(duel: PenaltyDuelState, kind: 'shot' | 'save', actorName: string) {
  const isShot = kind === 'shot';
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`pen1v1:${duel.id}:${kind}`)
    .setPlaceholder(`${isShot ? '🎯' : '🧤'} ${actorName} — Pick ${isShot ? 'shot' : 'dive'} direction`.slice(0, 150))
    .addOptions([
      {
        label: 'Left',
        emoji: '⬅️',
        value: 'LEFT',
        description: isShot ? 'Aim toward the left corner' : 'Dive to the left',
      },
      {
        label: 'Centre',
        emoji: '⬆️',
        value: 'CENTRE',
        description: isShot ? 'Strike down the middle' : 'Hold position in the centre',
      },
      {
        label: 'Right',
        emoji: '➡️',
        value: 'RIGHT',
        description: isShot ? 'Aim toward the right corner' : 'Dive to the right',
      },
    ]);
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
}

export function buildTurnPromptPayload(duel: PenaltyDuelState, timeoutUnix: number) {
  const roundLabel = duel.round > 5 ? `⚡ Sudden Death • Round ${duel.round}` : `Round ${duel.round}/5`;
  const kicker = getPenaltyDuelActor(duel, duel.turnSlot);
  const keeper = getPenaltyDuelActor(duel, duel.turnSlot === 1 ? 2 : 1);
  const board = formatPenaltyDuelScoreboard(duel, '⏳');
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
          ? `⚽ <@${kicker.id}> (**Shooter**) vs <@${keeper.id}> (**GK**)\nPick your shot placement from the dropdown below.`
          : `🎯 **${kicker.displayName}** locked in their shot!\n🧤 <@${keeper.id}> pick your dive direction below.`,
        '',
        `⏳ **30s** to decide • <t:${timeoutUnix}:R>`,
      ].join('\n'),
    )
    .setFooter({ text: 'Blitz Football • 1v1 Penalty • Use /yeet if AFK' });

  return {
    content: `<@${target.id}>`,
    embeds: [embed],
    components: [buildPenaltyDuelDirectionMenu(duel, isShot ? 'shot' : 'save', target.displayName)],
  };
}

export function buildKickOutcomeEmbed(duel: PenaltyDuelState, rec: PenaltyDuelKickRecord): EmbedBuilder {
  const keeper = getPenaltyDuelActor(duel, rec.turnSlot === 1 ? 2 : 1);
  const thumbUrl = rec.scored
    ? getPenaltyDuelActor(duel, rec.turnSlot).avatarUrl
    : keeper.avatarUrl;
  const roundText = rec.round > 5 ? `Sudden Death • Round ${rec.round}` : `Round ${rec.round}/5`;
  const headline = rec.scored
    ? `**${rec.kickerName}** scored against **${keeper.displayName}**!`
    : `**${keeper.displayName}** saved **${rec.kickerName}**'s penalty!`;

  const embed = new EmbedBuilder()
    .setColor(rec.scored ? 0x22c55e : 0xef4444)
    .setTitle(rec.scored ? `⚽ Penalty Scored! • ${roundText}` : `🧤 Penalty Saved! • ${roundText}`)
    .setDescription(
      [
        headline,
        '',
        `👟 Shot: **${formatDirLabel(rec.shotDir)}**  •  🧤 Dive: **${formatDirLabel(rec.diveDir)}**`,
        '',
        formatPenaltyDuelScoreboard(duel, duel.status === 'FINISHED' ? '⬜' : '⏳'),
      ].join('\n'),
    )
    .setFooter({ text: 'Blitz Football • 1v1 Penalty • Use /yeet if AFK' });

  if (thumbUrl) embed.setThumbnail(thumbUrl);
  return embed;
}

export function buildFinalShootoutResultEmbed(duel: PenaltyDuelState, timedOutLast = false, wagerLine?: string): EmbedBuilder {
  const { first, second } = getPenaltyDuelOrder(duel);
  const firstPlayer = getPenaltyDuelActor(duel, first);
  const secondPlayer = getPenaltyDuelActor(duel, second);
  const winner = duel.winnerSlot ? getPenaltyDuelActor(duel, duel.winnerSlot) : null;
  const s1 = duel.scores[first];
  const s2 = duel.scores[second];
  const winnerLine = winner
    ? `🏆 **${winner.displayName}** wins the shootout **${Math.max(s1, s2)} - ${Math.min(s1, s2)}** against **${winner.id === firstPlayer.id ? secondPlayer.displayName : firstPlayer.displayName}**!`
    : `🏁 Shootout complete (**${firstPlayer.displayName} ${s1} - ${s2} ${secondPlayer.displayName}**).`;

  const rounds = [...new Set(duel.history.map((h) => h.round))].sort((a, b) => a - b);
  const breakdownBlocks = rounds.map((r) => {
    const label = r > 5 ? `**${formatOrdinal(r)} Pen (SD)**` : `**${formatOrdinal(r)} Pen**`;
    const entries = duel.history
      .filter((h) => h.round === r)
      .map((h) => `${h.scored ? '✅' : '❌'} **${h.kickerName}** · 👟 ${formatDirLabel(h.shotDir)} · 🧤 ${formatDirLabel(h.diveDir)}`);
    return `${label}\n${entries.join('\n')}`;
  });

  const sections = [
    timedOutLast ? `⏰ *Time expired on final kick (auto-Centre).*` : null,
    winnerLine,
    wagerLine ?? null,
    '',
    formatPenaltyDuelScoreboard(duel, '⬜'),
    '',
    '📋 **Penalty Breakdown**',
    '',
    ...breakdownBlocks.join('\n\n').split('\n'),
  ].filter((x): x is string => x !== null);

  const desc = sections.join('\n').slice(0, 3950);
  const embed = new EmbedBuilder()
    .setColor(0xfacc15)
    .setTitle('🏁 Penalty Shootout Over!')
    .setDescription(desc)
    .setFooter({ text: winner ? `Winner: ${winner.displayName} • Blitz Football` : 'Blitz Football • 1v1 Shootout' });

  if (winner?.avatarUrl) embed.setThumbnail(winner.avatarUrl);
  return embed;
}
