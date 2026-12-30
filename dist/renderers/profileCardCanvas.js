import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { calculateAverageRating } from '../engine/matchStats.js';
import { getChampionsRankPoints, getGlobalRankPoints, resolveRankTier } from '../engine/rankSystem.js';
import { drawCoverImage, drawRoundedRectPath, loadCachedImage, resolveSafeDisplayName, truncateCanvasText, } from './avatarCache.js';
import { drawCleanBackdrop, drawMonogramCircle, FONT_SANS, UI_THEME } from './broadcastTheme.js';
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
    ctx.font = `bold 54px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(rating.toFixed(1), S / 2, S / 2 + 2);
    return canvas.toBuffer('image/png');
}
export async function renderModernProfileCard(params) {
    const safeName = resolveSafeDisplayName(params.username, params.username);
    const s = params.stats;
    const W = 640;
    const pad = 16;
    const bw = W - pad * 2;
    const bannerH = 342;
    const badgeRowH = 68;
    const tileGap = 12;
    const tileH = 112;
    const H = pad + bannerH + 14 + badgeRowH + 14 + tileH * 3 + tileGap * 2 + pad; // 824
    const maxBadges = Math.max(0, Math.min(8, params.badgeLimit ?? 5));
    const totalBadges = params.badgeIds ?? [];
    const shownIds = totalBadges.slice(0, maxBadges);
    const extraCount = Math.max(0, totalBadges.length - shownIds.length);
    const globalRp = getGlobalRankPoints(s);
    const champRp = getChampionsRankPoints(s);
    const globalTier = resolveRankTier(globalRp, 'global');
    const champTier = resolveRankTier(champRp, 'champions');
    const avg = calculateAverageRating(s.impactPoints, s.matchesPlayed);
    const avgNum = Number(avg);
    const winRate = s.matchesPlayed > 0 ? Math.round((s.wins / s.matchesPlayed) * 100) : 0;
    const [avatarImg, requestedBanner, globalRankImg, champRankImg, badgeImgs] = await Promise.all([
        loadCachedImage(params.avatarSrc),
        loadCachedImage(params.bannerSrc),
        loadCachedImage(`rank://${params.rankId ?? globalTier.id}.png`),
        loadCachedImage(`rank://${champTier.id}.png`),
        Promise.all(shownIds.map((id) => loadCachedImage(`badge://${id}.png`))),
    ]);
    const bannerImg = requestedBanner ?? (await getDefaultProfileBanner());
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext('2d');
    drawCleanBackdrop(ctx, W, H, UI_THEME.brandBlue, UI_THEME.pitchGreen);
    ctx.save();
    drawRoundedRectPath(ctx, pad, pad, bw, bannerH, 14);
    ctx.clip();
    if (bannerImg) {
        drawCoverImage(ctx, bannerImg, pad, pad, bw, bannerH, 0.35);
    }
    else {
        const bg = ctx.createLinearGradient(pad, pad, pad + bw, pad + bannerH);
        bg.addColorStop(0, '#0F172A');
        bg.addColorStop(0.55, '#172554');
        bg.addColorStop(1, '#09111E');
        ctx.fillStyle = bg;
        ctx.fillRect(pad, pad, bw, bannerH);
    }
    const scrim = ctx.createLinearGradient(0, pad + bannerH - 155, 0, pad + bannerH);
    scrim.addColorStop(0, 'rgba(11, 15, 23, 0)');
    scrim.addColorStop(0.45, 'rgba(11, 15, 23, 0.68)');
    scrim.addColorStop(1, 'rgba(11, 15, 23, 0.95)');
    ctx.fillStyle = scrim;
    ctx.fillRect(pad, pad + bannerH - 155, bw, 155);
    const topScrim = ctx.createLinearGradient(0, pad, 0, pad + 82);
    topScrim.addColorStop(0, 'rgba(11, 15, 23, 0.72)');
    topScrim.addColorStop(1, 'rgba(11, 15, 23, 0)');
    ctx.fillStyle = topScrim;
    ctx.fillRect(pad, pad, bw, 82);
    ctx.restore();
    ctx.strokeStyle = UI_THEME.borderStrong;
    ctx.lineWidth = 1.5;
    drawRoundedRectPath(ctx, pad, pad, bw, bannerH, 14);
    ctx.stroke();
    const drawRankPill = (rx, ry, title, icon, accentColor) => {
        ctx.save();
        ctx.font = `bold 14px ${FONT_SANS}`;
        const textW = ctx.measureText(title).width;
        const iconW = icon ? 26 : 0;
        const pw = Math.ceil(12 + iconW + (icon ? 8 : 0) + textW + 14);
        const ph = 38;
        ctx.fillStyle = 'rgba(11, 15, 23, 0.86)';
        drawRoundedRectPath(ctx, rx, ry, pw, ph, 9);
        ctx.fill();
        ctx.strokeStyle = accentColor;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        if (icon)
            ctx.drawImage(icon, rx + 10, ry + 6, 26, 26);
        ctx.fillStyle = UI_THEME.textPrimary;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(title, rx + 12 + (icon ? 32 : 0), ry + ph / 2 + 0.5);
        ctx.restore();
        return pw;
    };
    const gW = drawRankPill(pad + 14, pad + 14, `${globalTier.name.toUpperCase()} ${globalRp}`, globalRankImg, 'rgba(59,130,246,0.65)');
    if (champRp > 0 || s.tournamentMatches > 0) {
        drawRankPill(pad + 14 + gW + 10, pad + 14, `CHAMP ${champRp}`, champRankImg, 'rgba(245,158,11,0.65)');
    }
    ctx.fillStyle = avgNum >= 7.0 ? UI_THEME.pitchGreen : UI_THEME.cardAmber;
    drawRoundedRectPath(ctx, pad + bw - 126, pad + 14, 112, 46, 10);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `bold 21px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${avg} AVG`, pad + bw - 70, pad + 37);
    const avatarR = 46;
    const avatarX = pad + 18 + avatarR;
    const avatarY = pad + bannerH - 16 - avatarR;
    if (avatarImg) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(avatarX, avatarY, avatarR, 0, Math.PI * 2);
        ctx.clip();
        drawCoverImage(ctx, avatarImg, avatarX - avatarR, avatarY - avatarR, avatarR * 2, avatarR * 2, 0.2);
        ctx.restore();
        ctx.beginPath();
        ctx.arc(avatarX, avatarY, avatarR, 0, Math.PI * 2);
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = '#FFFFFF';
        ctx.stroke();
    }
    else {
        drawMonogramCircle(ctx, avatarX, avatarY, avatarR, safeName, UI_THEME.home);
    }
    const nameX = avatarX + avatarR + 18;
    const nameMaxW = bw - nameX - 18;
    ctx.fillStyle = UI_THEME.textPrimary;
    ctx.font = `bold 32px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateCanvasText(ctx, safeName, nameMaxW), nameX, avatarY - 12);
    ctx.fillStyle = UI_THEME.textSecondary;
    ctx.font = `bold 16px ${FONT_SANS}`;
    ctx.fillText(truncateCanvasText(ctx, params.bio || 'Blitz Football Player', nameMaxW), nameX, avatarY + 20);
    const bY = pad + bannerH + 14;
    ctx.fillStyle = UI_THEME.bgElevated;
    drawRoundedRectPath(ctx, pad, bY, bw, badgeRowH, 12);
    ctx.fill();
    ctx.strokeStyle = UI_THEME.borderSubtle;
    ctx.stroke();
    ctx.fillStyle = UI_THEME.textMuted;
    ctx.font = `bold 14px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText(`BADGES (${totalBadges.length})`, pad + 18, bY + badgeRowH / 2);
    const validBadges = badgeImgs.filter((img) => Boolean(img));
    if (maxBadges === 0) {
        ctx.fillStyle = UI_THEME.textSecondary;
        ctx.font = `bold 15px ${FONT_SANS}`;
        ctx.textAlign = 'right';
        ctx.fillText('Hidden (/profile badge_limit)', pad + bw - 18, bY + badgeRowH / 2);
    }
    else if (validBadges.length === 0) {
        ctx.fillStyle = UI_THEME.textSecondary;
        ctx.font = `bold 15px ${FONT_SANS}`;
        ctx.textAlign = 'right';
        ctx.fillText('Debutant • Play matches to unlock', pad + bw - 18, bY + badgeRowH / 2);
    }
    else {
        const iconS = 46;
        const gap = 10;
        const extraW = extraCount > 0 ? 44 : 0;
        let bx = pad + bw - 16 - (validBadges.length * iconS + (validBadges.length - 1) * gap + extraW);
        validBadges.forEach((bImg) => {
            ctx.drawImage(bImg, bx, bY + 11, iconS, iconS);
            bx += iconS + gap;
        });
        if (extraCount > 0) {
            ctx.fillStyle = UI_THEME.textSecondary;
            ctx.font = `bold 18px ${FONT_SANS}`;
            ctx.textAlign = 'left';
            ctx.fillText(`+${extraCount}`, bx, bY + badgeRowH / 2);
        }
    }
    const tilesY = bY + badgeRowH + 14;
    const tw = (bw - tileGap) / 2;
    const tiles = [
        { label: 'MATCHES  •  WIN RATE', val: `${s.matchesPlayed}  (${winRate}%)`, sub: `${s.wins}W - ${s.draws}D - ${s.losses}L` },
        { label: 'GOALS  •  ASSISTS', val: `${s.goals}G  /  ${s.assists}A`, sub: `${s.goals + s.assists} G/A • ${s.mvps} MVPs`, hi: true },
        { label: 'DRIBBLES  •  PASSES', val: `${s.successfulDribbles}  /  ${s.passesCompleted}`, sub: `Possession Won: ${s.possessionWon}` },
        { label: 'SAVES  •  DEFENSE', val: `${s.saves} Saves`, sub: `${s.interceptions} Int • ${s.tacklesWon} Tackles` },
        { label: 'PENALTIES (G / S)', val: `${s.penaltyGoals}  /  ${s.penaltySaves}`, sub: `${s.penaltiesWon}W - ${s.penaltiesLost}L Duels` },
        { label: 'TOURNAMENT STATS', val: `${s.tournamentGoals}G  ${s.tournamentAssists}A`, sub: `${s.tournamentMatches} MP • ${s.tournamentSaves} Saves`, amber: true },
    ];
    tiles.forEach((t, i) => {
        const col = i % 2;
        const row = Math.floor(i / 2);
        const x = pad + col * (tw + tileGap);
        const y = tilesY + row * (tileH + tileGap);
        ctx.fillStyle = UI_THEME.bgElevated;
        drawRoundedRectPath(ctx, x, y, tw, tileH, 12);
        ctx.fill();
        ctx.strokeStyle = t.hi ? 'rgba(16,185,129,0.35)' : t.amber ? 'rgba(245,158,11,0.32)' : UI_THEME.borderSubtle;
        ctx.stroke();
        ctx.fillStyle = UI_THEME.textMuted;
        ctx.font = `bold 13px ${FONT_SANS}`;
        ctx.textAlign = 'left';
        ctx.fillText(t.label, x + 18, y + 24);
        ctx.fillStyle = t.hi ? '#6EE7B7' : t.amber ? '#FCD34D' : UI_THEME.textPrimary;
        ctx.font = `bold 29px ${FONT_SANS}`;
        ctx.fillText(truncateCanvasText(ctx, t.val, tw - 36), x + 18, y + 59);
        ctx.fillStyle = UI_THEME.textSecondary;
        ctx.font = `bold 14px ${FONT_SANS}`;
        ctx.fillText(truncateCanvasText(ctx, t.sub, tw - 36), x + 18, y + 90);
    });
    return canvas.toBuffer('image/webp', 92);
}
