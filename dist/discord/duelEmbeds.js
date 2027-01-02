import { AttachmentBuilder, EmbedBuilder } from 'discord.js';
import { formatMatchMinuteHeadline, turnToMinute } from '../engine/clock.js';
import { getDuelOptionSet } from '../engine/stateMachine.js';
import { ASSIST_EMOJI, GOAL_EMOJI } from '../engine/shopCatalog.js';
import { UI_THEME } from '../renderers/broadcastTheme.js';
import { renderDuelVsCard } from '../renderers/duelCardCanvas.js';
import { attachGifToPayload } from './gifHelper.js';
import { buildMatchShootoutOutcomePayload } from './shootoutEmbeds.js';
import { findActorSlot, formatPlayerMention, stripPeriodBannerLines } from './turnCommentary.js';
import { buildActivePhasePayload } from './turnEmbeds.js';
const COMPACT_TITLES = {
    kickoff: 'Kick-Off',
    kickoff_mid: 'Kick-Off',
    kickoff_def: 'Kick-Off',
    dribble: 'Dribbled Past',
    dribble_shot: 'Dribble & Shot',
    dribble_shot_save: 'Shot Saved',
    keep: 'Held Possession',
    keep_hold: 'Hold-Up Play',
    steam_through: 'Midfield Drive',
    whip_cross: 'Cross Delivered',
    pass: 'Pass Completed',
    pass_to_atk: 'Pass to Attack',
    pass_to_mid: 'Pass to Midfield',
    pass_to_def: 'Reset to Defense',
    long_pass_to_atk: 'Long Ball',
    through_pass: 'Through Ball',
    through_pass_to_def: 'Overlap Pass',
    pass_back: 'Back Pass',
    pass_right: 'Wing Switch',
    pass_left: 'Wing Switch',
    shot_clear: 'Cleared',
    tackle_win: 'Tackle Won',
    foul_card: 'Foul · Warning Card',
    interception: 'Intercepted',
    corner_interception: 'Corner Cleared',
    possession_forfeited_def: 'Turnover (Timed Out)',
    possession_forfeited_atk: 'Turnover (Timed Out)',
    long_shot: 'Long Shot',
    timed_shot: 'Timed Shot',
    shot: 'Shot Taken',
    shot_missed: 'Shot Missed (AFK)',
    kicking: 'Shot Taken',
    corner_wasted: 'Set Piece Wasted (AFK)',
    free_kick_taken: 'Direct Free Kick',
    free_kick_cross: 'Indirect Free Kick',
    free_kick_cross_cleared: 'Free Kick Cleared',
    free_kick_save: 'Free Kick Saved',
    free_kick: 'Free Kick Goal!',
    free_kick_header_goal: 'Free Kick Header Goal!',
    penalty: 'Penalty Scored!',
    penalty_save: 'Penalty Saved',
    corner: 'Corner Kick',
    corner_crossed: 'Corner Delivered',
    corner_cleared: 'Corner Cleared',
    corner_header: 'Corner Header Goal!',
    save: 'Shot Saved',
    longshot_save: 'Long Shot Saved',
    corner_save: 'Parried for a Corner',
    dribble_shot_corner: 'Deflected to Corner',
    goal: 'GOAL!',
    long_shot_goal: 'LONG SHOT GOAL!',
    timed_shot_goal: 'TIMED SHOT GOAL!',
    sub: 'Substitution',
};
const GUESS_NOTE_RE = /\s*(?:\*?\(🛡️|🛡️)\s*([^*\n]+?)\s+guessed\s+\*\*([^*\n]+?)\*\*\)?\*?/gi;
export function splitActionAndGuess(events) {
    const guesses = [];
    const cleanedLines = events
        .map((line) => line
        .replace(GUESS_NOTE_RE, (_m, name, choice) => {
        guesses.push(`🛡️ ${name.trim()}: **${choice.trim()}**`);
        return '';
    })
        .trim())
        .filter(Boolean);
    return {
        actionText: cleanedLines.join('\n\n') || 'Action resolved.',
        guessText: guesses.length ? guesses.join(' · ') : null,
    };
}
export function buildTurnOutcomePayload(match, res, gifUrl) {
    if (res.shootoutKickResult) {
        return buildMatchShootoutOutcomePayload(match, res.shootoutKickResult, gifUrl);
    }
    const clockLabel = formatMatchMinuteHeadline(match);
    const filteredEvents = stripPeriodBannerLines(res.events);
    const sourceEvents = filteredEvents.length ? filteredEvents : res.events;
    const isGuessOnlyFeedback = !gifUrl && sourceEvents.length > 0 && sourceEvents.every((e) => e.trimStart().startsWith('❌'));
    if (isGuessOnlyFeedback) {
        return { content: sourceEvents.join('\n\n'), embeds: [], components: [], files: [] };
    }
    let shotChosen = null;
    const gkTries = [];
    let inGkGuesses = false;
    const guesses = [];
    const cleaned = [];
    for (const raw of sourceEvents.flatMap((e) => e.split('\n'))) {
        const line = raw.trim();
        if (!line)
            continue;
        const shotMatch = line.match(/^🎯\s*\*?\*?Shot:\*?\*?\s*\*?\*?(.+?)\*?\*?$/i);
        if (shotMatch) {
            shotChosen = shotMatch[1].replace(/\*\*/g, '').trim();
            inGkGuesses = false;
            continue;
        }
        if (/^[•*]?\s*🧤\s*\*?\*?GK Guessed:?\*?\*?/i.test(line)) {
            const restAfter = line.replace(/^[•*]?\s*🧤\s*\*?\*?GK Guessed:?\*?\*?/i, '').trim();
            if (restAfter && restAfter.toLowerCase() !== 'none')
                gkTries.push(restAfter);
            inGkGuesses = true;
            continue;
        }
        if (inGkGuesses) {
            const numMatch = line.match(/^\d+\.\s*(.+)$/);
            if (numMatch) {
                gkTries.push(numMatch[1].trim());
                continue;
            }
            inGkGuesses = false;
        }
        const withoutGuessNote = line
            .replace(GUESS_NOTE_RE, (_m, n, c) => {
            guesses.push(`🛡️ ${n.trim()}: **${c.trim()}**`);
            return '';
        })
            .replace(/⚽🔥/g, GOAL_EMOJI)
            .replace(/🔥/g, '')
            .replace(/^[•]\s+/, '')
            .replace(/\s+—\s+/g, ' · ')
            .trim();
        if (withoutGuessNote)
            cleaned.push(withoutGuessNote);
    }
    const finalDescLines = shotChosen
        ? cleaned.map((l) => {
            if (!l.includes('GOAL!!'))
                return l;
            const escaped = shotChosen.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            return l.replace(new RegExp(`\\s*\\(\\*\\*?${escaped}\\*\\*?\\)`, 'i'), '').trim();
        })
        : [...cleaned];
    if (res.triggeredGoal?.assistId && !finalDescLines.some((l) => l.toLowerCase().includes('assist'))) {
        finalDescLines.push(`${ASSIST_EMOJI} **Assist:** ${formatPlayerMention(match, res.triggeredGoal.assistId)}`);
    }
    const isCornerAfkSkip = !res.gifEvent && Boolean(res.events[0]?.includes('was AFK (skipped'));
    const title = (res.gifEvent ? COMPACT_TITLES[res.gifEvent] : undefined) ??
        (res.embedFooterNote ? 'Goalkeeper AFK' : isCornerAfkSkip ? 'Defender Skipped (AFK)' : 'Match Action');
    const actor = findActorSlot(match, res.actorUserId);
    const color = res.triggeredGoal
        ? UI_THEME.embedLive
        : res.gifEvent === 'foul_card' || Boolean(res.embedFooterNote) || res.gifEvent?.includes('forfeit')
            ? UI_THEME.embedDanger
            : res.gifEvent === 'shot_missed' || res.gifEvent === 'corner_wasted' || isCornerAfkSkip
                ? UI_THEME.embedWarning
                : UI_THEME.embedBrand;
    const bodyText = finalDescLines
        .map((l, idx) => (idx > 0 && l.startsWith('⚽ **Kick-Off') ? `\n${l}` : l))
        .join('\n');
    const embed = new EmbedBuilder()
        .setColor(color)
        .setAuthor({
        name: `${clockLabel} · ${title}`,
        iconURL: actor?.avatarUrl,
    })
        .setDescription([
        bodyText,
        guesses.length ? `\n${guesses.join(' · ')}` : null,
    ].filter(Boolean).join('\n') || 'Action resolved.');
    if (res.embedFooterNote) {
        embed.setFooter({ text: res.embedFooterNote });
    }
    if (shotChosen) {
        const triesText = gkTries.length ? `\`${gkTries.join(' · ')}\`` : '*None*';
        embed.addFields({ name: '🎯 Shot', value: `\`${shotChosen}\``, inline: true }, { name: '🧤 GK Tries', value: triesText, inline: true });
    }
    const scoreHeader = `**${match.teams[1].name} ${match.teams[1].score} - ${match.teams[2].score} ${match.teams[2].name}**`;
    return attachGifToPayload({ content: `${scoreHeader} · \`${clockLabel}\``, embeds: [embed], components: [], files: [] }, gifUrl);
}
export async function buildActivePhasePromptAsync(match, timeoutUnixSec, vsCoverUrl) {
    const payload = buildActivePhasePayload(match, timeoutUnixSec);
    if (!payload || match.subPhase !== 'DUEL' || !match.duel || payload.embeds.length === 0)
        return payload;
    const optSet = getDuelOptionSet(match);
    const posSlot = optSet.possessionSlot;
    const facSlot = optSet.effectiveFacingSlot;
    const minute = turnToMinute(match.turn, match.teamSize ?? '3v3');
    const buf = await renderDuelVsCard({
        posSlot,
        facSlot,
        zone: optSet.zone,
        minute,
        minuteLabel: formatMatchMinuteHeadline(match),
        scoreText: `${match.teams[1].score} - ${match.teams[2].score}`,
        design: match.design ?? 'legacy',
        vsCoverUrl,
    });
    const fileName = 'duel_vs.webp';
    payload.embeds[0].setImage(`attachment://${fileName}`);
    return {
        ...payload,
        files: [new AttachmentBuilder(buf, { name: fileName })],
    };
}
