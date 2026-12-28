import { AttachmentBuilder, EmbedBuilder, MessageFlags } from 'discord.js';
import { BADGE_DEFS, computeUnlockedMilestoneBadgeIds } from '../engine/shopCatalog.js';
import { resolveSafeDisplayName } from '../renderers/avatarCache.js';
import { renderBadgesVaultCard } from '../renderers/badgesCardCanvas.js';
import { getOptionalImage } from './imageHelper.js';
import { hasBotPermission } from './permissionHelper.js';
export async function handleBadgeAutocomplete(interaction) {
    const q = interaction.options.getFocused(true).value.trim().toLowerCase();
    const choices = BADGE_DEFS.filter((b) => b.category === 'staff' && (b.id.includes(q) || b.label.toLowerCase().includes(q)))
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
        const earnedLines = BADGE_DEFS.filter((b) => unlocked.has(b.id)).map((b) => `${b.emoji} **${b.label}**`);
        const allLines = BADGE_DEFS.map((b) => `${b.emoji} **${b.label}**${unlocked.has(b.id) ? ' ✅' : ''}`).join('\n');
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
    if (!(await hasBotPermission(guildId, interaction.user.id, 'community', store, ownerIds))) {
        await interaction.editReply('❌ Only the **Bot Owner** or **Community Admins** can manage badges.');
        return;
    }
    const sub = interaction.options.getSubcommand(true);
    const target = interaction.options.getUser('player', true);
    const badgeId = interaction.options.getString('badge', true).toLowerCase();
    const def = BADGE_DEFS.find((b) => b.id === badgeId);
    if (!def) {
        await interaction.editReply(`❌ Unknown badge \`${badgeId}\`.`);
        return;
    }
    if (sub === 'add') {
        await store.economy.addBadge(guildId, target.id, def.id, interaction.user.id);
        await interaction.editReply(`✅ Awarded ${def.emoji} **${def.label}** to <@${target.id}>.`);
    }
    else {
        const ok = await store.economy.removeBadge(guildId, target.id, def.id);
        await interaction.editReply(ok ? `🗑️ Removed **${def.label}** from <@${target.id}>.` : `User didn't have **${def.label}**.`);
    }
}
export async function handlePredictCommand(interaction, store, ownerIds) {
    const guildId = interaction.guildId;
    const cmd = interaction.commandName;
    const sub = interaction.options.getSubcommand(true);
    if (cmd === 'predict') {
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
            await interaction.reply({ embeds: [new EmbedBuilder().setColor(0x2f81f7).setTitle('🔮 Prediction Matches').setDescription(desc.slice(0, 4000))] });
            return;
        }
        if (sub === 'leaderboard') {
            const rows = await store.economy.getPredictionLeaderboard(guildId, 15);
            const desc = rows.length
                ? rows.map((r, i) => `**${i + 1}.** <@${r.userId}> — **${r.points}** pts (${r.entriesCount} entries)`).join('\n')
                : '*No prediction entries scored yet.*';
            await interaction.reply({ embeds: [new EmbedBuilder().setColor(0x2f81f7).setTitle('🔮 Predictions Leaderboard!').setDescription(desc)] });
            return;
        }
        const matchId = interaction.options.getInteger('match_id', true);
        const answers = interaction.options
            .getString('answers', true)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        const res = await store.economy.submitPrediction(guildId, matchId, interaction.user.id, answers);
        await interaction.reply({
            content: res.ok ? `✅ Prediction locked in for match **#${matchId}**: \`${answers.join(', ')}\`` : `❌ ${res.error}`,
            flags: MessageFlags.Ephemeral,
        });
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
