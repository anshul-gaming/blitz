import { createCanvas } from '@napi-rs/canvas';
import { formatMatchClock } from '../engine/clock.js';
import { getSlotNumber } from '../engine/constants.js';
import { getPrimaryCaptainSlotNumber } from '../engine/matchUtils.js';
import { drawCoverImage, drawRoundedRectPath, loadCachedImage, resolveSafeDisplayName, truncateCanvasText } from './avatarCache.js';
const WIDTH = 900;
const HEIGHT = 600;
const POSITIONS = ['ATK', 'MID', 'DEF'];
function drawStadiumBackdrop(ctx) {
    const skyGrad = ctx.createLinearGradient(0, 0, 0, HEIGHT * 0.72);
    skyGrad.addColorStop(0, '#071526');
    skyGrad.addColorStop(0.55, '#0e3c68');
    skyGrad.addColorStop(1, '#1a6898');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    for (const fx of [130, 770]) {
        const beam = ctx.createRadialGradient(fx, 45, 8, fx, 140, 320);
        beam.addColorStop(0, 'rgba(224, 242, 254, 0.55)');
        beam.addColorStop(0.35, 'rgba(125, 211, 252, 0.16)');
        beam.addColorStop(1, 'rgba(14, 116, 144, 0)');
        ctx.fillStyle = beam;
        ctx.beginPath();
        ctx.arc(fx, 110, 320, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#e0f2fe';
        ctx.fillRect(fx - 26, 26, 52, 14);
    }
    ctx.fillStyle = 'rgba(7, 19, 34, 0.65)';
    ctx.beginPath();
    ctx.moveTo(0, 360);
    ctx.quadraticCurveTo(WIDTH / 2, 280, WIDTH, 360);
    ctx.lineTo(WIDTH, 430);
    ctx.lineTo(0, 430);
    ctx.closePath();
    ctx.fill();
    const grassGrad = ctx.createLinearGradient(0, 390, 0, HEIGHT);
    grassGrad.addColorStop(0, '#15803d');
    grassGrad.addColorStop(0.5, '#166534');
    grassGrad.addColorStop(1, '#0b3b1e');
    ctx.fillStyle = grassGrad;
    ctx.fillRect(0, 395, WIDTH, HEIGHT - 395);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
    for (let i = 0; i < 9; i += 2) {
        ctx.fillRect(i * 100, 395, 100, HEIGHT - 395);
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.38)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, 396);
    ctx.lineTo(WIDTH, 396);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(WIDTH / 2, 470, 125, 36, 0, 0, Math.PI * 2);
    ctx.stroke();
    const vig = ctx.createRadialGradient(WIDTH / 2, HEIGHT / 2, 180, WIDTH / 2, HEIGHT / 2, 560);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,0.45)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
}
function drawTeamBox(ctx, match, teamId, x, y, w, h) {
    const isLeft = teamId === 1;
    const tagColor = isLeft ? '#0284c7' : '#dc2626';
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = 'rgba(248, 250, 252, 0.96)';
    drawRoundedRectPath(ctx, x, y, w, h, 14);
    ctx.fill();
    ctx.restore();
    const is5v5 = match.teamSize === '5v5';
    const capSlot = getPrimaryCaptainSlotNumber(match, teamId);
    const rows = is5v5
        ? [1, 2, 3, 4, 5].map((i) => {
            const sn = (teamId === 1 ? i : i + 5);
            const sl = match.slots[sn];
            const posLabel = sl?.role5v5 ?? sl?.position ?? `S${i}`;
            return { label: sl ? resolveSafeDisplayName(sl.displayName, sl.username) : 'Open Slot', posLabel, slot: sl, isCap: Boolean(sl && sn === capSlot) };
        })
        : POSITIONS.map((pos) => {
            const sl = match.slots[getSlotNumber(teamId, pos)];
            return { label: sl ? resolveSafeDisplayName(sl.displayName, sl.username) : 'Open Slot', posLabel: pos, slot: sl, isCap: match.teams[teamId].captainPosition === pos };
        });
    const rowH = h / rows.length;
    rows.forEach((rowItem, idx) => {
        const slot = rowItem.slot;
        const rowCenterY = y + rowH * idx + rowH / 2;
        if (idx > 0) {
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.34)';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(x + 14, y + rowH * idx);
            ctx.lineTo(x + w - 14, y + rowH * idx);
            ctx.stroke();
        }
        const badgeW = 54;
        const badgeH = is5v5 ? 25 : 30;
        const badgeX = isLeft ? x + 14 : x + w - 14 - badgeW;
        const badgeY = rowCenterY - badgeH / 2;
        ctx.fillStyle = tagColor;
        drawRoundedRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 7);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = is5v5 ? 'bold 13.5px sans-serif' : 'bold 15px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(rowItem.posLabel, badgeX + badgeW / 2, rowCenterY + 0.5);
        const label = `${rowItem.label}${rowItem.isCap && slot ? ' (C)' : ''}${slot?.warningCard ? ' [WC]' : ''}`;
        ctx.fillStyle = slot ? '#0f172a' : '#94a3b8';
        ctx.font = slot ? (is5v5 ? 'bold 16px sans-serif' : 'bold 19px sans-serif') : 'italic 15px sans-serif';
        ctx.textBaseline = 'middle';
        const maxNameWidth = w - badgeW - 44;
        const safeName = truncateCanvasText(ctx, label, maxNameWidth);
        if (isLeft) {
            ctx.textAlign = 'left';
            ctx.fillText(safeName, badgeX + badgeW + 12, rowCenterY + 0.5);
        }
        else {
            ctx.textAlign = 'right';
            ctx.fillText(safeName, badgeX - 12, rowCenterY + 0.5);
        }
    });
}
function buildScoreboardCanvas(match, coverImg) {
    const canvas = createCanvas(WIDTH, HEIGHT);
    const ctx = canvas.getContext('2d');
    if (coverImg) {
        drawCoverImage(ctx, coverImg, 0, 0, WIDTH, HEIGHT, 0.5);
        ctx.fillStyle = 'rgba(7, 17, 34, 0.55)';
        ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }
    else {
        drawStadiumBackdrop(ctx);
    }
    const bannerW = 246;
    const bannerH = 74;
    const bannerX = (WIDTH - bannerW) / 2;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.moveTo(bannerX, 0);
    ctx.lineTo(bannerX + bannerW, 0);
    ctx.lineTo(bannerX + bannerW - 14, bannerH - 14);
    ctx.lineTo(WIDTH / 2, bannerH + 6);
    ctx.lineTo(bannerX + 14, bannerH - 14);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText('BLITZ FOOTBALL', WIDTH / 2, 21);
    ctx.font = '900 28px sans-serif';
    ctx.fillText(match.mode.toUpperCase(), WIDTH / 2, 48);
    ctx.fillStyle = '#bae6fd';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText('HOME', WIDTH / 2, 106);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.65)';
    ctx.shadowBlur = 8;
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 40px sans-serif';
    ctx.fillText(truncateCanvasText(ctx, match.teams[1].name.toUpperCase(), 580), WIDTH / 2, 144);
    ctx.restore();
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.68)';
    ctx.shadowBlur = 14;
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 92px sans-serif';
    ctx.fillText(`${match.teams[1].score} : ${match.teams[2].score}`, WIDTH / 2, 290);
    ctx.restore();
    const clockLabel = formatMatchClock(match).replace(/[^\x20-\x7E']/g, '').trim() || 'PRE MATCH';
    const pillW = Math.max(170, ctx.measureText(clockLabel).width * 0.3 + 120);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    drawRoundedRectPath(ctx, WIDTH / 2 - pillW / 2, 356, pillW, 34, 17);
    ctx.fill();
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.72)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.fillStyle = '#fde047';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText(clockLabel.toUpperCase(), WIDTH / 2, 373);
    const boxH = match.teamSize === '5v5' ? 230 : 180;
    const boxY = match.teamSize === '5v5' ? 184 : 208;
    drawTeamBox(ctx, match, 1, 28, boxY, 292, boxH);
    drawTeamBox(ctx, match, 2, WIDTH - 28 - 292, boxY, 292, boxH);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.65)';
    ctx.shadowBlur = 8;
    ctx.fillStyle = '#fca5a5';
    ctx.font = '900 40px sans-serif';
    ctx.fillText(truncateCanvasText(ctx, match.teams[2].name.toUpperCase(), 580), WIDTH / 2, 476);
    ctx.restore();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fecaca';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText('AWAY', WIDTH / 2, 514);
    return canvas;
}
export function renderScoreboardPng(match) {
    return buildScoreboardCanvas(match).toBuffer('image/png');
}
export function renderScoreboardWebp(match) {
    return buildScoreboardCanvas(match).toBuffer('image/webp', 85);
}
export async function renderScoreboardWebpAsync(match, coverUrl) {
    const coverImg = coverUrl ? await loadCachedImage(coverUrl) : null;
    return buildScoreboardCanvas(match, coverImg).toBuffer('image/webp', 85);
}
