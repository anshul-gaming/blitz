import { EmbedBuilder, MessageFlags } from 'discord.js';
import { BSC_EMOJI, TOKEN_EMOJI } from '../engine/shopCatalog.js';
import { DEFAULT_GIVE_LIMIT_BSC, DAY_MS, MONTH_MS, VOTE_COOLDOWN_MS, WEEK_MS } from '../storage/economyLogic.js';
import { logAdminRoleChange, logAuditEvent, logBlacklistChange, logCurrencyUpdate } from './botLogBus.js';
import { formatPermissionTags, grantBotAccess, hasAnyBotPermission, hasBotPermission, isBotOwner, resolveRoleTitle, revokeBotAccess, } from './permissionHelper.js';
export async function hasEconAdminPower(guildId, userId, store, ownerIds) {
    return hasBotPermission(guildId, userId, 'coins', store, ownerIds);
}
export async function handleEconAdminCommand(interaction, store, ownerIds) {
    const guildId = interaction.guildId;
    const sub = interaction.options.getSubcommand(true);
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const isOwner = isBotOwner(interaction.user.id, ownerIds);
    const canViewEcon = await hasAnyBotPermission(guildId, interaction.user.id, ['coins', 'shop', 'blacklist', 'moderation', 'limit'], store, ownerIds);
    if (sub === 'admin') {
        const action = interaction.options.getString('action', true);
        if (action === 'list') {
            if (!canViewEcon)
                return void interaction.editReply('❌ Owner / Economy Staff only.');
            const staff = (await store.listUserPermissions(guildId)).filter((r) => !ownerIds.has(r.userId) &&
                (r.permissions.includes('coins') ||
                    r.permissions.includes('shop') ||
                    r.permissions.includes('blacklist') ||
                    r.permissions.includes('moderation')));
            const staffLines = staff.length
                ? staff.map((r) => `• <@${r.userId}> — **${resolveRoleTitle(r.permissions)}** (${formatPermissionTags(r.permissions)})`).join('\n')
                : '*None — Owner can grant via `/botadmin grant` or `/econadmin admin`.*';
            await interaction.editReply({
                embeds: [
                    new EmbedBuilder()
                        .setColor(0xfacc15)
                        .setTitle('💼 Economy & Shop Hierarchy')
                        .setDescription(`**Owners (All Powers):** ${[...ownerIds].map((id) => `<@${id}>`).join(' ') || 'Auto-detected'}\n\n` +
                        `**Delegated Economy / Shop / Mod Staff:**\n${staffLines}`),
                ],
            });
            return;
        }
        if (!isOwner)
            return void interaction.editReply('❌ Only **Bot Owners** can add or remove Economy & Shop managers.');
        const target = interaction.options.getUser('user');
        if (!target || target.bot)
            return void interaction.editReply('❌ Pick a valid user.');
        if (ownerIds.has(target.id))
            return void interaction.editReply('👑 Bot Owners already have full powers.');
        if (action === 'add') {
            await grantBotAccess(guildId, target.id, 'econ_shop', interaction.user.id, store);
            logAdminRoleChange({ action: 'Add', ownerName: interaction.user.username, ownerId: interaction.user.id, targetName: target.username, targetId: target.id, details: 'Economy & Shop via /econadmin admin' });
            await interaction.editReply(`✅ Granted <@${target.id}> **Economy & Shop** access (Coins + Shop Avatars/Banners).`);
        }
        else {
            const res = await revokeBotAccess(guildId, target.id, 'econ_shop', interaction.user.id, store);
            if (res.hadAny)
                logAdminRoleChange({ action: 'Remove', ownerName: interaction.user.username, ownerId: interaction.user.id, targetName: target.username, targetId: target.id, details: 'Economy & Shop revoked via /econadmin admin' });
            await interaction.editReply(res.hadAny ? `🗑️ Removed Economy & Shop access from <@${target.id}>.` : `<@${target.id}> didn't have Economy & Shop access.`);
        }
        return;
    }
    if (sub === 'reset') {
        if (!isOwner)
            return void interaction.editReply('❌ Only **Bot Owners** can wipe global bot data.');
        const confirm = interaction.options.getString('confirm', true).trim();
        if (confirm !== 'CONFIRM')
            return void interaction.editReply('❌ Type exact `CONFIRM` to execute data reset.');
        const scope = interaction.options.getString('scope', true);
        await store.economy.resetGuildData(guildId, scope);
        logAuditEvent('config-logs', 'Global Data Reset Executed', 0xef4444, [`**Owner:** <@${interaction.user.id}> (\`${interaction.user.id}\`)`, `**Scope:** \`${scope}\``]);
        await interaction.editReply(`🧹 **Reset Complete (\`${scope}\`)!** GIFs, presets & admins were preserved.`);
        return;
    }
    if (sub === 'balance') {
        if (!(await hasBotPermission(guildId, interaction.user.id, 'coins', store, ownerIds))) {
            return void interaction.editReply('❌ Only the **Bot Owner** or **Coin Managers** can edit balances.');
        }
        const action = interaction.options.getString('action', true);
        const target = interaction.options.getUser('player', true);
        const cash = interaction.options.getInteger('cash') ?? undefined;
        const tokens = interaction.options.getInteger('tokens') ?? undefined;
        if (cash !== undefined && (!Number.isSafeInteger(cash) || Math.abs(cash) > 1_000_000_000_000_000)) {
            return void interaction.editReply('❌ Cash amount must be at most **1,000,000,000,000,000** BFC.');
        }
        if (tokens !== undefined && (!Number.isSafeInteger(tokens) || Math.abs(tokens) > 2_000_000_000)) {
            return void interaction.editReply('❌ Tokens amount must be at most **2,000,000,000**.');
        }
        const econ = action === 'set'
            ? await store.economy.setEconomyBalance(guildId, target.id, { cash, tokens })
            : await store.economy.addCash(guildId, target.id, (action === 'remove' ? -1 : 1) * (cash ?? 0), (action === 'remove' ? -1 : 1) * (tokens ?? 0));
        logCurrencyUpdate({
            username: target.username,
            userId: target.id,
            action: action === 'set' ? 'Set' : action === 'remove' ? 'Remove' : 'Add',
            amountText: `${cash !== undefined ? `💵 ${cash.toLocaleString()} ` : ''}${tokens !== undefined ? `🪙 ${tokens.toLocaleString()}` : ''}`.trim() || '0',
            balanceText: `💵 ${econ.cash.toLocaleString()} • 🪙 ${econ.tokens.toLocaleString()}`,
            reason: `/econadmin balance by ${interaction.user.username} (${interaction.user.id})`,
        });
        await interaction.editReply(`✅ Updated <@${target.id}>: **${econ.cash.toLocaleString()}** ${BSC_EMOJI} • **${econ.tokens.toLocaleString()}** ${TOKEN_EMOJI}`);
        return;
    }
    if (sub === 'blacklist') {
        if (!(await hasBotPermission(guildId, interaction.user.id, 'blacklist', store, ownerIds))) {
            return void interaction.editReply('❌ Only the **Bot Owner** or **Blacklist Managers** can manage the blacklist.');
        }
        const action = interaction.options.getString('action', true);
        if (action === 'list') {
            const list = await store.economy.listBlacklist(guildId);
            const lines = list.length ? list.map((b) => `• <@${b.userId}> — ${b.reason ?? 'No reason'}`).join('\n') : '*No blacklisted users.*';
            await interaction.editReply({ embeds: [new EmbedBuilder().setColor(0xef4444).setTitle('🚫 Blacklisted Users').setDescription(lines.slice(0, 4000))] });
            return;
        }
        const target = interaction.options.getUser('player');
        if (!target)
            return void interaction.editReply('❌ Specify a `player`.');
        if (action === 'add') {
            if (ownerIds.has(target.id))
                return void interaction.editReply('❌ Cannot blacklist a Bot Owner.');
            const reason = interaction.options.getString('reason')?.trim() ?? null;
            await store.economy.addBlacklist(guildId, target.id, reason, interaction.user.id);
            logBlacklistChange({ action: 'Add', moderatorName: interaction.user.username, moderatorId: interaction.user.id, targetId: target.id, reason });
            await interaction.editReply(`🚫 Blacklisted <@${target.id}>${reason ? ` (${reason})` : ''}.`);
        }
        else {
            const ok = await store.economy.removeBlacklist(guildId, target.id);
            if (ok)
                logBlacklistChange({ action: 'Remove', moderatorName: interaction.user.username, moderatorId: interaction.user.id, targetId: target.id });
            await interaction.editReply(ok ? `✅ Removed <@${target.id}> from blacklist.` : `<@${target.id}> is not blacklisted.`);
        }
        return;
    }
    if (sub === 'limit') {
        if (!(await hasAnyBotPermission(guildId, interaction.user.id, ['limit', 'moderation'], store, ownerIds))) {
            return void interaction.editReply('❌ Only the **Bot Owner**, **Limit Managers**, or **Moderators** can toggle `/econadmin limit`.');
        }
        const enabled = interaction.options.getBoolean('enabled', true);
        const maxAmt = interaction.options.getInteger('max_amount') ?? undefined;
        const gs = await store.economy.updateGuildSettings(guildId, {
            giveLimitEnabled: enabled,
            ...(maxAmt !== undefined ? { giveLimitAmount: maxAmt } : {}),
        });
        const cap = gs.giveLimitAmount ?? DEFAULT_GIVE_LIMIT_BSC;
        await interaction.editReply(gs.giveLimitEnabled !== false
            ? `🟡 **Give Limit ON** • Players can \`/give\` up to **${cap.toLocaleString()}** ${BSC_EMOJI} per transfer (**10m** cooldown).`
            : `🟢 **Give Limit OFF** • Players can \`/give\` **any amount** to another player (**10m** cooldown still active).`);
        return;
    }
    if (!(await hasBotPermission(guildId, interaction.user.id, 'moderation', store, ownerIds))) {
        return void interaction.editReply('❌ Only the **Bot Owner** or **Moderators** can toggle 5v5 mode.');
    }
    // fivevfive
    const enabled = interaction.options.getBoolean('enabled', true);
    const gs = await store.economy.updateGuildSettings(guildId, { fiveVFiveEnabled: enabled });
    await interaction.editReply(gs.fiveVFiveEnabled ? '✅ **5v5 Match Mode UNLOCKED** in `/create`!' : '🔒 **5v5 Match Mode LOCKED** (3v3 focused).');
}
export async function handleRemindersCommand(interaction, store) {
    const guildId = interaction.guildId;
    const userId = interaction.user.id;
    const state = interaction.options.getString('state') ?? 'status';
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (state === 'status') {
        const enabled = await store.economy.getReminderEnabled(guildId, userId);
        await interaction.editReply(`🔔 DM Cooldown Reminders are **${enabled ? 'ON' : 'OFF'}**.\nRun \`/reminders state:on\` or \`/reminders state:off\` to toggle.`);
        return;
    }
    const enable = state === 'on';
    await store.economy.setReminderEnabled(guildId, userId, enable);
    if (!enable) {
        await interaction.editReply('🔕 **DM Cooldown Reminders turned OFF.**');
        return;
    }
    const now = Date.now();
    const [econ, voteRec, voteSet] = await Promise.all([
        store.economy.getEconomy(guildId, userId, now),
        store.economy.getTopggVote(guildId, userId),
        store.economy.getTopggSettings(guildId),
    ]);
    if (econ.lastDailyAt > 0 && econ.lastDailyAt + DAY_MS > now) {
        await store.economy.scheduleReminder(guildId, userId, 'daily', econ.lastDailyAt + DAY_MS);
    }
    if (econ.lastWeeklyAt > 0 && econ.lastWeeklyAt + WEEK_MS > now) {
        await store.economy.scheduleReminder(guildId, userId, 'weekly', econ.lastWeeklyAt + WEEK_MS);
    }
    if (econ.lastMonthlyAt > 0 && econ.lastMonthlyAt + MONTH_MS > now) {
        await store.economy.scheduleReminder(guildId, userId, 'monthly', econ.lastMonthlyAt + MONTH_MS);
    }
    if (voteSet.unlocked && voteRec.lastVoteAt > 0 && voteRec.lastVoteAt + VOTE_COOLDOWN_MS > now) {
        await store.economy.scheduleReminder(guildId, userId, 'vote', voteRec.lastVoteAt + VOTE_COOLDOWN_MS);
    }
    await interaction.editReply('🔔 **DM Cooldown Reminders turned ON!** You will get a DM when Daily, Weekly, Monthly, or Vote resets.');
}
