import { createCanvas } from '@napi-rs/canvas';
import type { PlayerMatchReportEntry } from '../engine/matchStats.js';
import type { MatchState } from '../types/match.js';
import {
  drawCircularAvatar,
  drawCoverImage,
  drawRoundedRectPath,
  loadCachedImage,
  resolveSafeDisplayName,
  truncateCanvasText,
} from './avatarCache.js';

export async function renderModernMatchReportCard(
  match: MatchState,
  entries: PlayerMatchReportEntry[],
  coverUrl?: string | null,
): Promise<Buffer> {
  const W = 900;
  const H = 480;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const coverImg = coverUrl ? await loadCachedImage(coverUrl) : null;

  if (coverImg) {
    drawCoverImage(ctx, coverImg, 0, 0, W, H, 0.5);
    ctx.fillStyle = 'rgba(4, 9, 20, 0.65)';
    ctx.fillRect(0, 0, W, H);
  } else {
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#040914');
    bg.addColorStop(0.5, '#0b1930');
    bg.addColorStop(1, '#040914');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
  }

  ctx.strokeStyle = 'rgba(250, 204, 21, 0.6)';
  ctx.lineWidth = 2;
  drawRoundedRectPath(ctx, 14, 14, W - 28, H - 28, 16);
  ctx.stroke();

  const s1 = match.teams[1].score;
  const s2 = match.teams[2].score;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
  drawRoundedRectPath(ctx, 30, 28, W - 60, 108, 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#38bdf8';
  ctx.font = '800 14.5px sans-serif';
  ctx.fillText(`FULL TIME REPORT  •  ${match.mode.toUpperCase()} ${match.teamSize === '5v5' ? '5V5' : '3V3'}`, W / 2, 48);

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 56px sans-serif';
  ctx.fillText(`${s1} : ${s2}`, W / 2, 92);

  ctx.textAlign = 'right';
  ctx.font = '900 24px sans-serif';
  ctx.fillStyle = s1 >= s2 ? '#fef08a' : '#e2e8f0';
  ctx.fillText(truncateCanvasText(ctx, match.teams[1].name.toUpperCase(), 260), W / 2 - 90, 92);

  ctx.textAlign = 'left';
  ctx.fillStyle = s2 >= s1 ? '#fef08a' : '#e2e8f0';
  ctx.fillText(truncateCanvasText(ctx, match.teams[2].name.toUpperCase(), 260), W / 2 + 90, 92);

  const mvp = entries[0];
  ctx.fillStyle = 'rgba(9, 14, 28, 0.82)';
  drawRoundedRectPath(ctx, 30, 152, 310, 298, 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  if (mvp) {
    const slotMatch = Object.values(match.slots).find((sl) => sl?.userId === mvp.stats.userId);
    const mvpAvatar = await loadCachedImage(slotMatch?.avatarUrl);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#facc15';
    ctx.font = '900 16px sans-serif';
    ctx.fillText('★ MAN OF THE MATCH ★', 185, 178);

    const mvpDisplayName = resolveSafeDisplayName(slotMatch?.displayName, mvp.stats.username);
    drawCircularAvatar(ctx, 185, 256, 58, mvpAvatar, mvpDisplayName, '#facc15');
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 23px sans-serif';
    ctx.fillText(truncateCanvasText(ctx, mvpDisplayName, 274), 185, 340);

    ctx.fillStyle = 'rgba(234, 179, 8, 0.22)';
    drawRoundedRectPath(ctx, 50, 366, 270, 58, 10);
    ctx.fill();
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = '#fef08a';
    ctx.font = '900 18.5px sans-serif';
    ctx.fillText(truncateCanvasText(ctx, `RATING ${mvp.rating.toFixed(1)}  •  ${mvp.impactPoints.toFixed(1)} FP`, 248), 185, 396);
  }

  ctx.fillStyle = 'rgba(9, 14, 28, 0.82)';
  drawRoundedRectPath(ctx, 358, 152, 512, 298, 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '800 14px sans-serif';
  ctx.fillText('PLAYER RATINGS & IMPACT', 376, 176);
  ctx.textAlign = 'right';
  ctx.fillText('RTG   |   FP', 842, 176);

  const visible = entries.slice(0, match.teamSize === '5v5' ? 10 : 6);
  const rowStep = visible.length > 6 ? 25 : 40;
  const startY = visible.length > 6 ? 204 : 216;
  visible.forEach((e, idx) => {
    const y = startY + idx * rowStep;
    const isTop = idx === 0;
    const slotMatch = Object.values(match.slots).find((sl) => sl?.userId === e.stats.userId);
    const name = resolveSafeDisplayName(slotMatch?.displayName, e.stats.username);

    ctx.fillStyle = isTop ? 'rgba(250, 204, 21, 0.14)' : 'rgba(255, 255, 255, 0.04)';
    drawRoundedRectPath(ctx, 372, y - (visible.length > 6 ? 11 : 16), 484, visible.length > 6 ? 22 : 32, 6);
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.fillStyle = e.stats.team === 1 ? '#38bdf8' : '#fb7185';
    ctx.font = visible.length > 6 ? '900 12px sans-serif' : '900 13.5px sans-serif';
    ctx.fillText(`T${e.stats.team}`, 384, y);

    ctx.textAlign = 'right';
    ctx.fillStyle = isTop ? '#fef08a' : '#e2e8f0';
    ctx.font = visible.length > 6 ? '900 13.5px sans-serif' : '900 16px sans-serif';
    const scoreStr = `${e.rating.toFixed(1)}  |  ${e.impactPoints.toFixed(1)}`;
    const rightWidth = ctx.measureText(scoreStr).width;
    ctx.fillText(scoreStr, 842, y);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#f8fafc';
    ctx.font = visible.length > 6 ? '700 13.5px sans-serif' : '700 16px sans-serif';
    const maxNameW = Math.max(110, 842 - rightWidth - 18 - 418);
    ctx.fillText(truncateCanvasText(ctx, `${isTop ? '★ ' : ''}${name} (${e.stats.goals}G ${e.stats.assists}A ${e.stats.saves}S)`, maxNameW), 418, y);
  });

  return canvas.toBuffer('image/webp', 85);
}
