import { createCanvas } from '@napi-rs/canvas';
import { formatMatchClock } from '../engine/clock.js';
import { getAggregateScores } from '../engine/twoLegEngine.js';
import { computePossessionPercentages } from '../engine/venueHelper.js';
import { drawRoundedRectPath, truncateCanvasText } from './avatarCache.js';
import { drawBadgePill, drawCleanBackdrop, FONT_SANS, UI_THEME } from './broadcastTheme.js';
import { drawClubCrestSync, getCrestSource } from './crestLoader.js';
export function renderScoreboardCardSync(match, phase, mvp, crests, format = 'webp') {
    const W = 1040;
    const H = 500;
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext('2d');
    drawCleanBackdrop(ctx, W, H);
    const leftX = 22;
    const leftW = 506;
    const rightX = leftX + leftW + 16;
    const rightW = W - rightX - 22;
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
    drawBadgePill(ctx, leftX, 20, badgeText, badgeBg, badgeFg, 14, 34, 14.5);
    const sizeStr = (match.teamSize ?? '3v3').toUpperCase();
    const modeMeta = match.tournamentName
        ? `${match.tournamentName.toUpperCase()} • ${sizeStr}`
        : `${match.mode.toUpperCase()} • ${sizeStr}`;
    ctx.fillStyle = UI_THEME.textSecondary;
    ctx.font = `bold 13.5px ${FONT_SANS}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateCanvasText(ctx, modeMeta, 310), leftX + leftW, 37);
    // Scoreboard hero (left panel)
    const midScoreX = leftX + leftW / 2;
    drawClubCrestSync(ctx, leftX + 86, 128, 36, 1, match.teams[1].name, UI_THEME.home, crests?.t1);
    drawClubCrestSync(ctx, leftX + leftW - 86, 128, 36, 2, match.teams[2].name, UI_THEME.away, crests?.t2);
    ctx.fillStyle = UI_THEME.textPrimary;
    ctx.font = `bold 19px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.fillText(truncateCanvasText(ctx, match.teams[1].name, 160), leftX + 86, 182);
    ctx.fillText(truncateCanvasText(ctx, match.teams[2].name, 160), leftX + leftW - 86, 182);
    ctx.font = `bold 54px ${FONT_SANS}`;
    ctx.fillText(`${match.teams[1].score} : ${match.teams[2].score}`, midScoreX, 126);
    const agg = getAggregateScores(match);
    if (match.shootout?.winnerTeam) {
        ctx.fillStyle = '#FCD34D';
        ctx.font = `bold 16px ${FONT_SANS}`;
        const sdTag = match.shootout.round > 5 ? ' (SD)' : '';
        ctx.fillText(`PENS ${match.shootout.scores[1]} - ${match.shootout.scores[2]}${sdTag}`, midScoreX, 174);
    }
    else if (agg) {
        ctx.fillStyle = '#93C5FD';
        ctx.font = `bold 16px ${FONT_SANS}`;
        ctx.fillText(`AGG ${agg[1]} - ${agg[2]}`, midScoreX, 174);
    }
    else {
        ctx.fillStyle = UI_THEME.textSecondary;
        ctx.font = `bold 15px ${FONT_SANS}`;
        const minStr = phase === 'FULLTIME' ? 'FINAL RESULT' : formatMatchClock(match).replace(/[^\x20-\x7E']/g, '').trim() || 'LIVE';
        ctx.fillText(minStr, midScoreX, 174);
    }
    // Possession bar
    const pos = computePossessionPercentages(match);
    const barX = leftX + 54;
    const barW = leftW - 108;
    const barY = 250;
    ctx.fillStyle = UI_THEME.textSecondary;
    ctx.font = `bold 15px ${FONT_SANS}`;
    ctx.textAlign = 'right';
    ctx.fillText(`${pos.t1}%`, barX - 10, barY + 5);
    ctx.textAlign = 'left';
    ctx.fillText(`${pos.t2}%`, barX + barW + 10, barY + 5);
    ctx.fillStyle = UI_THEME.textMuted;
    ctx.textAlign = 'center';
    ctx.font = `bold 12.5px ${FONT_SANS}`;
    ctx.fillText('POSSESSION', midScoreX, barY - 14);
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
    // MOTM / Top performer card (bottom-left)
    const mvpY = 296;
    const mvpH = H - mvpY - 22;
    ctx.fillStyle = UI_THEME.bgElevated;
    drawRoundedRectPath(ctx, leftX, mvpY, leftW, mvpH, 13);
    ctx.fill();
    ctx.strokeStyle = UI_THEME.borderSubtle;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = UI_THEME.textMuted;
    ctx.font = `bold 13px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText(phase === 'FULLTIME' ? 'MAN OF THE MATCH' : 'TOP PERFORMER', leftX + 20, mvpY + 32);
    if (mvp) {
        ctx.fillStyle = UI_THEME.textPrimary;
        ctx.font = `bold 25px ${FONT_SANS}`;
        ctx.fillText(truncateCanvasText(ctx, mvp.name, leftW - 140), leftX + 20, mvpY + 84);
        ctx.fillStyle = UI_THEME.textSecondary;
        ctx.font = `bold 16px ${FONT_SANS}`;
        ctx.fillText(truncateCanvasText(ctx, match.teams[mvp.team].name, leftW - 140), leftX + 20, mvpY + 122);
        ctx.fillStyle = mvp.rating >= 7 ? UI_THEME.pitchGreen : UI_THEME.cardAmber;
        drawRoundedRectPath(ctx, leftX + leftW - 102, mvpY + 34, 80, 64, 12);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `bold 29px ${FONT_SANS}`;
        ctx.textAlign = 'center';
        ctx.fillText(mvp.rating.toFixed(1), leftX + leftW - 62, mvpY + 66);
    }
    else {
        ctx.fillStyle = UI_THEME.textSecondary;
        ctx.font = `bold 18px ${FONT_SANS}`;
        ctx.fillText('Match in progress...', leftX + 20, mvpY + 90);
    }
    // Right Panel: Goals, Cards & Subs timeline
    const priorityEvents = (match.timeline ?? []).filter((ev) => ev.kind !== 'SUB');
    const subEvents = (match.timeline ?? []).filter((ev) => ev.kind === 'SUB');
    const t1Priority = priorityEvents.filter((ev) => ev.team === 1).slice(0, 12);
    const t2Priority = priorityEvents.filter((ev) => ev.team === 2).slice(0, 12);
    const t1Subs = subEvents.filter((ev) => ev.team === 1).slice(0, 4);
    const t2Subs = subEvents.filter((ev) => ev.team === 2).slice(0, 4);
    const evY = 20;
    const evH = H - 42;
    ctx.fillStyle = UI_THEME.bgElevated;
    drawRoundedRectPath(ctx, rightX, evY, rightW, evH, 14);
    ctx.fill();
    ctx.strokeStyle = UI_THEME.borderSubtle;
    ctx.stroke();
    ctx.fillStyle = UI_THEME.textMuted;
    ctx.font = `bold 13.5px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText(subEvents.length > 0 ? 'GOALS, CARDS & SUBS' : 'GOALS & CARDS', rightX + 18, evY + 26);
    if (priorityEvents.length === 0 && subEvents.length === 0) {
        ctx.fillStyle = UI_THEME.textSecondary;
        ctx.font = `bold 18px ${FONT_SANS}`;
        ctx.textAlign = 'center';
        ctx.fillText('No goals or cards recorded yet', rightX + rightW / 2, evY + evH / 2);
    }
    else {
        const midColX = rightX + rightW / 2;
        ctx.strokeStyle = UI_THEME.borderSubtle;
        ctx.beginPath();
        ctx.moveTo(midColX, evY + 46);
        ctx.lineTo(midColX, evY + evH - 16);
        ctx.stroke();
        const drawCol = (items, subs, colX, colW) => {
            let curY = evY + 62;
            const maxY = evY + evH - 18;
            items.forEach((ev) => {
                if (curY > maxY)
                    return;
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
                curY += 27;
            });
            if (items.length > 0 && subs.length > 0)
                curY += 6;
            subs.forEach((s) => {
                if (curY > maxY)
                    return;
                const mStr = s.minuteLabel ?? `${s.minute}'`;
                ctx.fillStyle = '#38BDF8';
                ctx.font = `bold 13px ${FONT_SANS}`;
                ctx.textAlign = 'left';
                ctx.fillText('⇄', colX + 1, curY);
                ctx.fillStyle = UI_THEME.textSecondary;
                ctx.font = `bold 13.5px ${FONT_SANS}`;
                ctx.fillText(truncateCanvasText(ctx, `${mStr} ${s.secondaryName ?? 'Out'} → ${s.displayName}`, colW - 22), colX + 18, curY);
                curY += 26;
            });
        };
        const colW = rightW / 2 - 22;
        drawCol(t1Priority, t1Subs, rightX + 16, colW);
        drawCol(t2Priority, t2Subs, midColX + 12, colW);
    }
    return format === 'png' ? canvas.toBuffer('image/png') : canvas.toBuffer('image/webp', 92);
}
export async function renderScoreboardCardAsync(match, phase, mvp, crestUrls, format = 'webp') {
    if (!crestUrls?.t1 && !crestUrls?.t2)
        return renderScoreboardCardSync(match, phase, mvp, undefined, format);
    const [t1, t2] = await Promise.all([getCrestSource(1, crestUrls.t1), getCrestSource(2, crestUrls.t2)]);
    return renderScoreboardCardSync(match, phase, mvp, { t1, t2 }, format);
}
