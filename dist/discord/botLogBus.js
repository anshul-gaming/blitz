import { buildAdminRoleLogEmbed, buildAuditEmbed, buildAutoSpamLogEmbed, buildBlacklistLogEmbed, buildCommandLogEmbed, buildCurrencyLogEmbed, buildGuildLifecycleEmbed, buildMatchLogEmbed, buildShardLogEmbed, } from './botLogFormatters.js';
let activeSink = null;
export function setBotLogSink(sink) {
    activeSink = sink;
}
export function emitBotLog(channelKey, payload) {
    try {
        activeSink?.(channelKey, payload);
    }
    catch { /* never let telemetry impact user commands */ }
}
export function logGuildEvent(kind, guild, totals) {
    emitBotLog(kind === 'join' ? 'guild-join-logs' : 'guild-leave-logs', {
        embeds: [buildGuildLifecycleEmbed(kind, guild, totals)],
    });
}
export function logCurrencyUpdate(p) {
    emitBotLog('currency-logs', { embeds: [buildCurrencyLogEmbed(p)] });
}
export function logCommandOutcome(p) {
    emitBotLog(p.ok ? 'command-logs' : 'command-error-logs', { embeds: [buildCommandLogEmbed(p)] });
}
export function logMatchSummary(match, kind, guildName, actorId) {
    const embed = buildMatchLogEmbed(match, kind, guildName, actorId);
    emitBotLog('match-logs', { embeds: [embed] });
    if (match.tournamentName || match.twoLeg) {
        emitBotLog('tournament-logs', { embeds: [embed] });
    }
}
export function logBlacklistChange(p) {
    emitBotLog('blacklist-add-remove-logs', { embeds: [buildBlacklistLogEmbed(p)] });
}
export function logAutoSpam(p) {
    emitBotLog(p.scope === 'user' ? 'autospammer-blacklist-logs' : 'autoguild-spam-blacklist-logs', {
        embeds: [buildAutoSpamLogEmbed(p)],
    });
}
export function logAdminRoleChange(p) {
    emitBotLog(p.action === 'Add' ? 'admin-add-logs' : 'admin-remove-logs', {
        embeds: [buildAdminRoleLogEmbed(p)],
    });
}
export function logShardEvent(shardId, status, color, detail) {
    emitBotLog('shard-logs', { embeds: [buildShardLogEmbed(shardId, status, color, detail)] });
}
export function logAuditEvent(channelKey, title, color, lines) {
    emitBotLog(channelKey, { embeds: [buildAuditEmbed(title, color, lines)] });
}
export function logMatchEconomyBatch(match, payouts) {
    const positive = payouts.filter((p) => p.bfc > 0);
    if (positive.length > 0) {
        const summary = positive.map((p) => `• <@${p.userId}> (${p.username}): +**${p.bfc.toLocaleString()}** BFC`).join('\n');
        logAuditEvent('currency-logs', `Match Economy Payouts • ${match.id}`, 0x22c55e, [
            `**Match:** **${match.teams[1].name}** \`${match.teams[1].score}-${match.teams[2].score}\` **${match.teams[2].name}** (<#${match.channelId}>)`,
            summary,
        ]);
    }
    const allQuests = payouts.flatMap((p) => p.questLines);
    if (allQuests.length > 0) {
        logAuditEvent('currency-logs', `Quest Completions • Match ${match.id}`, 0x0ea5e9, allQuests);
    }
}
