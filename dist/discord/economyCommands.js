import { AttachmentBuilder, EmbedBuilder, MessageFlags } from 'discord.js';
import { findHiddenBadgeDef } from '../engine/hiddenBadges.js';
import { BADGE_DEFS, BSC_EMOJI, TOKEN_EMOJI, computePlayerCardRatings, computeUnlockedMilestoneBadgeIds, } from '../engine/shopCatalog.js';
import { DAY_MS, MONTH_MS, WEEK_MS, evaluatePeriodClaim, evaluateVoteClaim } from '../storage/economyLogic.js';
import { getOptionalImage } from './imageHelper.js';
import { resolveSafeDisplayName } from '../renderers/avatarCache.js';
import { renderFutPlayerCard } from '../renderers/playerCardCanvas.js';
export { handleQuestsCommand } from './questCommands.js';
function formatPeriodCooldown(econ, kind, now) {
    const ev = evaluatePeriodClaim(econ, kind, now);
    if (ev.ok)
        return `✅ **Ready!** (+**${ev.amount.toLocaleString()}** ${BSC_EMOJI})`;
    const unix = Math.floor((ev.nextAt ?? now) / 1000);
    return `⏳ Ready <t:${unix}:R> (<t:${unix}:t>)`;
}
export async function handleBalanceOrClaimCommand(interaction, store) {
    const guildId = interaction.guildId;
    const cmd = interaction.commandName;
    if (cmd === 'cd') {
        const target = interaction.options.getUser('player') ?? interaction.user;
        const safeName = resolveSafeDisplayName(target.displayName || target.globalName, target.username);
        const now = Date.now();
        const [econ, voteSettings, voteRec] = await Promise.all([
            store.economy.getEconomy(guildId, target.id, now),
            store.economy.getTopggSettings(guildId),
            store.economy.getTopggVote(guildId, target.id),
        ]);
        let voteLine = '> 🗳️ **Top.gg Vote** (`/vote`): 🔒 **Locked** *(Pending Top.gg verification)*';
        if (voteSettings.unlocked) {
            const vc = evaluateVoteClaim(voteRec.lastVoteAt, voteRec.voteStreak, voteSettings.rewardBsc, voteSettings.weekendBonus, now);
            if (vc.ok) {
                voteLine = `> 🗳️ **Top.gg Vote** (\`/vote\`): ✅ **Ready!** (+**${vc.amount.toLocaleString()}** ${BSC_EMOJI})`;
            }
            else {
                const vUnix = Math.floor((vc.nextAt ?? now) / 1000);
                voteLine = `> 🗳️ **Top.gg Vote** (\`/vote\`): ⏳ Ready <t:${vUnix}:R> (<t:${vUnix}:t>)`;
            }
        }
        const embed = new EmbedBuilder()
            .setColor(0x0ea5e9)
            .setTitle(`⏱️ ${safeName}'s Reward Cooldowns`)
            .setThumbnail(target.displayAvatarURL({ size: 256 }))
            .setDescription([
            `> ☀️ **Daily** (\`/daily\`): ${formatPeriodCooldown(econ, 'daily', now)}`,
            `> 📅 **Weekly** (\`/weekly\`): ${formatPeriodCooldown(econ, 'weekly', now)}`,
            `> 🗓️ **Monthly** (\`/monthly\`): ${formatPeriodCooldown(econ, 'monthly', now)}`,
            voteLine,
            '',
            `🔥 **Daily Streak:** ${econ.dailyStreak} day(s)`,
        ].join('\n'));
        await interaction.reply({ embeds: [embed] });
        return;
    }
    if (cmd === 'bal') {
        const target = interaction.options.getUser('player') ?? interaction.user;
        const safeName = resolveSafeDisplayName(target.displayName || target.globalName, target.username);
        const econ = await store.economy.getEconomy(guildId, target.id);
        const embed = new EmbedBuilder()
            .setColor(0x00a8fc)
            .setTitle(`${safeName}'s Balance`)
            .setThumbnail(target.displayAvatarURL({ size: 256 }))
            .setDescription([
            `> Cash : **${econ.cash.toLocaleString()}** ${BSC_EMOJI}`,
            `> Tokens (PP) : **${econ.tokens.toLocaleString()}** ${TOKEN_EMOJI}`,
            '',
            `🔥 **Daily Streak:** ${econ.dailyStreak} day(s)`,
        ].join('\n'));
        await interaction.reply({ embeds: [embed] });
        return;
    }
    const kind = cmd === 'weekly' ? 'weekly' : cmd === 'monthly' ? 'monthly' : 'daily';
    const now = Date.now();
    const res = await store.economy.claimPeriodReward(guildId, interaction.user.id, kind, now);
    if (!res.ok) {
        const nextUnix = Math.floor((res.nextAt ?? now) / 1000);
        await interaction.reply({
            embeds: [new EmbedBuilder().setColor(0xef4444).setTitle(`⏳ ${kind.toUpperCase()} Cooldown`).setDescription(`Next claim available <t:${nextUnix}:R>.`)],
            flags: MessageFlags.Ephemeral,
        });
        return;
    }
    const offset = kind === 'daily' ? DAY_MS : kind === 'weekly' ? WEEK_MS : MONTH_MS;
    void store.economy.scheduleReminder(guildId, interaction.user.id, kind, now + offset).catch(() => { });
    const embed = new EmbedBuilder()
        .setColor(0x22c55e)
        .setTitle(`${BSC_EMOJI} ${kind[0].toUpperCase()}${kind.slice(1)} Claimed!`)
        .setThumbnail(interaction.user.displayAvatarURL({ size: 256 }))
        .setDescription(`**+${res.amount.toLocaleString()}** ${BSC_EMOJI} added!\n` +
        `Balance: **${res.econ.cash.toLocaleString()}** ${BSC_EMOJI}` +
        (kind === 'daily' ? `\n🔥 Daily Streak: **${res.streak} day(s)**` : ''));
    await interaction.reply({ embeds: [embed] });
}
export async function handlePlayerCardCommand(interaction, store) {
    await interaction.deferReply();
    const target = interaction.options.getUser('player') ?? interaction.user;
    const guildId = interaction.guildId;
    const [stats, profile, staffBadges, cardCoverUrl] = await Promise.all([
        store.getPlayerStats(guildId, target.id),
        store.getProfile(guildId, target.id),
        store.economy.getBadges(guildId, target.id),
        getOptionalImage(store, guildId, 'playercard_cover'),
    ]);
    const ratings = computePlayerCardRatings(stats);
    const allBadgeIds = [...new Set([...staffBadges, ...computeUnlockedMilestoneBadgeIds(stats)])];
    const badgeLabels = allBadgeIds
        .map((id) => BADGE_DEFS.find((b) => b.id === id)?.label ?? findHiddenBadgeDef(id)?.label ?? id)
        .slice(0, 4);
    let avatarSrc = profile.avatarUrl || target.displayAvatarURL({ extension: 'png', size: 512 });
    if (avatarSrc.startsWith('asset://'))
        avatarSrc = `assets/profiles/${avatarSrc.slice('asset://'.length)}`;
    else if (avatarSrc.startsWith('shop://'))
        avatarSrc = `assets/shop/${avatarSrc.slice('shop://'.length)}`;
    const safeName = resolveSafeDisplayName(target.displayName || target.globalName, target.username);
    const png = await renderFutPlayerCard({
        username: safeName,
        avatarSrc,
        ratings,
        stats,
        badgeIds: allBadgeIds,
        badgeLabels,
        coverUrl: cardCoverUrl,
    });
    const file = new AttachmentBuilder(png, { name: `playercard_${target.id}.png` });
    const embed = new EmbedBuilder()
        .setColor(ratings.tier === 'TOTY' ? 0x38bdf8 : ratings.tier === 'ICON' ? 0xf59e0b : 0xfacc15)
        .setTitle(`🃏 ${safeName}'s Blitz Card (${ratings.tier})`)
        .setImage(`attachment://playercard_${target.id}.png`);
    await interaction.editReply({ embeds: [embed], files: [file] });
}
