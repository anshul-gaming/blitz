import { createCanvas } from '@napi-rs/canvas';
import { formatMatchClock } from '../engine/clock.js';
import { getSlotNumber } from '../engine/constants.js';
import { is5v5Match } from '../engine/fiveVfiveEngine.js';
import { getPrimaryCaptainSlotNumber } from '../engine/matchUtils.js';
import type { MatchState, Position, SlotNumber } from '../types/match.js';
import { drawRoundedRectPath, resolveSafeDisplayName, truncateCanvasText } from './avatarCache.js';
import { drawBadgePill, drawCleanBackdrop, FONT_SANS, UI_THEME } from './broadcastTheme.js';
import { drawClubCrestSync, getCrestSource, type CrestImages } from './crestLoader.js';

const POSITIONS: readonly Position[] = ['ATK', 'MID', 'DEF'];

export interface MatchdayCardOptions {
  phase?: 'LOBBY' | 'KICKOFF';
  t1CrestUrl?: string | null;
  t2CrestUrl?: string | null;
  crests?: CrestImages;
}

export function renderMatchdayCardSync(match: MatchState, opts?: MatchdayCardOptions): Buffer {
  const is5v5 = is5v5Match(match);
  const rowCount = is5v5 ? 5 : 3;
  const W = 960;
  const panelY = 178;
  const rowStep = is5v5 ? 52 : 76;
  const panelH = is5v5 ? 280 : 254;
  const H = panelY + panelH + 22;

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  drawCleanBackdrop(ctx, W, H);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
  ctx.fillRect(0, 0, W, 52);
  ctx.strokeStyle = UI_THEME.borderSubtle;
  ctx.beginPath();
  ctx.moveTo(0, 52);
  ctx.lineTo(W, 52);
  ctx.stroke();

  const sizeLabel = (match.teamSize ?? '3v3').toUpperCase();
  const compLabel = match.tournamentName
    ? `${match.tournamentName.toUpperCase()} • ${sizeLabel}`
    : `${match.mode.toUpperCase()} • ${sizeLabel}`;
  drawBadgePill(ctx, 24, 11, truncateCanvasText(ctx, compLabel, 420), UI_THEME.homeSoft, '#93C5FD', 14, 30, 14);

  const venue = match.matchVenue;
  const venueShort = venue ? `${venue.stadium.split(',')[0]} · ${venue.weather} ${venue.tempC}°C` : 'BLITZ FOOTBALL';
  ctx.fillStyle = UI_THEME.textSecondary;
  ctx.font = `bold 15px ${FONT_SANS}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(truncateCanvasText(ctx, venueShort, 440), W - 24, 26);

  const heroY = 104;
  drawClubCrestSync(ctx, 180, heroY, 34, 1, match.teams[1].name, UI_THEME.home, opts?.crests?.t1);
  drawClubCrestSync(ctx, W - 180, heroY, 34, 2, match.teams[2].name, UI_THEME.away, opts?.crests?.t2);

  ctx.fillStyle = UI_THEME.textPrimary;
  ctx.font = `bold 24px ${FONT_SANS}`;
  ctx.textAlign = 'center';
  ctx.fillText(truncateCanvasText(ctx, match.teams[1].name, 260), 180, heroY + 48);
  ctx.fillText(truncateCanvasText(ctx, match.teams[2].name, 260), W - 180, heroY + 48);

  const isKickoff = opts?.phase === 'KICKOFF';
  const hasScore = isKickoff || (match.status !== 'LOBBY' && match.status !== 'READY');
  const centerText = hasScore ? `${match.teams[1].score} : ${match.teams[2].score}` : 'VS';
  ctx.fillStyle = hasScore ? UI_THEME.textPrimary : UI_THEME.textSecondary;
  ctx.font = hasScore ? `bold 44px ${FONT_SANS}` : `bold 32px ${FONT_SANS}`;
  ctx.fillText(centerText, W / 2, heroY - 4);

  const pillText = isKickoff
    ? 'KICK-OFF'
    : match.status === 'LOBBY' || match.status === 'READY'
      ? 'Pre Match'
      : formatMatchClock(match).replace(/[^\x20-\x7E']/g, '').trim() || 'Pre Match';
  drawBadgePill(
    ctx,
    W / 2,
    heroY + 34,
    pillText,
    UI_THEME.bgElevated,
    isKickoff ? '#93C5FD' : UI_THEME.pitchGreen,
    16,
    28,
    13.5,
    'center',
  );

  const panelGap = 20;
  const panelW = (W - 48 - panelGap) / 2;
  for (const teamId of [1, 2] as const) {
    const px = teamId === 1 ? 24 : 24 + panelW + panelGap;
    const accent = teamId === 1 ? UI_THEME.home : UI_THEME.away;
    const pillBg = accent === UI_THEME.home ? UI_THEME.homeSoft : UI_THEME.awaySoft;
    ctx.fillStyle = UI_THEME.bgElevated;
    drawRoundedRectPath(ctx, px, panelY, panelW, panelH, 13);
    ctx.fill();
    ctx.strokeStyle = UI_THEME.borderSubtle;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = accent;
    drawRoundedRectPath(ctx, px, panelY, 5, panelH, 3);
    ctx.fill();

    const capPos = match.teams[teamId].captainPosition;
    const capSlotNum = getPrimaryCaptainSlotNumber(match, teamId);
    const startOffset = is5v5 ? 36 : 46;

    for (let idx = 0; idx < rowCount; idx++) {
      const pos = POSITIONS[idx % 3]!;
      const sn = is5v5 ? ((teamId === 1 ? 1 : 6) + idx) as SlotNumber : getSlotNumber(teamId, pos);
      const sl = match.slots[sn];
      const ry = panelY + startOffset + idx * rowStep;
      if (idx > 0) {
        ctx.strokeStyle = UI_THEME.borderSubtle;
        ctx.beginPath();
        ctx.moveTo(px + 18, ry - rowStep / 2);
        ctx.lineTo(px + panelW - 16, ry - rowStep / 2);
        ctx.stroke();
      }
      const roleTag = sl?.role5v5 ?? sl?.position ?? pos;
      drawBadgePill(ctx, px + 18, ry - (is5v5 ? 13 : 16), roleTag, pillBg, '#E2E8F0', 10, is5v5 ? 26 : 32, is5v5 ? 13.5 : 15);

      const isCap = sl ? (is5v5 ? sn === capSlotNum : pos === capPos) : false;
      const safeName = sl ? resolveSafeDisplayName(sl.displayName, sl.username) : null;
      const label = safeName ? `${safeName}${isCap ? ' (C)' : ''}` : 'Open';
      ctx.fillStyle = safeName ? UI_THEME.textPrimary : UI_THEME.textMuted;
      ctx.font = `bold ${is5v5 ? 18 : 21}px ${FONT_SANS}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(truncateCanvasText(ctx, label, panelW - 102), px + 84, ry);
    }
  }

  return canvas.toBuffer('image/png');
}

export async function renderMatchdayCardAsync(match: MatchState, opts?: MatchdayCardOptions): Promise<Buffer> {
  if (!opts?.t1CrestUrl && !opts?.t2CrestUrl) return renderMatchdayCardSync(match, opts);
  const [t1, t2] = await Promise.all([getCrestSource(1, opts.t1CrestUrl), getCrestSource(2, opts.t2CrestUrl)]);
  return renderMatchdayCardSync(match, { ...opts, crests: { t1, t2 } });
}
