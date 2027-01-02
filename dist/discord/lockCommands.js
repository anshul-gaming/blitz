import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { OFFICIAL_TEST_GUILD_ID, } from '../engine/constants.js';
import { BSC_EMOJI } from '../engine/shopCatalog.js';
import { DEFAULT_GIVE_LIMIT_BSC } from '../storage/economyLogic.js';
import { logAuditEvent } from './botLogBus.js';
import { hasAnyBotPermission, hasAnyBotStaffAccess, hasBotPermission } from './permissionHelper.js';
const LOCK_KEY_PREFIX = 'lock:';
export const DEFAULT_LOCK_STATES = {
    pen: 'unlock',
    arcade: 'test',
    '1v1': 'test',
    '5v5': 'lock',
    vote: 'lock',
    fantasy: 'lock',
    give_limit: 'lock',
};
export const LOCK_LABELS = {
    pen: 'Penalty 1v1 (/penalty & /minigame penalty)',
    arcade: 'Arcade 1v1 (/minigame arcade)',
    '1v1': '1v1 Full Match (/minigame full1v1)',
    '5v5': '5v5 Match Mode (/create size:5v5)',
    vote: 'Top.gg Voting (/vote)',
    fantasy: 'Fantasy League (/fantasy)',
    give_limit: '/give Transfer Cap',
};
const STATE_CHOICES = [
    { name: '🟢 Unlock (Open Everywhere)', value: 'unlock' },
    { name: '🧪 Test Mode (Server 1586305180650053645 Only)', value: 'test' },
    { name: '🔒 Lock (Disabled Everywhere)', value: 'lock' },
];
export const lockCommandBuilder = new SlashCommandBuilder()
    .setName('lock')
    .setDescription('Lock, unlock, or enable Testing Mode (1586305180650053645) for game modes & features')
    .addSubcommand((s) => s
    .setName('mode')
    .setDescription('Lock, unlock, or set Testing Mode for a game mode')
    .addStringOption((o) => o
    .setName('mode')
    .setDescription('Target game mode')
    .setRequired(true)
    .addChoices({ name: 'Penalty 1v1 (/penalty & /minigame penalty)', value: 'pen' }, { name: 'Arcade 1v1 (/minigame arcade)', value: 'arcade' }, { name: '1v1 Full Match (/minigame full1v1)', value: '1v1' }, { name: '5v5 Match Mode (/create size:5v5)', value: '5v5' }))
    .addStringOption((o) => o.setName('state').setDescription('Lock state').setRequired(true).addChoices(...STATE_CHOICES)))
    .addSubcommand((s) => s
    .setName('feature')
    .setDescription('Lock, unlock, or set Testing Mode for bot features')
    .addStringOption((o) => o
    .setName('feature')
    .setDescription('Target feature')
    .setRequired(true)
    .addChoices({ name: 'Top.gg Voting (/vote)', value: 'vote' }, { name: 'Fantasy League (/fantasy)', value: 'fantasy' }, { name: '/give Transfer Cap (lock=cap on, unlock=unlimited)', value: 'give_limit' }))
    .addStringOption((o) => o.setName('state').setDescription('Lock state').setRequired(true).addChoices(...STATE_CHOICES))
    .addIntegerOption((o) => o.setName('max_amount').setDescription('Optional /give cap BFC when capped (default 30000)').setRequired(false).setMinValue(1000)))
    .addSubcommand((s) => s.setName('status').setDescription('View lock, unlock & test mode status across all modes and features'));
