import { createCanvas } from '@napi-rs/canvas';
import { formatMatchClock } from '../engine/clock.js';
import { getAggregateScores } from '../engine/twoLegEngine.js';
import { computePossessionPercentages } from '../engine/venueHelper.js';
import { drawRoundedRectPath, truncateCanvasText } from './avatarCache.js';
import { drawBadgePill, drawCleanBackdrop, FONT_SANS, UI_THEME } from './broadcastTheme.js';
import { drawClubCrestSync, getCrestSource } from './crestLoader.js';
export function renderScoreboardCardSync(match, phase, mvp, crests, format = 'webp') {
    const W = 600;
    const evY = 368;
    const priorityEvents = (match.timeline ?? []).filter((ev) => ev.kind !== 'SUB');
    const subEvents = (match.timeline ?? []).filter((ev) => ev.kind === 'SUB');
    const t1Priority = priorityEvents.filter((ev) => ev.team === 1).slice(0, 12);
    const t2Priority = priorityEvents.filter((ev) => ev.team === 2).slice(0, 12);
    const t1Subs = subEvents.filter((ev) => ev.team === 1).slice(0, 6);
    const t2Subs = subEvents.filter((ev) => ev.team === 2).slice(0, 6);
    const maxRows = Math.max(1, t1Priority.length + t1Subs.length, t2Priority.length + t2Subs.length);
    const rowStep = 26;
    const hasSplitGap = (t1Priority.length > 0 && t1Subs.length > 0) || (t2Priority.length > 0 && t2Subs.length > 0);
    const evBoxH = Math.max(100, 56 + maxRows * rowStep + (hasSplitGap ? 8 : 0) + 14);
    const H = evY + evBoxH + 20;
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext('2d');
    drawCleanBackdrop(ctx, W, H);
    const isEtBreak = phase === 'HALFTIME' && match.halfTimeKind === 'ET_BREAK';
    const isEtHalf = phase === 'HALFTIME' && match.halfTimeKind === 'ET_HALFTIME';
    const badgeText = phase === 'FULLTIME'
        ? 'FULL TIME'
        : isEtBreak
            ? 'EXTRA TIME'
            : isEtHalf
                ? 'ET HALF TIME'
                : phase === 'HALFTIME'
                    ? 'HALF TIME'
                    : 'LIVE SCORE';
    const badgeBg = phase === 'FULLTIME' ? UI_THEME.pitchGreenSoft : phase === 'HALFTIME' ? UI_THEME.cardAmberSoft : UI_THEME.homeSoft;
    const badgeFg = phase === 'FULLTIME' ? '#6EE7B7' : phase === 'HALFTIME' ? '#FCD34D' : '#93C5FD';
    drawBadgePill(ctx, 22, 20, badgeText, badgeBg, badgeFg, 14, 34, 15);
    const sizeStr = (match.teamSize ?? '3v3').toUpperCase();
    const modeMeta = match.tournamentName
        ? `${match.tournamentName.toUpperCase()} • ${sizeStr}`
        : `${match.mode.toUpperCase()} • ${sizeStr}`;
    ctx.fillStyle = UI_THEME.textSecondary;
    ctx.font = `bold 14px ${FONT_SANS}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateCanvasText(ctx, modeMeta, 360), W - 22, 37);
    drawClubCrestSync(ctx, 118, 126, 36, 1, match.teams[1].name, UI_THEME.home, crests?.t1);
    drawClubCrestSync(ctx, W - 118, 126, 36, 2, match.teams[2].name, UI_THEME.away, crests?.t2);
    ctx.fillStyle = UI_THEME.textPrimary;
    ctx.font = `bold 20px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.fillText(truncateCanvasText(ctx, match.teams[1].name, 190), 118, 180);
    ctx.fillText(truncateCanvasText(ctx, match.teams[2].name, 190), W - 118, 180);
    ctx.font = `bold 58px ${FONT_SANS}`;
    ctx.fillText(`${match.teams[1].score} : ${match.teams[2].score}`, W / 2, 124);
    const agg = getAggregateScores(match);
    if (match.shootout?.winnerTeam) {
        ctx.fillStyle = '#FCD34D';
        ctx.font = `bold 17px ${FONT_SANS}`;
        const sdTag = match.shootout.round > 5 ? ' (SD)' : '';
        ctx.fillText(`PENS ${match.shootout.scores[1]} - ${match.shootout.scores[2]}${sdTag}`, W / 2, 174);
    }
    else if (agg) {
        ctx.fillStyle = '#93C5FD';
        ctx.font = `bold 16px ${FONT_SANS}`;
        ctx.fillText(`AGG ${agg[1]} - ${agg[2]}`, W / 2, 174);
    }
    else {
        ctx.fillStyle = UI_THEME.textSecondary;
        ctx.font = `bold 16px ${FONT_SANS}`;
        const minStr = phase === 'FULLTIME' ? 'FINAL RESULT' : formatMatchClock(match).replace(/[^\x20-\x7E']/g, '').trim() || 'LIVE';
        ctx.fillText(minStr, W / 2, 174);
    }
    const pos = computePossessionPercentages(match);
    const barX = 76;
    const barW = W - 152;
    const barY = 232;
    ctx.fillStyle = UI_THEME.textSecondary;
    ctx.font = `bold 15px ${FONT_SANS}`;
    ctx.textAlign = 'right';
    ctx.fillText(`${pos.t1}%`, barX - 12, barY + 5);
    ctx.textAlign = 'left';
    ctx.fillText(`${pos.t2}%`, barX + barW + 12, barY + 5);
    ctx.fillStyle = UI_THEME.textMuted;
    ctx.textAlign = 'center';
    ctx.font = `bold 13px ${FONT_SANS}`;
    ctx.fillText('POSSESSION', W / 2, barY - 14);
    ctx.fillStyle = UI_THEME.bgElevated;
    drawRoundedRectPath(ctx, barX, barY, barW, 10, 5);
    ctx.fill();
    const splitW = Math.round((pos.t1 / 100) * barW);
    ctx.fillStyle = UI_THEME.home;
    drawRoundedRectPath(ctx, barX, barY, Math.max(10, splitW), 10, 5);
    ctx.fill();
    ctx.fillStyle = UI_THEME.away;
    drawRoundedRectPath(ctx, barX + Math.max(10, splitW) + 3, barY, Math.max(10, barW - splitW - 3), 10, 5);
    ctx.fill();
    const mvpY = 266;
    ctx.fillStyle = UI_THEME.bgElevated;
    drawRoundedRectPath(ctx, 22, mvpY, W - 44, 88, 12);
    ctx.fill();
    ctx.strokeStyle = UI_THEME.borderSubtle;
    ctx.stroke();
    ctx.fillStyle = UI_THEME.textMuted;
    ctx.font = `bold 13px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText(phase === 'FULLTIME' ? 'MAN OF THE MATCH' : 'TOP PERFORMER', 40, mvpY + 24);
    if (mvp) {
        ctx.fillStyle = UI_THEME.textPrimary;
        ctx.font = `bold 24px ${FONT_SANS}`;
        ctx.fillText(truncateCanvasText(ctx, `${mvp.name}  •  ${match.teams[mvp.team].name}`, 420), 40, mvpY + 58);
        ctx.fillStyle = mvp.rating >= 7 ? UI_THEME.pitchGreen : UI_THEME.cardAmber;
        drawRoundedRectPath(ctx, W - 112, mvpY + 18, 74, 52, 10);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `bold 26px ${FONT_SANS}`;
        ctx.textAlign = 'center';
        ctx.fillText(mvp.rating.toFixed(1), W - 75, mvpY + 45);
    }
    ctx.fillStyle = UI_THEME.bgElevated;
    drawRoundedRectPath(ctx, 22, evY, W - 44, evBoxH, 12);
    ctx.fill();
    ctx.strokeStyle = UI_THEME.borderSubtle;
    ctx.stroke();
    ctx.fillStyle = UI_THEME.textMuted;
    ctx.font = `bold 13px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText(subEvents.length > 0 ? 'GOALS, CARDS & SUBS' : 'GOALS & CARDS', 40, evY + 24);
    if (priorityEvents.length === 0 && subEvents.length === 0) {
        ctx.fillStyle = UI_THEME.textSecondary;
        ctx.font = `bold 16px ${FONT_SANS}`;
        ctx.fillText('No goals or cards recorded.', 40, evY + 66);
    }
    else {
        const midX = W / 2;
        ctx.strokeStyle = UI_THEME.borderSubtle;
        ctx.beginPath();
        ctx.moveTo(midX, evY + 42);
        ctx.lineTo(midX, evY + evBoxH - 14);
        ctx.stroke();
        const drawCol = (items, subs, colX, colW) => {
            let curY = evY + 56;
            items.forEach((ev) => {
                const mStr = ev.minuteLabel ?? `${ev.minute}'`;
                if (ev.kind === 'CARD') {
                    ctx.fillStyle = UI_THEME.cardAmber;
                    drawRoundedRectPath(ctx, colX + 2, curY - 7, 9, 13, 2);
                    ctx.fill();
                }
                else {
                    ctx.fillStyle = UI_THEME.pitchGreen;
                    ctx.beginPath();
                    ctx.arc(colX + 6, curY, 4.5, 0, Math.PI * 2);
                    ctx.fill();
                }
                const suffix = ev.kind === 'PENALTY_GOAL' ? ' (P)' : ev.secondaryName && ev.kind === 'GOAL' ? ` (${ev.secondaryName})` : '';
                ctx.fillStyle = UI_THEME.textPrimary;
                ctx.font = `bold 14.5px ${FONT_SANS}`;
                ctx.textAlign = 'left';
                ctx.fillText(truncateCanvasText(ctx, `${mStr} ${ev.displayName}${suffix}`, colW - 22), colX + 18, curY);
                curY += rowStep;
            });
            if (items.length > 0 && subs.length > 0)
                curY += 6;
            subs.forEach((s) => {
                const mStr = s.minuteLabel ?? `${s.minute}'`;
                ctx.fillStyle = '#38BDF8';
                ctx.font = `bold 13px ${FONT_SANS}`;
                ctx.textAlign = 'left';
                ctx.fillText('⇄', colX + 1, curY);
                ctx.fillStyle = UI_THEME.textSecondary;
                ctx.font = `bold 13.5px ${FONT_SANS}`;
                ctx.fillText(truncateCanvasText(ctx, `${mStr} ${s.secondaryName ?? 'Out'} → ${s.displayName}`, colW - 22), colX + 18, curY);
                curY += rowStep;
            });
        };
        const colW = (W - 44) / 2 - 22;
        drawCol(t1Priority, t1Subs, 38, colW);
        drawCol(t2Priority, t2Subs, midX + 16, colW);
    }
    return format === 'png' ? canvas.toBuffer('image/png') : canvas.toBuffer('image/webp', 92);
}
export async function renderScoreboardCardAsync(match, phase, mvp, crestUrls, format = 'webp') {
    if (!crestUrls?.t1 && !crestUrls?.t2)
        return renderScoreboardCardSync(match, phase, mvp, undefined, format);
    const [t1, t2] = await Promise.all([getCrestSource(1, crestUrls.t1), getCrestSource(2, crestUrls.t2)]);
    return renderScoreboardCardSync(match, phase, mvp, { t1, t2 }, format);
}
