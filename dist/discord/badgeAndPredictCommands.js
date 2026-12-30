import { AttachmentBuilder, EmbedBuilder, MessageFlags } from 'discord.js';
import { HIDDEN_BADGE_DEFS, findHiddenBadgeDef } from '../engine/hiddenBadges.js';
import { BADGE_DEFS, computeUnlockedMilestoneBadgeIds } from '../engine/shopCatalog.js';
import { ALL_STADIUMS } from '../engine/venueHelper.js';
import { resolveSafeDisplayName } from '../renderers/avatarCache.js';
import { renderBadgesVaultCard } from '../renderers/badgesCardCanvas.js';
import { logAuditEvent } from './botLogBus.js';
import { getOptionalImage } from './imageHelper.js';
import { safeDefer, safeRespond } from './interactionReply.js';
import { hasBotPermission, isBotOwner } from './permissionHelper.js';
export async function handleBadgeAutocomplete(interaction, ownerIds) {
    const q = interaction.options.getFocused(true).value.trim().toLowerCase();
    const baseList = isBotOwner(interaction.user.id, ownerIds ?? new Set())
        ? [...BADGE_DEFS.filter((b) => b.category === 'staff'), ...HIDDEN_BADGE_DEFS.map((b) => ({ id: b.id, label: `[Secret] ${b.label}` }))]
        : BADGE_DEFS.filter((b) => b.category === 'staff');
    const choices = baseList.filter((b) => b.id.includes(q) || b.label.toLowerCase().includes(q))
        .slice(0, 25)
        .map((b) => ({ name: b.label, value: b.id }));
    await interaction.respond(choices);
}
export async function handleBadgesCommand(interaction, store, ownerIds) {
    const guildId = interaction.guildId;
    if (interaction.commandName === 'badges') {
        await interaction.deferReply();
        const target = interaction.options.getUser('player') ?? interaction.user;
        const [assigned, stats, badgesCover] = await Promise.all([
            store.economy.getBadges(guildId, target.id),
            store.getPlayerStats(guildId, target.id),
            getOptionalImage(store, guildId, 'badges_cover'),
        ]);
        const unlocked = new Set([...assigned, ...computeUnlockedMilestoneBadgeIds(stats)]);
        const unlockedSecrets = HIDDEN_BADGE_DEFS.filter((b) => unlocked.has(b.id));
        const earnedLines = [
            ...BADGE_DEFS.filter((b) => unlocked.has(b.id)).map((b) => `${b.emoji} **${b.label}**`),
            ...unlockedSecrets.map((b) => `${b.emoji} **${b.label}** *(Secret)*`),
        ];
        const publicLines = BADGE_DEFS.map((b) => `${b.emoji} **${b.label}**${unlocked.has(b.id) ? ' ✅' : ''}`);
        const secretSection = unlockedSecrets.length > 0
            ? `\n\n**🕵️ Unlocked Secret Badges (${unlockedSecrets.length})**\n${unlockedSecrets.map((b) => `${b.emoji} **${b.label}** ✅`).join('\n')}`
            : '';
        const allLines = `${publicLines.join('\n')}${secretSection}`;
        const safeName = resolveSafeDisplayName(target.displayName || target.globalName, target.username);
        const vaultPng = await renderBadgesVaultCard({ username: safeName, unlockedIds: unlocked, coverUrl: badgesCover });
        const file = new AttachmentBuilder(vaultPng, { name: `badges_${target.id}.png` });
        await interaction.editReply({
            embeds: [
                new EmbedBuilder()
                    .setColor(0x00a8fc)
                    .setTitle(`🏷️ ${safeName}'s Blitz Badges`)
                    .setDescription((earnedLines.length ? `**Unlocked:**\n${earnedLines.join('\n')}\n\n` : '*No badges earned yet.*\n\n') +
                    `**All Blitz Badges:**\n${allLines}`)
                    .setImage(`attachment://badges_${target.id}.png`),
            ],
            files: [file],
        });
        return;
    }
    // /badgeadmin
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const sub = interaction.options.getSubcommand(true);
    if (sub === 'secrets') {
        if (!isBotOwner(interaction.user.id, ownerIds)) {
            await interaction.editReply('❌ Only the **Bot Owner** can view hidden secret badges.');
            return;
        }
        const target = interaction.options.getUser('player');
        const [earned, visited] = target
            ? await Promise.all([store.economy.getBadges(guildId, target.id), store.economy.getVisitedStadiums(guildId, target.id)])
            : [[], []];
        const earnedSet = new Set(earned);
        const lines = HIDDEN_BADGE_DEFS.map((b) => `${b.emoji} **${b.label}** (\`${b.id}\`)${target ? (earnedSet.has(b.id) ? ' ✅' : ' 🔒') : ''}\n   └ *${b.secretRule}*`);
        const progressFooter = target
            ? `\n\n🏟️ **${target.username}'s Stadiums Visited:** ${visited.length}/${ALL_STADIUMS.length}`
            : '';
        await interaction.editReply({
            embeds: [
                new EmbedBuilder()
                    .setColor(0xfacc15)
                    .setTitle('🕵️ Owner Secret Badges Vault (Hidden from `/badges`)')
                    .setDescription(`${lines.join('\n')}${progressFooter}`),
            ],
        });
        return;
    }
    if (!(await hasBotPermission(guildId, interaction.user.id, 'community', store, ownerIds))) {
        await interaction.editReply('❌ Only the **Bot Owner** or **Community Admins** can manage badges.');
        return;
    }
    const target = interaction.options.getUser('player', true);
    const badgeId = interaction.options.getString('badge', true).toLowerCase();
    const hiddenDef = isBotOwner(interaction.user.id, ownerIds) ? findHiddenBadgeDef(badgeId) : undefined;
    const def = BADGE_DEFS.find((b) => b.id === badgeId) ?? hiddenDef;
    if (!def) {
        await interaction.editReply(`❌ Unknown badge \`${badgeId}\`.`);
        return;
    }
    if (sub === 'add') {
        await store.economy.addBadge(guildId, target.id, def.id, interaction.user.id);
        logAuditEvent('gift-logs', '🏷️ Badge Awarded', 0x22c55e, [`**Staff:** <@${interaction.user.id}> (\`${interaction.user.id}\`)`, `**Recipient:** ${target.username} — <@${target.id}>`, `**Badge:** ${def.label} (\`${def.id}\`)`]);
        await interaction.editReply(`✅ Awarded ${def.emoji} **${def.label}** to <@${target.id}>.`);
    }
    else {
        const ok = await store.economy.removeBadge(guildId, target.id, def.id);
        if (ok)
            logAuditEvent('gift-logs', '🗑️ Badge Removed', 0xf59e0b, [`**Staff:** <@${interaction.user.id}> (\`${interaction.user.id}\`)`, `**Target:** ${target.username} — <@${target.id}>`, `**Badge:** ${def.label} (\`${def.id}\`)`]);
        await interaction.editReply(ok ? `🗑️ Removed **${def.label}** from <@${target.id}>.` : `User didn't have **${def.label}**.`);
    }
}
export async function handlePredictCommand(interaction, store, ownerIds) {
    const guildId = interaction.guildId;
    const cmd = interaction.commandName;
    const sub = interaction.options.getSubcommand(true);
    if (cmd === 'predict') {
        const deferred = await safeDefer(interaction, sub === 'submit');
        if (sub === 'list') {
            const list = await store.economy.listPredictions(guildId);
            const desc = list.length
                ? list
                    .map((m) => {
                    const tag = m.status === 'OPEN' ? '✅ Active' : m.status === 'RESOLVED' ? `🏁 Resolved (${m.correctAnswers?.join(' | ')})` : '🔒 Closed';
                    const qLines = m.questions.map((q, idx) => `   ${idx + 1}. ${q.prompt}`).join('\n');
                    return `ID \`${m.id}\` | **${m.title}** — ${tag}\n${qLines}`;
                })
                    .join('\n\n')
                : '*No prediction matches created yet.*';
            await safeRespond(interaction, { embeds: [new EmbedBuilder().setColor(0x2f81f7).setTitle('🔮 Prediction Matches').setDescription(desc.slice(0, 4000))] }, deferred);
            return;
        }
        if (sub === 'leaderboard') {
            const rows = await store.economy.getPredictionLeaderboard(guildId, 15);
            const desc = rows.length
                ? rows.map((r, i) => `**${i + 1}.** <@${r.userId}> — **${r.points}** pts (${r.entriesCount} entries)`).join('\n')
                : '*No prediction entries scored yet.*';
            await safeRespond(interaction, { embeds: [new EmbedBuilder().setColor(0x2f81f7).setTitle('🔮 Predictions Leaderboard!').setDescription(desc)] }, deferred);
            return;
        }
        const matchId = interaction.options.getInteger('match_id', true);
        const answers = interaction.options
            .getString('answers', true)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        const res = await store.economy.submitPrediction(guildId, matchId, interaction.user.id, answers);
        await safeRespond(interaction, {
            content: res.ok ? `✅ Prediction locked in for match **#${matchId}**: \`${answers.join(', ')}\`` : `❌ ${res.error}`,
            flags: MessageFlags.Ephemeral,
        }, deferred);
        return;
    }
    // /predictadmin
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!(await hasBotPermission(guildId, interaction.user.id, 'community', store, ownerIds))) {
        await interaction.editReply('❌ Only the **Bot Owner** or **Community Admins** can manage predictions.');
        return;
    }
    if (sub === 'create') {
        const title = interaction.options.getString('title', true);
        const prompts = interaction.options
            .getString('questions', true)
            .split('|')
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 5);
        const created = await store.economy.createPrediction(guildId, title, prompts.map((prompt) => ({ prompt, options: [] })), interaction.user.id);
        await interaction.editReply(`✅ Created Prediction #${created.id}: **${title}** with ${created.questions.length} question(s).`);
        return;
    }
    const matchId = interaction.options.getInteger('match_id', true);
    const correctAnswers = interaction.options
        .getString('answers', true)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    const res = await store.economy.resolvePrediction(guildId, matchId, correctAnswers);
    await interaction.editReply(res.ok ? `✅ Match #${matchId} resolved! Scored **${res.participants}** participant(s) (6 PP per right answer).` : `❌ ${res.error}`);
}
