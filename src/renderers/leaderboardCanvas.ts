import { createCanvas } from '@napi-rs/canvas';
import type { CareerStatsRow, LeaderboardMetric } from '../storage/types.js';
import { drawRoundedRectPath, resolveSafeDisplayName, truncateCanvasText } from './avatarCache.js';
import { drawCleanBackdrop, FONT_SANS, UI_THEME } from './broadcastTheme.js';

export interface LeaderboardRenderRow {
  stats: CareerStatsRow;
  valueText: string;
  unitLabel: string;
  subText: string;
  avatarUrl?: string | null;
}

export async function renderLeaderboardCard(params: {
  title: string;
  subtitle: string;
  guildName: string;
  metric: LeaderboardMetric;
  rows: readonly LeaderboardRenderRow[];
}): Promise<Buffer> {
  const rowsCount = params.rows.length;
  const isChamp = params.metric.startsWith('tournament_');

  if (rowsCount === 0) {
    const W = 920;
    const H = 340;
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext('2d');
    drawCleanBackdrop(ctx, W, H, UI_THEME.brandBlue, isChamp ? UI_THEME.cardAmber : UI_THEME.pitchGreen);

    ctx.fillStyle = UI_THEME.textPrimary;
    ctx.font = `bold 30px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateCanvasText(ctx, params.title, 700), 28, 46);

    ctx.textAlign = 'center';
    ctx.fillStyle = UI_THEME.textSecondary;
    ctx.font = `bold 24px ${FONT_SANS}`;
    ctx.fillText('No stats recorded yet', W / 2, 180);
    ctx.fillStyle = UI_THEME.textMuted;
    ctx.font = `bold 16px ${FONT_SANS}`;
    ctx.fillText('Complete a match with /create to claim #1!', W / 2, 224);
    return canvas.toBuffer('image/webp', 92);
  }

  const W = 1040;
  const H = 496;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  drawCleanBackdrop(ctx, W, H, UI_THEME.brandBlue, isChamp ? UI_THEME.cardAmber : UI_THEME.pitchGreen);

  ctx.fillStyle = UI_THEME.textPrimary;
  ctx.font = `bold 30px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(truncateCanvasText(ctx, params.title, 680), 26, 40);

  const unitLabel = params.rows[0]?.unitLabel ?? 'PTS';
  ctx.fillStyle = UI_THEME.textSecondary;
  ctx.font = `bold 15px ${FONT_SANS}`;
  ctx.textAlign = 'right';
  ctx.fillText(truncateCanvasText(ctx, `${params.subtitle}  •  TOP ${rowsCount}`, 360), W - 26, 40);

  const shown = params.rows.slice(0, 10);
  const colGap = 20;
  const colW = (W - 52 - colGap) / 2;
  const startY = 98;
  const rowStep = 76;
  const rowH = 66;
  const rankColors = ['#FACC15', '#E2E8F0', '#F59E0B'];
  const valRightOff = colW - 16;

  ctx.font = `bold 20px ${FONT_SANS}`;
  const maxValW = Math.ceil(Math.max(88, ...shown.map((r) => ctx.measureText(`${r.valueText} ${r.unitLabel}`).width)));
  const recRightOff = valRightOff - maxValW - 20;

  ctx.font = `bold 14.5px ${FONT_SANS}`;
  const maxRecW = Math.ceil(Math.max(68, ...shown.map((r) => ctx.measureText(`${r.stats.wins}W-${r.stats.draws}D-${r.stats.losses}L`).width)));
  const nameMaxW = Math.max(110, recRightOff - maxRecW - 16 - 54);

  for (let col = 0; col < 2; col++) {
    const cx = 26 + col * (colW + colGap);
    if (col === 1 && rowsCount <= 5) break;
    ctx.fillStyle = UI_THEME.textMuted;
    ctx.font = `bold 13px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText('#', cx + 16, 78);
    ctx.fillText('PLAYER', cx + 54, 78);
    ctx.textAlign = 'right';
    ctx.fillText('RECORD', cx + recRightOff, 78);
    ctx.fillText(unitLabel.toUpperCase(), cx + valRightOff, 78);
  }

  shown.forEach((r, idx) => {
    const col = idx < 5 ? 0 : 1;
    const rowIdx = idx % 5;
    const cx = 26 + col * (colW + colGap);
    const y = startY + rowIdx * rowStep;

    ctx.fillStyle = idx % 2 === 0 ? UI_THEME.bgElevated : UI_THEME.bgRowAlt;
    drawRoundedRectPath(ctx, cx, y, colW, rowH, 11);
    ctx.fill();
    ctx.strokeStyle = idx === 0 ? 'rgba(250,204,21,0.45)' : UI_THEME.borderSubtle;
    ctx.lineWidth = idx === 0 ? 1.5 : 1;
    ctx.stroke();

    const midY = y + rowH / 2;
    ctx.fillStyle = rankColors[idx] ?? UI_THEME.textMuted;
    ctx.font = `bold 20px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.fillText(`${idx + 1}`, cx + 26, midY);

    const safeName = resolveSafeDisplayName(r.stats.username, r.stats.username);
    ctx.fillStyle = UI_THEME.textPrimary;
    ctx.font = `bold 20px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText(truncateCanvasText(ctx, safeName, nameMaxW), cx + 54, midY);

    ctx.fillStyle = UI_THEME.textSecondary;
    ctx.font = `bold 14.5px ${FONT_SANS}`;
    ctx.textAlign = 'right';
    ctx.fillText(`${r.stats.wins}W-${r.stats.draws}D-${r.stats.losses}L`, cx + recRightOff, midY);

    ctx.fillStyle = idx === 0 ? '#6EE7B7' : UI_THEME.textPrimary;
    ctx.font = `bold 20px ${FONT_SANS}`;
    ctx.fillText(`${r.valueText} ${r.unitLabel}`, cx + valRightOff, midY);
  });

  return canvas.toBuffer('image/webp', 92);
}
