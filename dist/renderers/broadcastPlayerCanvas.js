import { createCanvas } from '@napi-rs/canvas';
import { calculateImpactPoints, calculateMatchRating } from '../engine/matchStats.js';
import { computeMatchRankDelta } from '../engine/rankSystem.js';
import { drawRoundedRectPath, truncateCanvasText } from './avatarCache.js';
import { drawAvatarOrMonogram, drawCleanBackdrop, drawFittedCenteredText, FONT_SANS, getRatingTierColors, UI_THEME } from './broadcastTheme.js';
export async function renderImpactCardV2(params) {
    const { stats: s, displayName, teamName, avatarUrl } = params;
    const W = 880;
    const H = 416;
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext('2d');
    const impact = calculateImpactPoints(s);
    const rating = calculateMatchRating(impact);
    const rp = computeMatchRankDelta(impact);
    const tier = getRatingTierColors(rating);
    const ratingColor = tier.accent;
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
    ctx.fillStyle = tier.box;
    drawRoundedRectPath(ctx, W - 118, 22, 94, 68, 12);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    drawFittedCenteredText(ctx, rating.toFixed(1), W - 71, 49, 78, 32);
    ctx.font = `bold 11px ${FONT_SANS}`;
    ctx.textAlign = 'center';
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
/** Render a compact Team 1 or Team 2 Ratings strip card matching the classic left-stripe + middle-name + rating-square design. */
export function renderTeamRatingsCard(params) {
    const rows = params.players.slice(0, 5);
    const compact = rows.length > 3;
    const W = compact ? 640 : 560;
    const padX = 12;
    const padY = 10;
    const gap = compact ? 7 : 8;
    const rowH = compact ? 62 : 88;
    const H = padY * 2 + Math.max(1, rows.length) * rowH + Math.max(0, rows.length - 1) * gap;
    const rowW = W - padX * 2;
    const boxS = compact ? 48 : 72;
    const boxW = compact ? 64 : 92;
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = UI_THEME.bgBase;
    ctx.fillRect(0, 0, W, H);
    rows.forEach((p, idx) => {
        const ry = padY + idx * (rowH + gap);
        const tier = getRatingTierColors(p.rating);
        const barColor = tier.accent;
        const boxColor = tier.box;
        ctx.fillStyle = '#181E2C';
        drawRoundedRectPath(ctx, padX, ry, rowW, rowH, 12);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.08)';
        ctx.lineWidth = 1;
        ctx.stroke();
        // Left colored stripe matching rating tier
        ctx.fillStyle = barColor;
        drawRoundedRectPath(ctx, padX, ry, 6, rowH, 3);
        ctx.fill();
        // Top-left role header
        ctx.fillStyle = '#CBD5E1';
        ctx.font = `bold ${compact ? 13 : 15}px ${FONT_SANS}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(p.roleLabel, padX + 20, ry + (compact ? 18 : 22));
        // Rating square just beside the middle-aligned player name
        const boxX = padX + rowW - boxW - (compact ? 18 : 24);
        const boxY = ry + (rowH - boxS) / 2;
        ctx.fillStyle = boxColor;
        drawRoundedRectPath(ctx, boxX, boxY, boxW, boxS, compact ? 11 : 15);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        drawFittedCenteredText(ctx, p.rating.toFixed(1), boxX + boxW / 2, boxY + boxS / 2 + 1, boxW - (compact ? 12 : 16), compact ? 23 : 33);
        // Player name left-aligned with clean character cap + width clamp before the rating square
        const nameX = padX + 20;
        const maxNameW = Math.max(80, boxX - nameX - 20);
        const rawName = p.displayName.replace(/[\r\n]+/g, ' ').trim();
        const cappedName = rawName.length > 18 ? `${rawName.slice(0, 17).trimEnd()}…` : rawName;
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `bold ${compact ? 22 : 27}px ${FONT_SANS}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(truncateCanvasText(ctx, cappedName, maxNameW), nameX, ry + (compact ? 42 : 54));
    });
    return canvas.toBuffer('image/png');
}
