import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { calculateAverageRating } from '../engine/matchStats.js';
import { drawCircularAvatar, drawCoverImage, drawRoundedRectPath, loadCachedImage, resolveSafeDisplayName, truncateCanvasText, } from './avatarCache.js';
const DEFAULT_BANNER_PATH = path.resolve(process.cwd(), 'assets', 'match', 'profile_banner_default.png');
let cachedDefaultBanner = null;
async function getDefaultProfileBanner() {
    if (cachedDefaultBanner)
        return cachedDefaultBanner;
    try {
        cachedDefaultBanner = await loadImage(fs.readFileSync(DEFAULT_BANNER_PATH));
        return cachedDefaultBanner;
    }
    catch {
        return null;
    }
}
export function renderLegacyRatingBox(rating) {
    const S = 128;
    const canvas = createCanvas(S, S);
    const ctx = canvas.getContext('2d');
    const bg = rating >= 8.5 ? '#ca8a04' : rating >= 7.0 ? '#16a34a' : rating >= 6.0 ? '#d97706' : '#dc2626';
    ctx.fillStyle = bg;
    drawRoundedRectPath(ctx, 4, 4, S - 8, S - 8, 22);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 54px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(rating.toFixed(1), S / 2, S / 2 + 2);
    return canvas.toBuffer('image/png');
}
function createNeonFrameCanvas(W, H) {
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext('2d');
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#040814');
    bg.addColorStop(0.55, '#0a1529');
    bg.addColorStop(1, '#040915');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.78)';
    ctx.lineWidth = 3;
    drawRoundedRectPath(ctx, 6, 6, W - 12, H - 12, 18);
    ctx.stroke();
    return { canvas, ctx };
}
export async function renderModernProfileCard(params) {
    const safeName = resolveSafeDisplayName(params.username, params.username);
    const maxBadges = Math.max(0, Math.min(8, params.badgeLimit ?? 5));
    const W = 1000;
    const pad = 14;
    const bw = W - pad * 2; // 972
    const bh = 546; // Exact 16:9 banner window (972x546) so full artwork renders uncropped
    const statsGap = 12;
    const sh = 232;
    const H = pad + bh + statsGap + sh + pad; // 818 unified single card (~1.22:1)
    const cleanRank = params.rankLabel
        .replace(/<a?:[a-zA-Z0-9_]+:\d+>/g, '')
        .replace(/[^\x20-\x7E']/g, '')
        .replace(/\*/g, '')
        .trim()
        .toUpperCase();
    const detectedRankId = params.rankId ??
        ['legend', 'champion', 'elite', 'diamond', 'platinum', 'pro', 'silver', 'bronze'].find((r) => cleanRank.toLowerCase().includes(r));
    const [badgeImgs, avatarImg, requestedBanner, rankImg] = await Promise.all([
        Promise.all((params.badgeIds ?? []).slice(0, maxBadges).map((id) => loadCachedImage(`badge://${id}.png`))),
        loadCachedImage(params.avatarSrc),
        loadCachedImage(params.bannerSrc),
        detectedRankId ? loadCachedImage(`rank://${detectedRankId}.png`) : Promise.resolve(null),
    ]);
    const bannerImg = requestedBanner ?? (await getDefaultProfileBanner());
    const { canvas, ctx } = createNeonFrameCanvas(W, H);
    ctx.save();
    drawRoundedRectPath(ctx, pad, pad, bw, bh, 14);
    ctx.clip();
    if (bannerImg) {
        drawCoverImage(ctx, bannerImg, pad, pad, bw, bh, 0.5);
    }
    else {
        const heroGrad = ctx.createLinearGradient(pad, pad, pad + bw, pad + bh);
        heroGrad.addColorStop(0, '#0f172a');
        heroGrad.addColorStop(0.5, '#1e3a8a');
        heroGrad.addColorStop(1, '#091532');
        ctx.fillStyle = heroGrad;
        ctx.fillRect(pad, pad, bw, bh);
    }
    // Bottom scrim only so upper & full width banner art stay sharp
    const scrimH = 152;
    const scrim = ctx.createLinearGradient(0, pad + bh - scrimH, 0, pad + bh);
    scrim.addColorStop(0, 'rgba(4, 9, 20, 0)');
    scrim.addColorStop(0.55, 'rgba(4, 9, 20, 0.56)');
    scrim.addColorStop(1, 'rgba(4, 9, 20, 0.92)');
    ctx.fillStyle = scrim;
    ctx.fillRect(pad, pad + bh - scrimH, bw, scrimH);
    ctx.restore();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
    ctx.lineWidth = 2;
    drawRoundedRectPath(ctx, pad, pad, bw, bh, 14);
    ctx.stroke();
    // AVG Rating badge top-right
    const avgRating = calculateAverageRating(params.stats.impactPoints, params.stats.matchesPlayed);
    ctx.fillStyle = 'rgba(9, 14, 28, 0.88)';
    drawRoundedRectPath(ctx, pad + bw - 198, pad + 16, 182, 54, 12);
    ctx.fill();
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fef08a';
    ctx.font = '900 26px sans-serif';
    ctx.fillText(`★ ${avgRating} AVG`, pad + bw - 107, pad + 44);
    // Badge showcase pill bottom-right
    const validBadges = badgeImgs.filter((img) => Boolean(img));
    let pillW = 0;
    if (validBadges.length > 0) {
        const iconSize = validBadges.length > 5 ? 38 : 44;
        const gap = 8;
        const padX = 14;
        pillW = validBadges.length * iconSize + (validBadges.length - 1) * gap + padX * 2;
        const pillH = iconSize + 16;
        const pillX = pad + bw - 16 - pillW;
        const pillY = pad + bh - pillH - 16;
        ctx.fillStyle = 'rgba(9, 14, 28, 0.90)';
        drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, 12);
        ctx.fill();
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.78)';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        validBadges.forEach((bImg, i) => {
            ctx.drawImage(bImg, pillX + padX + i * (iconSize + gap), pillY + 8, iconSize, iconSize);
        });
    }
    // Player Photo + Name + Rank bottom-left
    const nameMaxW = Math.max(280, bw - 180 - (pillW > 0 ? pillW + 24 : 20));
    drawCircularAvatar(ctx, pad + 74, pad + bh - 68, 56, avatarImg, safeName, '#38bdf8');
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 42px sans-serif';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.92)';
    ctx.shadowBlur = 8;
    ctx.fillText(truncateCanvasText(ctx, safeName.toUpperCase(), nameMaxW), pad + 148, pad + bh - 84);
    ctx.shadowBlur = 0;
    if (rankImg) {
        ctx.drawImage(rankImg, pad + 146, pad + bh - 62, 32, 32);
    }
    const rankTextX = rankImg ? pad + 186 : pad + 148;
    ctx.fillStyle = '#bae6fd';
    ctx.font = '800 19px sans-serif';
    ctx.fillText(truncateCanvasText(ctx, `BLITZ FOOTBALL  •  RANK: ${cleanRank}`, nameMaxW - (rankImg ? 38 : 0)), rankTextX, pad + bh - 44);
    // Unified Bottom 3-Column Neon Blitz Stats Grid
    const sy = pad + bh + statsGap;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
    drawRoundedRectPath(ctx, pad, sy, bw, sh, 14);
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.42)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    const s = params.stats;
    const drawCol = (bx, colW, header, accent, rows) => {
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = accent;
        ctx.font = '800 17px sans-serif';
        ctx.fillText(header, bx, sy + 24);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.fillRect(bx, sy + 39, colW, 1.5);
        rows.forEach(([label, val, valColor], idx) => {
            const ry = sy + 66 + idx * 42;
            ctx.fillStyle = '#cbd5e1';
            ctx.font = '700 15px sans-serif';
            ctx.textAlign = 'left';
            ctx.fillText(label, bx, ry);
            ctx.fillStyle = valColor ?? '#ffffff';
            ctx.font = '900 24px sans-serif';
            ctx.textAlign = 'right';
            ctx.fillText(val, bx + colW, ry);
            if (idx < rows.length - 1) {
                ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
                ctx.fillRect(bx, ry + 18, colW, 1);
            }
        });
    };
    const innerPad = 24;
    const colGap = 26;
    const colW = (bw - innerPad * 2 - colGap * 2) / 3;
    drawCol(pad + innerPad, colW, 'MATCH & ATTACK', '#38bdf8', [
        ['RECORD', `${s.matchesPlayed} (${s.wins}-${s.draws}-${s.losses})`],
        ['GOALS / ASSISTS', `${s.goals} / ${s.assists}`],
        ['DRIBBLES / PASSES', `${s.successfulDribbles} / ${s.passesCompleted}`],
        ['MVPS WON', String(s.mvps), '#facc15'],
    ]);
    drawCol(pad + innerPad + colW + colGap, colW, 'DEFENSE & CONTROL', '#38bdf8', [
        ['SAVES MADE', String(s.saves)],
        ['INTERCEPTIONS', String(s.interceptions)],
        ['TACKLES WON', String(s.tacklesWon)],
        ['POSSESSION WON', String(s.possessionWon)],
    ]);
    drawCol(pad + innerPad + (colW + colGap) * 2, colW, 'PENALTIES & TOURNEY', '#facc15', [
        ['PENALTY GOALS', String(s.penaltyGoals)],
        ['PENALTY SAVES', String(s.penaltySaves)],
        ['TOURNEY MP', String(s.tournamentMatches), '#facc15'],
        ['TOURNEY G/A/S', `${s.tournamentGoals} / ${s.tournamentAssists} / ${s.tournamentSaves}`, '#facc15'],
    ]);
    return canvas.toBuffer('image/webp', 92);
}
