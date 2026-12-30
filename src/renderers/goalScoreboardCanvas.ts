import { createCanvas } from '@napi-rs/canvas';
import { formatMatchMinuteHeadline } from '../engine/clock.js';
import type { EngineResult, MatchState } from '../types/match.js';
import { drawCoverImage, drawRoundedRectPath, loadCachedImage, resolveSafeDisplayName, truncateCanvasText } from './avatarCache.js';
import {
  drawAvatarOrMonogram,
  drawBadgePill,
  drawCleanBackdrop,
  FONT_SANS,
  UI_THEME,
} from './broadcastTheme.js';
import { drawClubCrestSync, getCrestSource } from './crestLoader.js';

export async function renderGoalLivescoreWebp(
  match: MatchState,
  goal: NonNullable<EngineResult['triggeredGoal']>,
  coverUrl?: string | null,
  crestUrls?: { t1?: string | null; t2?: string | null },
): Promise<Buffer> {
  const W = 600;
  const H = 315;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const accent = goal.scoringTeam === 1 ? UI_THEME.home : UI_THEME.away;

  const [coverImg, t1Crest, t2Crest] = await Promise.all([
    coverUrl ? loadCachedImage(coverUrl) : Promise.resolve(null),
    crestUrls?.t1 ? getCrestSource(1, crestUrls.t1) : Promise.resolve(null),
    crestUrls?.t2 ? getCrestSource(2, crestUrls.t2) : Promise.resolve(null),
  ]);

  if (coverImg) {
    drawCoverImage(ctx, coverImg, 0, 0, W, H, 0.5);
    ctx.fillStyle = 'rgba(11, 15, 23, 0.78)';
    ctx.fillRect(0, 0, W, H);
  } else {
    drawCleanBackdrop(ctx, W, H, UI_THEME.pitchGreen, accent);
  }

  const minuteLabel = formatMatchMinuteHeadline(match);
  drawBadgePill(ctx, 22, 20, `GOAL  •  ${minuteLabel.toUpperCase()}`, UI_THEME.pitchGreenSoft, '#6EE7B7', 14, 34, 15);
  const sizeStr = (match.teamSize ?? '3v3').toUpperCase();
  const compPill = match.tournamentName
    ? `${match.tournamentName.toUpperCase()} • ${sizeStr}`
    : `${match.mode.toUpperCase()} • ${sizeStr}`;
  drawBadgePill(ctx, W - 22, 20, truncateCanvasText(ctx, compPill, 260), UI_THEME.bgElevated, UI_THEME.textSecondary, 14, 34, 13, 'right');

  drawClubCrestSync(ctx, 118, 122, 34, 1, match.teams[1].name, UI_THEME.home, t1Crest);
  drawClubCrestSync(ctx, W - 118, 122, 34, 2, match.teams[2].name, UI_THEME.away, t2Crest);

  ctx.fillStyle = UI_THEME.textPrimary;
  ctx.font = `bold 52px ${FONT_SANS}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${match.teams[1].score}  :  ${match.teams[2].score}`, W / 2, 118);

  ctx.fillStyle = UI_THEME.textSecondary;
  ctx.font = `bold 16px ${FONT_SANS}`;
  ctx.fillText(truncateCanvasText(ctx, match.teams[1].name, 175), 118, 168);
  ctx.fillText(truncateCanvasText(ctx, match.teams[2].name, 175), W - 118, 168);

  const scorerSlot = Object.values(match.slots).find((sl) => sl?.userId === goal.scorerId);
  const assistSlot = goal.assistId ? Object.values(match.slots).find((sl) => sl?.userId === goal.assistId) : undefined;
  const scorerName = scorerSlot
    ? resolveSafeDisplayName(scorerSlot.displayName, scorerSlot.username)
    : resolveSafeDisplayName(match.stats[goal.scorerId]?.username, 'Scorer');
  const assistName = assistSlot
    ? resolveSafeDisplayName(assistSlot.displayName, assistSlot.username)
    : goal.assistId
      ? resolveSafeDisplayName(match.stats[goal.assistId]?.username, null)
      : null;

  const boxY = 198;
  ctx.fillStyle = UI_THEME.bgElevated;
  drawRoundedRectPath(ctx, 22, boxY, W - 44, 92, 12);
  ctx.fill();
  ctx.strokeStyle = UI_THEME.borderStrong;
  ctx.lineWidth = 1;
  ctx.stroke();

  await drawAvatarOrMonogram(ctx, 72, boxY + 46, 32, scorerName, accent, scorerSlot?.avatarUrl);
  ctx.fillStyle = UI_THEME.textPrimary;
  ctx.font = `bold 26px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText(truncateCanvasText(ctx, scorerName, 440), 120, boxY + 34);

  const subLine = assistName
    ? `${match.teams[goal.scoringTeam].name}  •  Assist: ${assistName}`
    : `${match.teams[goal.scoringTeam].name}  •  Unassisted`;
  ctx.fillStyle = UI_THEME.textSecondary;
  ctx.font = `bold 16px ${FONT_SANS}`;
  ctx.fillText(truncateCanvasText(ctx, subLine, 440), 120, boxY + 66);

  ctx.fillStyle = accent;
  ctx.fillRect(0, H - 6, W, 6);
  return canvas.toBuffer('image/webp', 90);
}
