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
  const W = 600;
  const rowsCount = params.rows.length;
  const rowH = 60;
  const topH = 98;
  const H = rowsCount === 0 ? 220 : topH + rowsCount * rowH + 20;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const isChamp = params.metric.startsWith('tournament_');
  drawCleanBackdrop(ctx, W, H, UI_THEME.brandBlue, isChamp ? UI_THEME.cardAmber : UI_THEME.pitchGreen);

  ctx.fillStyle = UI_THEME.textPrimary;
  ctx.font = `bold 26px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(truncateCanvasText(ctx, params.title, 440), 24, 38);

  if (rowsCount === 0) {
    ctx.textAlign = 'center';
    ctx.fillStyle = UI_THEME.textSecondary;
    ctx.font = `bold 20px ${FONT_SANS}`;
    ctx.fillText('No stats recorded yet', W / 2, 122);
    ctx.fillStyle = UI_THEME.textMuted;
    ctx.font = `bold 14px ${FONT_SANS}`;
    ctx.fillText('Complete a match with /create to claim #1!', W / 2, 156);
    return canvas.toBuffer('image/webp', 92);
  }

  const unitLabel = params.rows[0]?.unitLabel ?? 'PTS';
  ctx.fillStyle = UI_THEME.textMuted;
  ctx.font = `bold 13px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText('#', 30, 76);
  ctx.fillText('PLAYER', 70, 76);
  ctx.textAlign = 'right';
  ctx.fillText('RECORD', W - 150, 76);
  ctx.fillText(unitLabel.toUpperCase(), W - 28, 76);

  const rankColors = ['#FACC15', '#E2E8F0', '#F59E0B'];
  params.rows.forEach((r, idx) => {
    const y = topH + idx * rowH;
    ctx.fillStyle = idx % 2 === 0 ? UI_THEME.bgElevated : UI_THEME.bgRowAlt;
    drawRoundedRectPath(ctx, 18, y, W - 36, rowH - 8, 10);
    ctx.fill();

    ctx.fillStyle = rankColors[idx] ?? UI_THEME.textMuted;
    ctx.font = `bold 18px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText(`${idx + 1}`, 32, y + (rowH - 8) / 2);

    const safeName = resolveSafeDisplayName(r.stats.username, r.stats.username);
    ctx.fillStyle = UI_THEME.textPrimary;
    ctx.font = `bold 19px ${FONT_SANS}`;
    ctx.fillText(truncateCanvasText(ctx, safeName, 210), 70, y + (rowH - 8) / 2);

    ctx.fillStyle = UI_THEME.textSecondary;
    ctx.font = `bold 15px ${FONT_SANS}`;
    ctx.textAlign = 'right';
    ctx.fillText(`${r.stats.wins}W-${r.stats.draws}D-${r.stats.losses}L`, W - 150, y + (rowH - 8) / 2);

    ctx.fillStyle = idx === 0 ? '#6EE7B7' : UI_THEME.textPrimary;
    ctx.font = `bold 19px ${FONT_SANS}`;
    ctx.fillText(`${r.valueText} ${r.unitLabel}`, W - 28, y + (rowH - 8) / 2);
  });

  return canvas.toBuffer('image/webp', 92);
}
