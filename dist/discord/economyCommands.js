import { EmbedBuilder, MessageFlags } from 'discord.js';
import { OFFICIAL_TEST_GUILD_ID } from '../engine/constants.js';
import { BSC_EMOJI, TOKEN_EMOJI } from '../engine/shopCatalog.js';
import { DAY_MS, GIVE_COOLDOWN_MS, MONTH_MS, WEEK_MS, evaluatePeriodClaim, evaluateVoteClaim } from '../storage/economyLogic.js';
import { resolveSafeDisplayName } from '../renderers/avatarCache.js';
import { logCurrencyUpdate } from './botLogBus.js';
import { safeDefer, safeRespond } from './interactionReply.js';
import { checkLockAccess, getLockState } from './lockCommands.js';
export { handleQuestsCommand } from './questCommands.js';
function formatPeriodCooldownBlock(label, cmdName, econ, kind, now) {
    const ev = evaluatePeriodClaim(econ, kind, now);
    if (ev.ok) {
        return `${label} (\`${cmdName}\`)\n✅ **Ready!** (+**${ev.amount.toLocaleString()}** ${BSC_EMOJI})`;
    }
    const unix = Math.floor((ev.nextAt ?? now) / 1000);
    return `${label} (\`${cmdName}\`)\n⏳ Ready <t:${unix}:R> • <t:${unix}:t>`;
}
export async function handleBalanceOrClaimCommand(interaction, store) {
    const guildId = interaction.guildId;
    const cmd = interaction.commandName;
    if (cmd === 'cd') {
        const deferred = await safeDefer(interaction);
        const target = interaction.options.getUser('player') ?? interaction.user;
        const safeName = resolveSafeDisplayName(target.displayName || target.globalName, target.username);
        const now = Date.now();
        const [econ, voteSettings, voteRec, voteLock] = await Promise.all([
            store.economy.getEconomy(guildId, target.id, now),
            store.economy.getTopggSettings(guildId),
            store.economy.getTopggVote(guildId, target.id),
            checkLockAccess(store, guildId, 'vote'),
        ]);
        let voteBlock = voteLock.state === 'test'
            ? `🗳️ **Top.gg Vote** (\`/vote\`)\n🧪 **Testing Mode** *(Server \`${OFFICIAL_TEST_GUILD_ID}\` only)*`
            : '🗳️ **Top.gg Vote** (`/vote`)\n🔒 **Locked** *(Pending verification)*';
        if (voteLock.allowed) {
            const vc = evaluateVoteClaim(voteRec.lastVoteAt, voteRec.voteStreak, voteSettings.rewardBsc, voteSettings.weekendBonus, now);
            if (vc.ok) {
                voteBlock = `🗳️ **Top.gg Vote** (\`/vote\`)\n✅ **Ready!** (+**${vc.amount.toLocaleString()}** ${BSC_EMOJI})`;
            }
            else {
                const vUnix = Math.floor((vc.nextAt ?? now) / 1000);
                voteBlock = `🗳️ **Top.gg Vote** (\`/vote\`)\n⏳ Ready <t:${vUnix}:R> • <t:${vUnix}:t>`;
            }
        }
        const giveNext = (econ.lastGiveAt ?? 0) > 0 ? econ.lastGiveAt + GIVE_COOLDOWN_MS : 0;
        const giveBlock = giveNext > now
            ? `🤝 **Give Transfer** (\`/give\`)\n⏳ Ready <t:${Math.floor(giveNext / 1000)}:R> • <t:${Math.floor(giveNext / 1000)}:t>`
            : '🤝 **Give Transfer** (`/give`)\n✅ **Ready!** *(10m cooldown)*';
        const embed = new EmbedBuilder()
            .setColor(0x0ea5e9)
            .setTitle(`⏱️ ${safeName}'s Cooldowns`)
            .setThumbnail(target.displayAvatarURL({ size: 256 }))
            .setDescription([
            formatPeriodCooldownBlock('☀️ **Daily Reward**', '/daily', econ, 'daily', now),
            formatPeriodCooldownBlock('📅 **Weekly Reward**', '/weekly', econ, 'weekly', now),
            formatPeriodCooldownBlock('🗓️ **Monthly Reward**', '/monthly', econ, 'monthly', now),
            giveBlock,
            voteBlock,
            `──────────────────────\n🔥 **Daily Streak:** **${econ.dailyStreak}** day(s)`,
        ].join('\n\n'));
        await safeRespond(interaction, { embeds: [embed] }, deferred);
        return;
    }
    if (cmd === 'give') {
        const target = interaction.options.getUser('player', true);
        const amount = interaction.options.getInteger('amount', true);
        if (target.bot || target.id === interaction.user.id) {
            await interaction.reply({ content: '❌ Pick another human player to transfer BFC to.', flags: MessageFlags.Ephemeral });
            return;
        }
        const deferred = await safeDefer(interaction);
        if (await store.economy.isBlacklisted(guildId, target.id)) {
            await safeRespond(interaction, { content: '🚫 Cannot transfer BFC to a blacklisted user.', flags: MessageFlags.Ephemeral }, deferred);
            return;
        }
        const now = Date.now();
        const giveState = await getLockState(store, guildId, 'give_limit');
        const ignoreLimit = giveState === 'test' && guildId === OFFICIAL_TEST_GUILD_ID;
        const res = await store.economy.transferCash(guildId, interaction.user.id, target.id, amount, now, ignoreLimit);
        if (!res.ok) {
            const cdMsg = res.nextAt ? ` Next transfer available <t:${Math.floor(res.nextAt / 1000)}:R>.` : '';
            await safeRespond(interaction, { content: `❌ ${res.error}${cdMsg}`, flags: MessageFlags.Ephemeral }, deferred);
            return;
        }
        const nextUnix = Math.floor((res.nextAt ?? now + GIVE_COOLDOWN_MS) / 1000);
        logCurrencyUpdate({ username: interaction.user.username, userId: interaction.user.id, action: 'Remove', amountText: `💵 ${amount.toLocaleString()}`, balanceText: `💵 ${res.senderCash.toLocaleString()}`, reason: `Transferred to ${target.username}` });
        logCurrencyUpdate({ username: target.username, userId: target.id, action: 'Add', amountText: `💵 ${amount.toLocaleString()}`, balanceText: `💵 ${res.recipientCash.toLocaleString()}`, reason: `Received from ${interaction.user.username}` });
        await safeRespond(interaction, {
            embeds: [
                new EmbedBuilder()
                    .setColor(0x22c55e)
                    .setTitle(`${BSC_EMOJI} Transfer Complete`)
                    .setDescription(`<@${interaction.user.id}> gave **${amount.toLocaleString()}** ${BSC_EMOJI} to <@${target.id}>!\n\n` +
                    `• **Your Balance:** **${res.senderCash.toLocaleString()}** ${BSC_EMOJI}\n` +
                    `• **Recipient Balance:** **${res.recipientCash.toLocaleString()}** ${BSC_EMOJI}\n` +
                    `• **Cooldown (10m):** Next \`/give\` ready <t:${nextUnix}:R>`),
            ],
        }, deferred);
        return;
    }
    if (cmd === 'bal') {
        const deferred = await safeDefer(interaction);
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
        await safeRespond(interaction, { embeds: [embed] }, deferred);
        return;
    }
    const deferred = await safeDefer(interaction);
    const kind = cmd === 'weekly' ? 'weekly' : cmd === 'monthly' ? 'monthly' : 'daily';
    const now = Date.now();
    const res = await store.economy.claimPeriodReward(guildId, interaction.user.id, kind, now);
    if (!res.ok) {
        const nextUnix = Math.floor((res.nextAt ?? now) / 1000);
        await safeRespond(interaction, {
            embeds: [new EmbedBuilder().setColor(0xef4444).setTitle(`⏳ ${kind.toUpperCase()} Cooldown`).setDescription(`Next claim available <t:${nextUnix}:R>.`)],
            flags: MessageFlags.Ephemeral,
        }, deferred);
        return;
    }
    const offset = kind === 'daily' ? DAY_MS : kind === 'weekly' ? WEEK_MS : MONTH_MS;
    void store.economy.scheduleReminder(guildId, interaction.user.id, kind, now + offset).catch(() => { });
    logCurrencyUpdate({
        username: interaction.user.username,
        userId: interaction.user.id,
        action: 'Add',
        amountText: `💵 ${res.amount.toLocaleString()}`,
        balanceText: `💵 ${res.econ.cash.toLocaleString()}`,
        reason: `${kind[0].toUpperCase()}${kind.slice(1)} Reward${kind === 'daily' ? ` (Streak: ${res.streak})` : ''}`,
    });
    const embed = new EmbedBuilder()
        .setColor(0x22c55e)
        .setTitle(`${BSC_EMOJI} ${kind[0].toUpperCase()}${kind.slice(1)} Claimed!`)
        .setThumbnail(interaction.user.displayAvatarURL({ size: 256 }))
        .setDescription(`**+${res.amount.toLocaleString()}** ${BSC_EMOJI} added!\n` +
        `Balance: **${res.econ.cash.toLocaleString()}** ${BSC_EMOJI}` +
        (kind === 'daily' ? `\n🔥 Daily Streak: **${res.streak} day(s)**` : ''));
    await safeRespond(interaction, { embeds: [embed] }, deferred);
}
