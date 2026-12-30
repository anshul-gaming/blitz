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
    const W = 1040;
    const H = 520;
    const pad = 18;
    const leftW = 420;
    const heroH = 302;
    const badgeTop = pad + heroH + 14;
    const badgeH = H - pad - badgeTop;
    const rightX = pad + leftW + 16;
    const rightW = W - rightX - pad;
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
    // Left hero card (banner + rank pills + rating + avatar + bio)
    ctx.save();
    drawRoundedRectPath(ctx, pad, pad, leftW, heroH, 14);
    ctx.clip();
    if (bannerImg) {
        drawCoverImage(ctx, bannerImg, pad, pad, leftW, heroH, 0.35);
    }
    else {
        const bg = ctx.createLinearGradient(pad, pad, pad + leftW, pad + heroH);
        bg.addColorStop(0, '#0F172A');
        bg.addColorStop(0.55, '#172554');
        bg.addColorStop(1, '#09111E');
        ctx.fillStyle = bg;
        ctx.fillRect(pad, pad, leftW, heroH);
    }
    const scrim = ctx.createLinearGradient(0, pad + heroH - 145, 0, pad + heroH);
    scrim.addColorStop(0, 'rgba(11, 15, 23, 0)');
    scrim.addColorStop(0.45, 'rgba(11, 15, 23, 0.72)');
    scrim.addColorStop(1, 'rgba(11, 15, 23, 0.96)');
    ctx.fillStyle = scrim;
    ctx.fillRect(pad, pad + heroH - 145, leftW, 145);
    const topScrim = ctx.createLinearGradient(0, pad, 0, pad + 72);
    topScrim.addColorStop(0, 'rgba(11, 15, 23, 0.72)');
    topScrim.addColorStop(1, 'rgba(11, 15, 23, 0)');
    ctx.fillStyle = topScrim;
    ctx.fillRect(pad, pad, leftW, 72);
    ctx.restore();
    ctx.strokeStyle = UI_THEME.borderStrong;
    ctx.lineWidth = 1.5;
    drawRoundedRectPath(ctx, pad, pad, leftW, heroH, 14);
    ctx.stroke();
    const drawRankPill = (rx, ry, title, icon, accentColor) => {
        ctx.save();
        ctx.font = `bold 13px ${FONT_SANS}`;
        const textW = ctx.measureText(title).width;
        const iconW = icon ? 22 : 0;
        const pw = Math.ceil(10 + iconW + (icon ? 6 : 0) + textW + 12);
        const ph = 34;
        ctx.fillStyle = 'rgba(11, 15, 23, 0.86)';
        drawRoundedRectPath(ctx, rx, ry, pw, ph, 9);
        ctx.fill();
        ctx.strokeStyle = accentColor;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        if (icon)
            ctx.drawImage(icon, rx + 8, ry + 6, 22, 22);
        ctx.fillStyle = UI_THEME.textPrimary;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(title, rx + 10 + (icon ? 28 : 0), ry + ph / 2 + 0.5);
        ctx.restore();
        return pw;
    };
    const gW = drawRankPill(pad + 12, pad + 12, `${globalTier.name.toUpperCase()} ${globalRp}`, globalRankImg, 'rgba(59,130,246,0.68)');
    if (champRp > 0 || s.tournamentMatches > 0) {
        drawRankPill(pad + 12 + gW + 8, pad + 12, `CHAMP ${champRp}`, champRankImg, 'rgba(245,158,11,0.68)');
    }
    ctx.fillStyle = avgNum >= 7.0 ? UI_THEME.pitchGreen : UI_THEME.cardAmber;
    drawRoundedRectPath(ctx, pad + leftW - 110, pad + 12, 98, 40, 10);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `bold 19px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${avg} AVG`, pad + leftW - 61, pad + 32);
    const avatarR = 40;
    const avatarX = pad + 16 + avatarR;
    const avatarY = pad + heroH - 16 - avatarR;
    if (avatarImg) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(avatarX, avatarY, avatarR, 0, Math.PI * 2);
        ctx.clip();
        drawCoverImage(ctx, avatarImg, avatarX - avatarR, avatarY - avatarR, avatarR * 2, avatarR * 2, 0.2);
        ctx.restore();
        ctx.beginPath();
        ctx.arc(avatarX, avatarY, avatarR, 0, Math.PI * 2);
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#FFFFFF';
        ctx.stroke();
    }
    else {
        drawMonogramCircle(ctx, avatarX, avatarY, avatarR, safeName, UI_THEME.home);
    }
    const nameX = avatarX + avatarR + 14;
    const nameMaxW = pad + leftW - nameX - 14;
    ctx.fillStyle = UI_THEME.textPrimary;
    ctx.font = `bold 27px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateCanvasText(ctx, safeName, nameMaxW), nameX, avatarY - 11);
    ctx.fillStyle = UI_THEME.textSecondary;
    ctx.font = `bold 14.5px ${FONT_SANS}`;
    ctx.fillText(truncateCanvasText(ctx, params.bio || 'Blitz Football Player', nameMaxW), nameX, avatarY + 17);
    // Bottom-left Badges card
    ctx.fillStyle = UI_THEME.bgElevated;
    drawRoundedRectPath(ctx, pad, badgeTop, leftW, badgeH, 14);
    ctx.fill();
    ctx.strokeStyle = UI_THEME.borderSubtle;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = UI_THEME.textMuted;
    ctx.font = `bold 13px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText(`BADGES (${totalBadges.length})`, pad + 16, badgeTop + 26);
    ctx.fillStyle = UI_THEME.textSecondary;
    ctx.textAlign = 'right';
    ctx.fillText(`Global ${globalRp} RP • Champ ${champRp} RP`, pad + leftW - 16, badgeTop + 26);
    const validBadges = badgeImgs.filter((img) => Boolean(img));
    const badgeRowMidY = badgeTop + 104;
    if (maxBadges === 0) {
        ctx.fillStyle = UI_THEME.textSecondary;
        ctx.font = `bold 15px ${FONT_SANS}`;
        ctx.textAlign = 'center';
        ctx.fillText('Hidden (/profile badge_limit)', pad + leftW / 2, badgeRowMidY);
    }
    else if (validBadges.length === 0) {
        ctx.fillStyle = UI_THEME.textSecondary;
        ctx.font = `bold 15px ${FONT_SANS}`;
        ctx.textAlign = 'center';
        ctx.fillText('Debutant • Play matches to unlock badges', pad + leftW / 2, badgeRowMidY);
    }
    else {
        const iconS = 54;
        const gap = 12;
        const extraW = extraCount > 0 ? 44 : 0;
        const totalW = validBadges.length * iconS + (validBadges.length - 1) * gap + extraW;
        let bx = pad + Math.max(16, (leftW - totalW) / 2);
        validBadges.forEach((bImg) => {
            ctx.drawImage(bImg, bx, badgeRowMidY - iconS / 2, iconS, iconS);
            bx += iconS + gap;
        });
        if (extraCount > 0) {
            ctx.fillStyle = UI_THEME.textSecondary;
            ctx.font = `bold 19px ${FONT_SANS}`;
            ctx.textAlign = 'left';
            ctx.fillText(`+${extraCount}`, bx, badgeRowMidY);
        }
    }
    // Right 2x3 Spacious Broadcast Stat Grid (fits full width on PC!)
    const tileGap = 14;
    const tw = (rightW - tileGap) / 2;
    const tileH = (H - pad * 2 - tileGap * 2) / 3;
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
        const x = rightX + col * (tw + tileGap);
        const y = pad + row * (tileH + tileGap);
        ctx.fillStyle = UI_THEME.bgElevated;
        drawRoundedRectPath(ctx, x, y, tw, tileH, 13);
        ctx.fill();
        ctx.strokeStyle = t.hi ? 'rgba(16,185,129,0.38)' : t.amber ? 'rgba(245,158,11,0.34)' : UI_THEME.borderSubtle;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = UI_THEME.textMuted;
        ctx.font = `bold 13.5px ${FONT_SANS}`;
        ctx.textAlign = 'left';
        ctx.fillText(t.label, x + 20, y + 30);
        ctx.fillStyle = t.hi ? '#6EE7B7' : t.amber ? '#FCD34D' : UI_THEME.textPrimary;
        ctx.font = `bold 32px ${FONT_SANS}`;
        ctx.fillText(truncateCanvasText(ctx, t.val, tw - 40), x + 20, y + 78);
        ctx.fillStyle = UI_THEME.textSecondary;
        ctx.font = `bold 15px ${FONT_SANS}`;
        ctx.fillText(truncateCanvasText(ctx, t.sub, tw - 40), x + 20, y + 120);
    });
    return canvas.toBuffer('image/webp', 92);
}
