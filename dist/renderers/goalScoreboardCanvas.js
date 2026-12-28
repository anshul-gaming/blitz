import { createCanvas } from '@napi-rs/canvas';
import { formatMatchMinuteHeadline } from '../engine/clock.js';
import { computePossessionPercentages } from '../engine/venueHelper.js';
import { drawCircularAvatar, drawCoverImage, drawRoundedRectPath, loadCachedImage, resolveSafeDisplayName, truncateCanvasText, } from './avatarCache.js';
export async function renderGoalLivescoreWebp(match, goal, coverUrl) {
    const W = 780;
    const H = 280;
    const isLegacy = match.design === 'legacy';
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext('2d');
    const coverImg = coverUrl ? await loadCachedImage(coverUrl) : null;
    if (coverImg) {
        drawCoverImage(ctx, coverImg, 0, 0, W, H, 0.5);
        ctx.fillStyle = 'rgba(5, 12, 27, 0.68)';
        ctx.fillRect(0, 0, W, H);
    }
    else {
        // Backdrop
        const bg = ctx.createLinearGradient(0, 0, W, H);
        if (isLegacy) {
            bg.addColorStop(0, '#09090b');
            bg.addColorStop(0.5, '#1c150c');
            bg.addColorStop(1, '#09090b');
        }
        else {
            bg.addColorStop(0, '#050c1b');
            bg.addColorStop(0.5, '#0b1933');
            bg.addColorStop(1, '#050c1b');
        }
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, W, H);
    }
    // Subtle team-colored side glows (T1 Cyan/Blue vs T2 Red)
    const g1 = ctx.createRadialGradient(110, 110, 10, 110, 110, 260);
    g1.addColorStop(0, 'rgba(14, 165, 233, 0.25)');
    g1.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, W / 2, H);
    const g2 = ctx.createRadialGradient(W - 110, 110, 10, W - 110, 110, 260);
    g2.addColorStop(0, 'rgba(239, 68, 68, 0.25)');
    g2.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g2;
    ctx.fillRect(W / 2, 0, W / 2, H);
    ctx.strokeStyle = isLegacy ? 'rgba(250, 204, 21, 0.7)' : 'rgba(56, 189, 248, 0.55)';
    ctx.lineWidth = 2;
    drawRoundedRectPath(ctx, 10, 10, W - 20, H - 20, 16);
    ctx.stroke();
    // Top Header Pill: GOAL!! • Clock • Mode
    const clockLabel = formatMatchMinuteHeadline(match);
    const badgeColor = goal.scoringTeam === 1 ? '#0284c7' : '#dc2626';
    const pillW = 360;
    ctx.fillStyle = badgeColor;
    drawRoundedRectPath(ctx, W / 2 - pillW / 2, 20, pillW, 32, 16);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 15px sans-serif';
    ctx.fillText(`GOAL!!  •  ${clockLabel}  •  ${match.mode.toUpperCase()}`, W / 2, 36);
    // Scoreline Row
    const scoreY = 100;
    const s1 = match.teams[1].score;
    const s2 = match.teams[2].score;
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 66px sans-serif';
    ctx.fillText(`${s1} : ${s2}`, W / 2, scoreY);
    ctx.font = '900 24px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillStyle = goal.scoringTeam === 1 ? '#7dd3fc' : '#f1f5f9';
    ctx.fillText(truncateCanvasText(ctx, match.teams[1].name.toUpperCase(), 275), W / 2 - 82, scoreY);
    ctx.textAlign = 'left';
    ctx.fillStyle = goal.scoringTeam === 2 ? '#fca5a5' : '#f1f5f9';
    ctx.fillText(truncateCanvasText(ctx, match.teams[2].name.toUpperCase(), 275), W / 2 + 82, scoreY);
    // Scorer Strip
    const scorerSlot = Object.values(match.slots).find((sl) => sl?.userId === goal.scorerId);
    const assistSlot = goal.assistId ? Object.values(match.slots).find((sl) => sl?.userId === goal.assistId) : undefined;
    const scorerName = scorerSlot
        ? resolveSafeDisplayName(scorerSlot.displayName, scorerSlot.username)
        : resolveSafeDisplayName(match.stats[goal.scorerId]?.username, 'Scorer');
    const scorerAvatar = await loadCachedImage(scorerSlot?.avatarUrl);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    drawRoundedRectPath(ctx, 28, 152, W - 56, 72, 14);
    ctx.fill();
    ctx.strokeStyle = goal.scoringTeam === 1 ? 'rgba(56, 189, 248, 0.55)' : 'rgba(248, 113, 113, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    drawCircularAvatar(ctx, 74, 188, 26, scorerAvatar, scorerName, badgeColor);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 22px sans-serif';
    const scorerText = `${scorerName}  (${goal.shotName})`;
    ctx.fillText(truncateCanvasText(ctx, scorerText, assistSlot ? 420 : W - 150), 116, 178);
    ctx.fillStyle = '#facc15';
    ctx.font = '700 14px sans-serif';
    const subLine = assistSlot
        ? `${match.teams[goal.scoringTeam].name} • Assist: ${resolveSafeDisplayName(assistSlot.displayName, assistSlot.username)}`
        : `${match.teams[goal.scoringTeam].name} Goal`;
    ctx.fillText(truncateCanvasText(ctx, subLine, W - 150), 116, 204);
    // Compact Possession Bar
    const pos = computePossessionPercentages(match);
    const barX = 110;
    const barW = W - 220;
    const barY = 250;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#94a3b8';
    ctx.font = '800 11px sans-serif';
    ctx.fillText('POSSESSION', W / 2, 237);
    ctx.fillStyle = '#dc2626';
    drawRoundedRectPath(ctx, barX, barY, barW, 9, 4.5);
    ctx.fill();
    ctx.fillStyle = '#0284c7';
    drawRoundedRectPath(ctx, barX, barY, Math.max(12, Math.round((pos.t1 / 100) * barW)), 9, 4.5);
    ctx.fill();
    ctx.textAlign = 'right';
    ctx.fillStyle = '#7dd3fc';
    ctx.font = '800 15px sans-serif';
    ctx.fillText(`${pos.t1}%`, barX - 14, barY + 4);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#fca5a5';
    ctx.fillText(`${pos.t2}%`, barX + barW + 14, barY + 4);
    return canvas.toBuffer('image/webp', 88);
}
