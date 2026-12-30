import { createCanvas } from '@napi-rs/canvas';
import { calculateImpactPoints, calculateMatchRating } from '../engine/matchStats.js';
import { computeMatchRankDelta } from '../engine/rankSystem.js';
import { drawRoundedRectPath, truncateCanvasText } from './avatarCache.js';
import { drawAvatarOrMonogram, drawCleanBackdrop, FONT_SANS, UI_THEME } from './broadcastTheme.js';
export async function renderImpactCardV2(params) {
    const { stats: s, displayName, teamName, avatarUrl } = params;
    const W = 600;
    const H = 610;
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext('2d');
    const impact = calculateImpactPoints(s);
    const rating = calculateMatchRating(impact);
    const rp = computeMatchRankDelta(impact);
    const ratingColor = rating >= 7.0 ? UI_THEME.pitchGreen : rating >= 6.0 ? UI_THEME.cardAmber : UI_THEME.away;
    drawCleanBackdrop(ctx, W, H, ratingColor, UI_THEME.brandBlue);
    await drawAvatarOrMonogram(ctx, 58, 60, 32, displayName, ratingColor, avatarUrl);
    ctx.fillStyle = UI_THEME.textPrimary;
    ctx.font = `bold 26px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateCanvasText(ctx, displayName, 325), 106, 48);
    ctx.fillStyle = UI_THEME.textSecondary;
    ctx.font = `bold 15px ${FONT_SANS}`;
    ctx.fillText(truncateCanvasText(ctx, `${teamName}  •  Match Impact`, 325), 106, 76);
    ctx.fillStyle = ratingColor;
    drawRoundedRectPath(ctx, W - 114, 24, 92, 68, 12);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `bold 32px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.fillText(rating.toFixed(1), W - 68, 51);
    ctx.font = `bold 12px ${FONT_SANS}`;
    ctx.fillText('RATING', W - 68, 76);
    const rowsData = [
        [
            { label: 'Goals Scored', val: s.goals, good: s.goals > 0 },
            { label: 'Assists', val: s.assists, good: s.assists > 0 },
            { label: 'Shots Taken', val: s.shotsTaken, good: s.shotsTaken > 0 },
            { label: 'Dribbles', val: s.successfulDribbles, good: s.successfulDribbles > 0 },
            { label: 'Passes', val: s.passesCompleted, good: s.passesCompleted > 0 },
        ],
        [
            { label: 'Poss Won', val: s.possessionWon, good: s.possessionWon > 0 },
            { label: 'Poss Lost', val: s.possessionLost, bad: s.possessionLost > 0 },
            { label: 'Fouls Com', val: s.foulsCommitted, bad: s.foulsCommitted > 0 },
            { label: 'Fouls Earned', val: s.foulsEarned, good: s.foulsEarned > 0 },
            { label: 'Saves Made', val: s.saves, good: s.saves > 0 },
        ],
    ];
    const colGap = 16;
    const colW = (W - 44 - colGap) / 2;
    const rowH = 72;
    const rowGap = 12;
    const startY = 114;
    rowsData.forEach((colItems, cIdx) => {
        const cx = 22 + cIdx * (colW + colGap);
        colItems.forEach((item, rIdx) => {
            const y = startY + rIdx * (rowH + rowGap);
            ctx.fillStyle = UI_THEME.bgElevated;
            drawRoundedRectPath(ctx, cx, y, colW, rowH, 10);
            ctx.fill();
            ctx.strokeStyle = item.good
                ? 'rgba(16,185,129,0.32)'
                : item.bad
                    ? 'rgba(239,68,68,0.32)'
                    : UI_THEME.borderSubtle;
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = UI_THEME.textSecondary;
            ctx.font = `bold 16px ${FONT_SANS}`;
            ctx.textAlign = 'left';
            ctx.fillText(item.label, cx + 16, y + rowH / 2);
            ctx.fillStyle = item.good
                ? '#6EE7B7'
                : item.bad
                    ? '#FCA5A5'
                    : item.val > 0
                        ? UI_THEME.textPrimary
                        : UI_THEME.textMuted;
            ctx.font = `bold 26px ${FONT_SANS}`;
            ctx.textAlign = 'right';
            ctx.fillText(String(item.val), cx + colW - 16, y + rowH / 2);
        });
    });
    const footY = 538;
    ctx.fillStyle = UI_THEME.bgElevated;
    drawRoundedRectPath(ctx, 22, footY, W - 44, 50, 10);
    ctx.fill();
    ctx.strokeStyle = UI_THEME.borderSubtle;
    ctx.stroke();
    const rpText = rp >= 0 ? `+${rp} RP` : `${rp} RP`;
    ctx.fillStyle = rp >= 0 ? '#6EE7B7' : '#FCA5A5';
    ctx.font = `bold 18px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText(`Rank: ${rpText}`, 40, footY + 25);
    ctx.fillStyle = UI_THEME.textPrimary;
    ctx.textAlign = 'right';
    ctx.fillText(`Impact: ${impact.toFixed(1)} pts`, W - 40, footY + 25);
    return canvas.toBuffer('image/png');
}
