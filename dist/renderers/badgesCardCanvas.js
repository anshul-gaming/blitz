import { createCanvas } from '@napi-rs/canvas';
import { HIDDEN_BADGE_DEFS } from '../engine/hiddenBadges.js';
import { BADGE_DEFS } from '../engine/shopCatalog.js';
import { drawCoverImage, drawRoundedRectPath, loadCachedImage, resolveSafeDisplayName, truncateCanvasText } from './avatarCache.js';
export async function renderBadgesVaultCard(params) {
    const unlockedSecrets = HIDDEN_BADGE_DEFS.filter((b) => params.unlockedIds.has(b.id));
    const visibleDefs = [
        ...BADGE_DEFS.map((b) => ({ id: b.id, label: b.label, fallbackType: b.category.toUpperCase() })),
        ...unlockedSecrets.map((b) => ({ id: b.id, label: b.label, fallbackType: 'SECRET' })),
    ];
    const cols = 4;
    const rows = Math.ceil(visibleDefs.length / cols);
    const cellW = 196;
    const cellH = 122;
    const padX = 28;
    const padTop = 78;
    const gap = 14;
    const W = padX * 2 + cols * cellW + (cols - 1) * gap;
    const H = padTop + rows * cellH + (rows - 1) * gap + 28;
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext('2d');
    const coverImg = params.coverUrl ? await loadCachedImage(params.coverUrl) : null;
    if (coverImg) {
        drawCoverImage(ctx, coverImg, 0, 0, W, H, 0.5);
        ctx.fillStyle = 'rgba(4, 9, 20, 0.68)';
        ctx.fillRect(0, 0, W, H);
    }
    else {
        const bg = ctx.createLinearGradient(0, 0, W, H);
        bg.addColorStop(0, '#040914');
        bg.addColorStop(0.55, '#0b182e');
        bg.addColorStop(1, '#040914');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, W, H);
    }
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.55)';
    ctx.lineWidth = 2;
    drawRoundedRectPath(ctx, 12, 12, W - 24, H - 24, 16);
    ctx.stroke();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#facc15';
    ctx.font = '900 24px sans-serif';
    const safeUser = resolveSafeDisplayName(params.username, params.username).toUpperCase();
    ctx.fillText(truncateCanvasText(ctx, `BLITZ BADGE VAULT  •  ${safeUser}`, W - 260), 30, 44);
    const publicUnlockedCount = BADGE_DEFS.filter((b) => params.unlockedIds.has(b.id)).length;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#94a3b8';
    ctx.font = '800 15px sans-serif';
    const secretSuffix = unlockedSecrets.length > 0 ? `  •  +${unlockedSecrets.length} SECRET` : '';
    ctx.fillText(`${publicUnlockedCount} / ${BADGE_DEFS.length} UNLOCKED${secretSuffix}`, W - 30, 44);
    const imgs = await Promise.all(visibleDefs.map((b) => loadCachedImage(`badge://${b.id}.png`)));
    visibleDefs.forEach((b, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const x = padX + col * (cellW + gap);
        const y = padTop + row * (cellH + gap);
        const unlocked = params.unlockedIds.has(b.id);
        ctx.save();
        ctx.fillStyle = unlocked ? 'rgba(15, 23, 42, 0.92)' : 'rgba(9, 13, 24, 0.72)';
        drawRoundedRectPath(ctx, x, y, cellW, cellH, 12);
        ctx.fill();
        ctx.strokeStyle = unlocked ? 'rgba(250, 204, 21, 0.85)' : 'rgba(148, 163, 184, 0.22)';
        ctx.lineWidth = unlocked ? 1.8 : 1;
        ctx.stroke();
        const img = imgs[idx];
        ctx.globalAlpha = unlocked ? 1 : 0.26;
        if (img) {
            ctx.drawImage(img, x + cellW / 2 - 28, y + 14, 56, 56);
        }
        ctx.globalAlpha = unlocked ? 1 : 0.5;
        ctx.textAlign = 'center';
        ctx.fillStyle = unlocked ? '#fef08a' : '#94a3b8';
        ctx.font = '800 14px sans-serif';
        ctx.fillText(truncateCanvasText(ctx, b.label, cellW - 20), x + cellW / 2, y + 88);
        ctx.font = '700 11px sans-serif';
        ctx.fillStyle = unlocked ? '#4ade80' : '#64748b';
        ctx.fillText(unlocked ? (b.fallbackType === 'SECRET' ? 'SECRET UNLOCKED' : 'UNLOCKED') : b.fallbackType, x + cellW / 2, y + 106);
        ctx.restore();
    });
    return canvas.toBuffer('image/png');
}
