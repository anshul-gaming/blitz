import { createCanvas } from '@napi-rs/canvas';
import { getChampionsRankPoints, getGlobalRankPoints, resolveRankTier } from '../engine/rankSystem.js';
import { drawCircularAvatar, drawRoundedRectPath, ensureCanvasFonts, loadCachedImage, resolveSafeDisplayName, truncateCanvasText, } from './avatarCache.js';
const PODIUM_STYLES = [
    { badge: '#1 GOLD', ring: '#facc15', fillTop: '#1e1b08', fillBot: '#0e172a', border: 'rgba(250, 204, 21, 0.88)', text: '#fef08a' },
    { badge: '#2 SILVER', ring: '#e2e8f0', fillTop: '#162033', fillBot: '#0b1324', border: 'rgba(203, 213, 225, 0.72)', text: '#f1f5f9' },
    { badge: '#3 BRONZE', ring: '#fb923c', fillTop: '#23140c', fillBot: '#0b1324', border: 'rgba(251, 146, 60, 0.72)', text: '#fed7aa' },
];
export async function renderLeaderboardCard(params) {
    ensureCanvasFonts();
    const W = 960;
    const rowsCount = params.rows.length;
    const listCount = Math.max(0, rowsCount - 3);
    const H = rowsCount === 0 ? 340 : rowsCount <= 3 ? 420 : 418 + listCount * 54 + 28;
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext('2d');
    // Deep obsidian arena gradient background
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#030816');
    bg.addColorStop(0.5, '#0b1730');
    bg.addColorStop(1, '#040916');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(W * 0.5, 40, 20, W * 0.5, 40, 480);
    glow.addColorStop(0, 'rgba(56, 189, 248, 0.20)');
    glow.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    // Outer Neon Frame
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.72)';
    ctx.lineWidth = 3;
    drawRoundedRectPath(ctx, 8, 8, W - 16, H - 16, 18);
    ctx.stroke();
    // Header Banner
    const isChamp = params.metric.startsWith('tournament_');
    const accent = isChamp ? '#facc15' : '#38bdf8';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = accent;
    ctx.font = '800 15px sans-serif';
    ctx.fillText(`BLITZ FOOTBALL  •  ${params.subtitle.toUpperCase()}`, 32, 38);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 34px sans-serif';
    ctx.fillText(truncateCanvasText(ctx, params.title.toUpperCase(), 620), 32, 74);
    // Right Guild Pill
    ctx.font = '700 14px sans-serif';
    const guildTag = truncateCanvasText(ctx, params.guildName || 'SERVER RANKINGS', 240);
    const tagW = Math.min(270, ctx.measureText(guildTag).width + 28);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
    drawRoundedRectPath(ctx, W - 32 - tagW, 28, tagW, 34, 10);
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#bae6fd';
    ctx.textAlign = 'center';
    ctx.fillText(guildTag, W - 32 - tagW / 2, 45);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(32, 104, W - 64, 1.5);
    if (rowsCount === 0) {
        ctx.textAlign = 'center';
        ctx.fillStyle = '#94a3b8';
        ctx.font = '800 24px sans-serif';
        ctx.fillText('NO STATS RECORDED YET', W / 2, 200);
        ctx.font = '600 16px sans-serif';
        ctx.fillStyle = '#64748b';
        ctx.fillText('Complete a match via /create to claim the #1 spotlight!', W / 2, 238);
        return canvas.toBuffer('image/webp', 92);
    }
    const useChampCrest = params.metric === 'tournament_rank_points';
    const [avatarImgs, crestImgs] = await Promise.all([
        Promise.all(params.rows.map((r) => loadCachedImage(r.avatarUrl ?? null))),
        Promise.all(params.rows.map((r) => {
            const pts = useChampCrest ? getChampionsRankPoints(r.stats) : getGlobalRankPoints(r.stats);
            const tier = resolveRankTier(pts, useChampCrest ? 'champions' : 'global');
            return loadCachedImage(`rank://${tier.id}.png`);
        })),
    ]);
    // Top 3 Spotlight Podium Cards
    const top3 = params.rows.slice(0, 3);
    const gap = 16;
    const cardW = (W - 64 - gap * 2) / 3;
    const cardY = 124;
    const cardH = 266;
    top3.forEach((row, idx) => {
        const st = PODIUM_STYLES[idx];
        const cxCard = 32 + idx * (cardW + gap);
        const midX = cxCard + cardW / 2;
        const g = ctx.createLinearGradient(cxCard, cardY, cxCard, cardY + cardH);
        g.addColorStop(0, st.fillTop);
        g.addColorStop(1, st.fillBot);
        ctx.fillStyle = g;
        drawRoundedRectPath(ctx, cxCard, cardY, cardW, cardH, 16);
        ctx.fill();
        ctx.strokeStyle = st.border;
        ctx.lineWidth = idx === 0 ? 2.6 : 1.8;
        ctx.stroke();
        // Rank badge pill top-center
        ctx.fillStyle = st.ring;
        drawRoundedRectPath(ctx, midX - 54, cardY + 12, 108, 24, 8);
        ctx.fill();
        ctx.fillStyle = '#090d16';
        ctx.font = '900 13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(st.badge, midX, cardY + 25);
        const safeName = resolveSafeDisplayName(row.stats.username, row.stats.username);
        drawCircularAvatar(ctx, midX, cardY + 86, 38, avatarImgs[idx] ?? null, safeName, st.ring);
        const crest = crestImgs[idx] ?? null;
        if (crest) {
            ctx.drawImage(crest, cxCard + cardW - 44, cardY + 12, 32, 32);
        }
        ctx.fillStyle = '#ffffff';
        ctx.font = '900 20px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(truncateCanvasText(ctx, safeName, cardW - 24), midX, cardY + 148);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '700 13px sans-serif';
        ctx.fillText(truncateCanvasText(ctx, row.subText, cardW - 24), midX, cardY + 174);
        // Metric value pill
        ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
        drawRoundedRectPath(ctx, cxCard + 18, cardY + 196, cardW - 36, 54, 12);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = st.text;
        ctx.font = `900 ${row.valueText.length > 6 ? 26 : 30}px sans-serif`;
        ctx.fillText(row.valueText, midX, cardY + 219);
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '700 11px sans-serif';
        ctx.fillText(row.unitLabel.toUpperCase(), midX, cardY + 240);
    });
    // Rows #4 to #10
    let y = cardY + cardH + 20;
    for (let i = 3; i < rowsCount; i++) {
        const row = params.rows[i];
        const rowH = 46;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
        drawRoundedRectPath(ctx, 32, y, W - 64, rowH, 12);
        ctx.fill();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        // Rank pill
        ctx.fillStyle = 'rgba(30, 41, 59, 0.95)';
        drawRoundedRectPath(ctx, 42, y + 8, 42, 30, 8);
        ctx.fill();
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '900 15px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`#${i + 1}`, 63, y + 23);
        const safeName = resolveSafeDisplayName(row.stats.username, row.stats.username);
        drawCircularAvatar(ctx, 108, y + 23, 15, avatarImgs[i] ?? null, safeName, '#38bdf8');
        const crest = crestImgs[i] ?? null;
        if (crest)
            ctx.drawImage(crest, 132, y + 9, 28, 28);
        const nameX = crest ? 168 : 136;
        ctx.textAlign = 'left';
        ctx.fillStyle = '#f8fafc';
        ctx.font = '800 17px sans-serif';
        ctx.fillText(truncateCanvasText(ctx, safeName, 320), nameX, y + 23);
        ctx.textAlign = 'right';
        ctx.fillStyle = '#94a3b8';
        ctx.font = '700 13px sans-serif';
        ctx.fillText(truncateCanvasText(ctx, row.subText, 240), W - 208, y + 23);
        // Value pill on right
        ctx.fillStyle = 'rgba(14, 165, 233, 0.16)';
        drawRoundedRectPath(ctx, W - 190, y + 7, 148, 32, 9);
        ctx.fill();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = '900 18px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`${row.valueText} ${row.unitLabel}`, W - 116, y + 24);
        y += 54;
    }
    return canvas.toBuffer('image/webp', 92);
}
