import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags } from 'discord.js';
import { BSC_EMOJI } from '../engine/shopCatalog.js';
import { VOTE_COOLDOWN_MS, evaluateVoteClaim } from '../storage/economyLogic.js';
import { logAuditEvent, logCurrencyUpdate } from './botLogBus.js';
import { isValidHttpUrl } from './gifHelper.js';
import { safeDefer, safeRespond } from './interactionReply.js';
import { checkLockAccess } from './lockCommands.js';
import { hasBotPermission } from './permissionHelper.js';
function resolveVotePageUrl(interaction, configuredUrl) {
    if (configuredUrl && isValidHttpUrl(configuredUrl))
        return configuredUrl;
    const envUrl = process.env.TOPGG_VOTE_URL?.trim();
    if (envUrl && isValidHttpUrl(envUrl))
        return envUrl;
    const botId = interaction.client?.user?.id || process.env.DISCORD_CLIENT_ID || '1586304512287707168';
    return `https://top.gg/bot/${botId}/vote`;
}
async function checkTopggApiVoted(botId, userId, token) {
    try {
        const res = await fetch(`https://top.gg/api/bots/${botId}/check?userId=${userId}`, {
            headers: { Authorization: token },
            signal: AbortSignal.timeout(6000),
        });
        if (!res.ok)
            return { ok: false, voted: false, error: `Top.gg API returned HTTP ${res.status}.` };
        const data = (await res.json());
        return { ok: true, voted: Number(data?.voted) === 1 };
    }
    catch {
        return { ok: false, voted: false, error: 'Could not reach Top.gg API right now.' };
    }
}
export async function handleVoteCommand(interaction, store) {
    const guildId = interaction.guildId;
    const userId = interaction.user.id;
    const action = interaction.options.getString('action') ?? 'claim';
    const deferred = await safeDefer(interaction, action !== 'status');
    const [settings, voteLock] = await Promise.all([
        store.economy.getTopggSettings(guildId),
        checkLockAccess(store, guildId, 'vote'),
    ]);
    const voteUrl = resolveVotePageUrl(interaction, settings.voteUrl);
    if (!voteLock.allowed) {
        const isTest = voteLock.state === 'test';
        const embed = new EmbedBuilder()
            .setColor(isTest ? 0xf59e0b : 0x64748b)
            .setTitle(isTest ? '🧪 Top.gg Voting in Testing Mode' : '🔒 Top.gg Voting Locked')
            .setDescription(isTest
            ? `${voteLock.reason}\n\nOnce public, you'll earn **${settings.rewardBsc.toLocaleString()}** ${BSC_EMOJI} every **12 hours**.`
            : 'Top.gg voting & rewards are **currently locked** while **Blitz Football** awaits Top.gg bot verification.\n\n' +
                `Once verified, you'll earn **${settings.rewardBsc.toLocaleString()}** ${BSC_EMOJI} every **12 hours**` +
                (settings.weekendBonus ? ' (**2x on Weekends!**)' : '') +
                ' and track your vote timer in `/cd`.')
            .setFooter({ text: 'Admins can run /lock feature feature:vote state:unlock when ready.' });
        await safeRespond(interaction, { embeds: [embed], flags: MessageFlags.Ephemeral }, deferred);
        return;
    }
    const now = Date.now();
    const rec = await store.economy.getTopggVote(guildId, userId);
    if (action === 'reminder') {
        const updated = await store.economy.setTopggReminder(guildId, userId, !rec.reminderOptIn);
        await store.economy.setReminderEnabled(guildId, userId, updated.reminderOptIn).catch(() => { });
        if (updated.reminderOptIn && rec.lastVoteAt > 0 && rec.lastVoteAt + VOTE_COOLDOWN_MS > now) {
            await store.economy.scheduleReminder(guildId, userId, 'vote', rec.lastVoteAt + VOTE_COOLDOWN_MS).catch(() => { });
        }
        await safeRespond(interaction, {
            content: updated.reminderOptIn ? '🔔 **12h Top.gg Vote Reminder** enabled!' : '🔕 **12h Top.gg Vote Reminder** disabled.',
            flags: MessageFlags.Ephemeral,
        }, deferred);
        return;
    }
    const linkRow = new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('Vote on Top.gg').setStyle(ButtonStyle.Link).setURL(voteUrl));
    const cd = evaluateVoteClaim(rec.lastVoteAt, rec.voteStreak, settings.rewardBsc, settings.weekendBonus, now);
    if (!cd.ok) {
        const nextUnix = Math.floor((cd.nextAt ?? now) / 1000);
        const embed = new EmbedBuilder()
            .setColor(0xf59e0b)
            .setTitle('⏳ Top.gg Vote Cooldown')
            .setDescription(`You can vote & claim again <t:${nextUnix}:R> (<t:${nextUnix}:t>).\n` +
            `🗳️ **Total Votes:** ${rec.totalVotes} • 🔥 **Vote Streak:** ${rec.voteStreak}`);
        await safeRespond(interaction, { embeds: [embed], components: [linkRow], flags: MessageFlags.Ephemeral }, deferred);
        return;
    }
    if (action === 'status') {
        const embed = new EmbedBuilder()
            .setColor(0x0ea5e9)
            .setTitle('🗳️ Vote for Blitz Football on Top.gg')
            .setDescription(`✅ Your **12h Vote** is ready for **+${cd.amount.toLocaleString()}** ${BSC_EMOJI}${cd.isWeekend ? ' *(Weekend 2x!)*' : ''}!\n` +
            `🗳️ **Total Votes:** ${rec.totalVotes} • 🔥 **Streak:** ${rec.voteStreak}\n` +
            'Click below to vote, then run `/vote` to claim.');
        await safeRespond(interaction, { embeds: [embed], components: [linkRow] }, deferred);
        return;
    }
    const token = process.env.TOPGG_TOKEN?.trim() ?? '';
    if (!token) {
        await safeRespond(interaction, {
            embeds: [
                new EmbedBuilder()
                    .setColor(0xf59e0b)
                    .setTitle('⚠️ Top.gg Token Not Configured')
                    .setDescription('Voting is unlocked, but `TOPGG_TOKEN` is missing in `.env` so votes cannot be verified automatically yet.'),
            ],
            components: [linkRow],
            flags: MessageFlags.Ephemeral,
        }, deferred);
        return;
    }
    await safeDefer(interaction, true);
    const botId = interaction.client.user?.id || process.env.DISCORD_CLIENT_ID || '';
    const apiRes = await checkTopggApiVoted(botId, userId, token);
    if (!apiRes.ok) {
        await interaction.editReply({ content: `⚠️ ${apiRes.error}`, components: [linkRow] });
        return;
    }
    if (!apiRes.voted) {
        await interaction.editReply({
            content: `🗳️ No recent Top.gg vote detected yet! Vote using the button below, then run \`/vote\` again to claim **+${cd.amount.toLocaleString()}** ${BSC_EMOJI}.`,
            components: [linkRow],
        });
        return;
    }
    const claim = await store.economy.claimTopggVoteReward(guildId, userId, now);
    if (!claim.ok) {
        await interaction.editReply({ content: `❌ ${claim.error}` });
        return;
    }
    void store.economy.scheduleReminder(guildId, userId, 'vote', now + VOTE_COOLDOWN_MS).catch(() => { });
    const voteMsg = `Top.gg Vote Reward (Total: ${claim.record.totalVotes}, Streak: ${claim.record.voteStreak}${claim.isWeekend ? ', Weekend 2x' : ''})`;
    logCurrencyUpdate({ username: interaction.user.username, userId, action: 'Add', amountText: `💵 ${claim.amount.toLocaleString()}`, reason: voteMsg });
    logAuditEvent('vote-logs', '🗳️ Top.gg Vote Claimed', 0x22c55e, [`**User:** ${interaction.user.username} — <@${userId}> (\`${userId}\`)`, `**Reward:** 💵 ${claim.amount.toLocaleString()}`, `**Reason:** ${voteMsg}`]);
    const nextUnix = Math.floor((now + VOTE_COOLDOWN_MS) / 1000);
    await interaction.editReply({
        embeds: [
            new EmbedBuilder()
                .setColor(0x22c55e)
                .setTitle('🗳️ Vote Claimed!')
                .setDescription(`**+${claim.amount.toLocaleString()}** ${BSC_EMOJI} added!${claim.isWeekend ? ' *(Weekend 2x Bonus!)*' : ''}\n` +
                `🗳️ **Total Votes:** ${claim.record.totalVotes} • 🔥 **Streak:** ${claim.record.voteStreak}\n` +
                `Next vote <t:${nextUnix}:R>.`),
        ],
    });
}
export async function handleVoteAdminCommand(interaction, store, ownerIds) {
    const guildId = interaction.guildId;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!(await hasBotPermission(guildId, interaction.user.id, 'community', store, ownerIds))) {
        await interaction.editReply('❌ Only the **Bot Owner** or **Community Admins** can manage Top.gg settings.');
        return;
    }
    const sub = interaction.options.getSubcommand(true);
    const hasToken = Boolean(process.env.TOPGG_TOKEN?.trim());
    if (sub === 'status') {
        const [s, voteLock] = await Promise.all([store.economy.getTopggSettings(guildId), checkLockAccess(store, guildId, 'vote')]);
        const url = resolveVotePageUrl(interaction, s.voteUrl);
        await interaction.editReply({
            embeds: [
                new EmbedBuilder()
                    .setColor(voteLock.state === 'unlock' ? 0x22c55e : voteLock.state === 'test' ? 0xf59e0b : 0x64748b)
                    .setTitle('🗳️ Top.gg Integration Status')
                    .setDescription(`• **State:** ${voteLock.state === 'unlock' ? '🟢 Unlocked' : voteLock.state === 'test' ? '🧪 Test Mode (Official Server Only)' : '🔒 Locked (Pending verification)'}\n` +
                    `• **Reward:** **${s.rewardBsc.toLocaleString()}** ${BSC_EMOJI} (Weekend 2x: ${s.weekendBonus ? 'ON' : 'OFF'})\n` +
                    `• **TOPGG_TOKEN:** ${hasToken ? '✅ Configured' : '❌ Missing in `.env`'}\n` +
                    `• **Vote URL:** ${url}`),
            ],
        });
        return;
    }
    if (sub === 'test_claim') {
        const target = interaction.options.getUser('player') ?? interaction.user;
        const claim = await store.economy.claimTopggVoteReward(guildId, target.id);
        await interaction.editReply(claim.ok
            ? `✅ Granted test Top.gg vote claim to <@${target.id}> (**+${claim.amount.toLocaleString()}** ${BSC_EMOJI}).`
            : `❌ ${claim.error}`);
        return;
    }
    const url = interaction.options.getString('url')?.trim();
    if (url && !isValidHttpUrl(url)) {
        await interaction.editReply('❌ Provide a valid `https://` Top.gg URL.');
        return;
    }
    const reward = interaction.options.getInteger('reward') ?? undefined;
    const weekendBonus = interaction.options.getBoolean('weekend_bonus') ?? undefined;
    const next = await store.economy.updateTopggSettings(guildId, {
        ...(reward !== undefined ? { rewardBsc: reward } : {}),
        ...(weekendBonus !== undefined ? { weekendBonus } : {}),
        ...(url ? { voteUrl: url } : {}),
    });
    await interaction.editReply(`✅ **Top.gg Settings Updated** *(Use \`/lock feature vote\` to lock/unlock/test)*\n` +
        `Reward: **${next.rewardBsc.toLocaleString()}** ${BSC_EMOJI} • Weekend 2x: ${next.weekendBonus ? 'ON' : 'OFF'}` +
        (!hasToken && next.unlocked ? '\n⚠️ Add `TOPGG_TOKEN=...` to `.env` before live player claims.' : ''));
}
