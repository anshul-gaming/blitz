import { createCanvas } from '@napi-rs/canvas';
import { calculateImpactPoints, calculateMatchRating } from '../engine/matchStats.js';
import { computeMatchRankDelta } from '../engine/rankSystem.js';
import { drawRoundedRectPath, truncateCanvasText } from './avatarCache.js';
import { drawAvatarOrMonogram, drawCleanBackdrop, FONT_SANS, UI_THEME } from './broadcastTheme.js';
export async function renderImpactCardV2(params) {
    const { stats: s, displayName, teamName, avatarUrl } = params;
    const W = 880;
    const H = 416;
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext('2d');
    const impact = calculateImpactPoints(s);
    const rating = calculateMatchRating(impact);
    const rp = computeMatchRankDelta(impact);
    const ratingColor = rating >= 7.0 ? UI_THEME.pitchGreen : rating >= 6.0 ? UI_THEME.cardAmber : UI_THEME.away;
    drawCleanBackdrop(ctx, W, H, ratingColor, UI_THEME.brandBlue);
    await drawAvatarOrMonogram(ctx, 56, 56, 30, displayName, ratingColor, avatarUrl);
    ctx.fillStyle = UI_THEME.textPrimary;
    ctx.font = `bold 28px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateCanvasText(ctx, displayName, 560), 102, 44);
    ctx.fillStyle = UI_THEME.textSecondary;
    ctx.font = `bold 15px ${FONT_SANS}`;
    ctx.fillText(truncateCanvasText(ctx, `${teamName}  •  Match Impact`, 560), 102, 72);
    ctx.fillStyle = ratingColor;
    drawRoundedRectPath(ctx, W - 118, 22, 94, 68, 12);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `bold 32px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.fillText(rating.toFixed(1), W - 71, 49);
    ctx.font = `bold 11px ${FONT_SANS}`;
    ctx.fillText('RATING', W - 71, 74);
    const gridRows = [
        [
            { label: 'GOALS', val: s.goals, good: s.goals > 0 },
            { label: 'ASSISTS', val: s.assists, good: s.assists > 0 },
            { label: 'SHOTS', val: s.shotsTaken, good: s.shotsTaken > 0 },
            { label: 'DRIBBLES', val: s.successfulDribbles, good: s.successfulDribbles > 0 },
            { label: 'PASSES', val: s.passesCompleted, good: s.passesCompleted > 0 },
        ],
        [
            { label: 'POSS WON', val: s.possessionWon, good: s.possessionWon > 0 },
            { label: 'POSS LOST', val: s.possessionLost, bad: s.possessionLost > 0 },
            { label: 'FOULS COM', val: s.foulsCommitted, bad: s.foulsCommitted > 0 },
            { label: 'FOULS WON', val: s.foulsEarned, good: s.foulsEarned > 0 },
            { label: 'SAVES', val: s.saves, good: s.saves > 0 },
        ],
    ];
    const padX = 24;
    const colGap = 14;
    const rowGap = 14;
    const colW = (W - padX * 2 - colGap * 4) / 5;
    const rowH = 110;
    const startY = 108;
    gridRows.forEach((rowItems, rIdx) => {
        const y = startY + rIdx * (rowH + rowGap);
        rowItems.forEach((item, cIdx) => {
            const cx = padX + cIdx * (colW + colGap);
            ctx.fillStyle = UI_THEME.bgElevated;
            drawRoundedRectPath(ctx, cx, y, colW, rowH, 12);
            ctx.fill();
            ctx.strokeStyle = item.good
                ? 'rgba(16,185,129,0.38)'
                : item.bad
                    ? 'rgba(239,68,68,0.38)'
                    : UI_THEME.borderSubtle;
            ctx.lineWidth = 1.2;
            ctx.stroke();
            if (item.good || item.bad) {
                ctx.fillStyle = item.good ? UI_THEME.pitchGreen : UI_THEME.away;
                drawRoundedRectPath(ctx, cx + 18, y + 3, colW - 36, 3.5, 2);
                ctx.fill();
            }
            ctx.fillStyle = item.val > 0 ? '#CBD5E1' : UI_THEME.textSecondary;
            ctx.font = `bold 15px ${FONT_SANS}`;
            ctx.textAlign = 'center';
            ctx.fillText(item.label, cx + colW / 2, y + 29);
            ctx.fillStyle = item.good
                ? '#6EE7B7'
                : item.bad
                    ? '#FCA5A5'
                    : item.val > 0
                        ? UI_THEME.textPrimary
                        : UI_THEME.textMuted;
            ctx.font = `bold 44px ${FONT_SANS}`;
            ctx.fillText(String(item.val), cx + colW / 2, y + 74);
        });
    });
    const footY = 356;
    ctx.fillStyle = UI_THEME.bgElevated;
    drawRoundedRectPath(ctx, padX, footY, W - padX * 2, 40, 10);
    ctx.fill();
    ctx.strokeStyle = UI_THEME.borderSubtle;
    ctx.lineWidth = 1;
    ctx.stroke();
    const rpText = rp >= 0 ? `+${rp} RP` : `${rp} RP`;
    ctx.fillStyle = rp >= 0 ? '#6EE7B7' : '#FCA5A5';
    ctx.font = `bold 17px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText(`Rank Change: ${rpText}`, padX + 18, footY + 20);
    ctx.fillStyle = UI_THEME.textPrimary;
    ctx.textAlign = 'right';
    ctx.fillText(`Total Impact: ${impact.toFixed(1)} pts`, W - padX - 18, footY + 20);
    return canvas.toBuffer('image/png');
}