function parseLockState(raw) {
    return raw === 'unlock' || raw === 'test' || raw === 'lock' ? raw : null;
}
export function evaluateLockAccess(target, state, guildId) {
    if (state === 'unlock')
        return { allowed: true };
    const label = LOCK_LABELS[target];
    if (state === 'test') {
        if (guildId === OFFICIAL_TEST_GUILD_ID)
            return { allowed: true };
        return {
            allowed: false,
            reason: `🧪 **${label} is currently in Testing Mode** and only works in the Official Blitz Football server (\`${OFFICIAL_TEST_GUILD_ID}\`) right now.`,
        };
    }
    return {
        allowed: false,
        reason: `🔒 **${label} is currently locked** for maintenance or updates. Please try again later.`,
    };
}
export async function getLockState(store, guildId, target) {
    const stored = parseLockState(await store.getBotSetting?.(`${LOCK_KEY_PREFIX}${target}`).catch(() => null));
    if (target === '5v5') {
        const gs = await store.economy.getGuildSettings(guildId);
        if (!gs.fiveVFiveEnabled)
            return 'lock';
        return stored === 'test' ? 'test' : 'unlock';
    }
    if (target === 'vote') {
        const ts = await store.economy.getTopggSettings(guildId);
        if (!ts.unlocked)
            return 'lock';
        return stored === 'test' ? 'test' : 'unlock';
    }
    if (target === 'fantasy') {
        const fs = await store.economy.getFantasySettings(guildId);
        if (!fs.enabled)
            return 'lock';
        return stored === 'test' ? 'test' : 'unlock';
    }
    if (target === 'give_limit') {
        const gs = await store.economy.getGuildSettings(guildId);
        if (gs.giveLimitEnabled === false)
            return 'unlock';
        return stored === 'test' ? 'test' : 'lock';
    }
    return stored ?? DEFAULT_LOCK_STATES[target];
}
export async function checkLockAccess(store, guildId, target) {
    const state = await getLockState(store, guildId, target);
    const res = evaluateLockAccess(target, state, guildId);
    return res.allowed ? { allowed: true, state } : { allowed: false, state, reason: res.reason };
}
export async function setLockState(store, guildId, target, next, actorId, maxAmount) {
    const prev = await getLockState(store, guildId, target);
    await store.setBotSetting?.(`${LOCK_KEY_PREFIX}${target}`, next, actorId);
    if (target === '5v5') {
        await store.economy.updateGuildSettings(guildId, { fiveVFiveEnabled: next !== 'lock' });
    }
    else if (target === 'vote') {
        await store.economy.updateTopggSettings(guildId, { unlocked: next !== 'lock' });
    }
    else if (target === 'fantasy') {
        await store.economy.setFantasyEnabled(guildId, next !== 'lock');
    }
    else if (target === 'give_limit') {
        await store.economy.updateGuildSettings(guildId, {
            giveLimitEnabled: next !== 'unlock',
            ...(maxAmount !== undefined ? { giveLimitAmount: maxAmount } : {}),
        });
    }
    return { prev, next };
}
function formatStateBadge(state, extra = '') {
    const base = state === 'unlock'
        ? '🟢 **Unlocked** *(All servers)*'
        : state === 'test'
            ? `🧪 **Test Mode** *(Server \`${OFFICIAL_TEST_GUILD_ID}\` only)*`
            : '🔒 **Locked** *(All servers)*';
    return extra ? `${base} • ${extra}` : base;
}
export async function handleLockCommand(interaction, store, ownerIds) {
    const guildId = interaction.guildId;
    const sub = interaction.options.getSubcommand(true);
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (sub === 'status') {
        if (!(await hasAnyBotStaffAccess(guildId, interaction.user.id, store, ownerIds))) {
            return void interaction.editReply('❌ Only the **Bot Owner** or delegated staff can view lock statuses.');
        }
        const keys = ['pen', 'arcade', '1v1', '5v5', 'vote', 'fantasy', 'give_limit'];
        const [states, gs] = await Promise.all([
            Promise.all(keys.map(async (k) => [k, await getLockState(store, guildId, k)])),
            store.economy.getGuildSettings(guildId),
        ]);
        const map = Object.fromEntries(states);
        const cap = gs.giveLimitAmount ?? DEFAULT_GIVE_LIMIT_BSC;
        const capNote = map.give_limit === 'unlock' ? 'Unlimited' : `Max **${cap.toLocaleString()}** ${BSC_EMOJI}`;
        await interaction.editReply({
            embeds: [
                new EmbedBuilder()
                    .setColor(0x0ea5e9)
                    .setTitle('🔐 Blitz Football Lock & Test Mode Status')
                    .setDescription(`**Testing Server ID:** \`${OFFICIAL_TEST_GUILD_ID}\``)
                    .addFields({
                    name: '🎮 Game Modes',
                    value: ['pen', 'arcade', '1v1', '5v5']
                        .map((k) => `• **${LOCK_LABELS[k]}:** ${formatStateBadge(map[k])}`)
                        .join('\n'),
                }, {
                    name: '⚙️ Global Features',
                    value: ['vote', 'fantasy', 'give_limit']
                        .map((k) => `• **${LOCK_LABELS[k]}:** ${formatStateBadge(map[k], k === 'give_limit' ? capNote : '')}`)
                        .join('\n'),
                }),
            ],
        });
        return;
    }
    const target = (sub === 'mode'
        ? interaction.options.getString('mode', true)
        : interaction.options.getString('feature', true));
    const next = interaction.options.getString('state', true);
    const maxAmount = sub === 'feature' ? (interaction.options.getInteger('max_amount') ?? undefined) : undefined;
    if (sub === 'mode') {
        if (!(await hasBotPermission(guildId, interaction.user.id, 'moderation', store, ownerIds))) {
            return void interaction.editReply('❌ Only the **Bot Owner** or **Moderators** can lock/unlock game modes.');
        }
    }
    else if (target === 'give_limit') {
        if (!(await hasAnyBotPermission(guildId, interaction.user.id, ['limit', 'moderation'], store, ownerIds))) {
            return void interaction.editReply('❌ Only the **Bot Owner**, **Limit Managers**, or **Moderators** can toggle `/give` limits.');
        }
    }
    else if (!(await hasBotPermission(guildId, interaction.user.id, 'community', store, ownerIds))) {
        return void interaction.editReply('❌ Only the **Bot Owner** or **Community Admins** can toggle this feature.');
    }
    const { prev } = await setLockState(store, guildId, target, next, interaction.user.id, maxAmount);
    logAuditEvent('config-logs', 'Lock State Updated', next === 'unlock' ? 0x22c55e : next === 'test' ? 0xf59e0b : 0xef4444, [
        `**Target:** ${LOCK_LABELS[target]} (\`${target}\`)`,
        `**State:** \`${prev}\` → \`${next}\``,
        `**Admin:** <@${interaction.user.id}> (\`${interaction.user.id}\`)`,
    ]);
    const extra = target === 'give_limit' && next !== 'unlock'
        ? ` *(Cap: ${(maxAmount ?? (await store.economy.getGuildSettings(guildId)).giveLimitAmount ?? DEFAULT_GIVE_LIMIT_BSC).toLocaleString()} ${BSC_EMOJI})*`
        : '';
    await interaction.editReply(`🔐 **${LOCK_LABELS[target]}** is now ${formatStateBadge(next)}${extra}`);
}
