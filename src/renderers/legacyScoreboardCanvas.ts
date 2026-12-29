import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, Image, type SKRSContext2D } from '@napi-rs/canvas';
import { formatMatchClock } from '../engine/clock.js';
import type { MatchState } from '../types/match.js';
import { drawCoverImage, loadCachedImage, truncateCanvasText } from './avatarCache.js';

export type LegacyBannerPhase = 'PREMATCH' | 'LIVE' | 'HALFTIME' | 'FULLTIME';

const DEFAULT_LEGACY_PATH = path.resolve(process.cwd(), 'assets', 'match', 'legacy_scoreboard_default.png');
let cachedLegacyBase: Image | null = null;

function getDefaultLegacyCover(): Image | null {
  if (cachedLegacyBase) return cachedLegacyBase;
  try {
    const img = new Image();
    img.src = fs.readFileSync(DEFAULT_LEGACY_PATH);
    cachedLegacyBase = img;
    return cachedLegacyBase;
  } catch {
    return null;
  }
}

function resolvePhaseBanner(match: MatchState, explicit?: LegacyBannerPhase): string {
  if (explicit === 'FULLTIME' || match.status === 'FINISHED') return 'FULL TIME';
  if (explicit === 'HALFTIME' || match.status === 'HALFTIME') {
    if (match.halfTimeKind === 'ET_BREAK') return 'EXTRA TIME';
    if (match.halfTimeKind === 'ET_HALFTIME') return 'ET HALF TIME';
    return 'HALF TIME';
  }
  if (match.status === 'PENALTY_SHOOTOUT') return 'PENALTIES';
  if (explicit === 'PREMATCH' || match.status === 'LOBBY' || match.status === 'READY') return 'KICKOFF';
  return 'LIVE SCORE';
}

function drawSilverFadeLine(
  ctx: SKRSContext2D,
  x1: number,
  x2: number,
  y: number,
  fadeDir: 'left' | 'right' | 'center',
): void {
  if (x2 <= x1 + 8) return;
  const g = ctx.createLinearGradient(x1, y, x2, y);
  if (fadeDir === 'left') {
    g.addColorStop(0, 'rgba(226, 232, 240, 0)');
    g.addColorStop(0.55, 'rgba(226, 232, 240, 0.55)');
    g.addColorStop(1, 'rgba(255, 255, 255, 0.92)');
  } else if (fadeDir === 'right') {
    g.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
    g.addColorStop(0.45, 'rgba(226, 232, 240, 0.55)');
    g.addColorStop(1, 'rgba(226, 232, 240, 0)');
  } else {
    g.addColorStop(0, 'rgba(226, 232, 240, 0)');
    g.addColorStop(0.5, 'rgba(255, 255, 255, 0.85)');
    g.addColorStop(1, 'rgba(226, 232, 240, 0)');
  }
  ctx.save();
  ctx.fillStyle = g;
  ctx.fillRect(x1, y - 1, x2 - x1, 2);
  ctx.restore();
}

function buildLegacyScoreboardCanvas(
  match: MatchState,
  phase?: LegacyBannerPhase,
  coverImg?: Image | null,
  usingBuiltin = false,
) {
  const W = 760;
  const H = 480;
  const sidebarW = 92;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  if (coverImg && usingBuiltin) {
    ctx.drawImage(coverImg, 0, 0, W, H);
  } else if (coverImg) {
    drawCoverImage(ctx, coverImg, sidebarW, 0, W - sidebarW, H, 0.5);
    ctx.fillStyle = 'rgba(9, 9, 11, 0.45)';
    ctx.fillRect(sidebarW, 0, W - sidebarW, H);
    ctx.fillStyle = '#050507';
    ctx.fillRect(0, 0, sidebarW, H);
  } else {
    ctx.fillStyle = '#050507';
    ctx.fillRect(0, 0, W, H);
  }

  ctx.save();
  ctx.translate(sidebarW / 2 + 2, H / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = '#f8fafc';
  ctx.shadowColor = 'rgba(0,0,0,0.85)';
  ctx.shadowBlur = 10;
  ctx.font = '900 80px "Impact", "Arial Black", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('MATCH', 0, 0);
  ctx.restore();

  const clockText = (formatMatchClock(match).replace(/[^\x20-\x7E']/g, '').trim() || 'PRE MATCH').toUpperCase();
  ctx.save();
  ctx.fillStyle = '#f1f5f9';
  ctx.font = 'bold 16px sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  const clockW = ctx.measureText(clockText).width;
  ctx.fillText(clockText, W - 26, 30);
  drawSilverFadeLine(ctx, W - 26 - clockW - 118, W - 26 - clockW - 14, 30, 'left');
  ctx.restore();

  const centerX = sidebarW + (W - sidebarW) / 2;
  const scoreY = H - 142;

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.9)';
  ctx.shadowBlur = 10;

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 74px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`${match.teams[1].score} : ${match.teams[2].score}`, centerX, scoreY);

  ctx.font = '800 22px sans-serif';
  const t1Name = truncateCanvasText(ctx, match.teams[1].name, 172);
  ctx.textAlign = 'right';
  const t1W = ctx.measureText(t1Name).width;
  ctx.fillText(t1Name, centerX - 88, scoreY - 10);
  ctx.font = '600 15px sans-serif';
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText('Home', centerX - 88, scoreY + 18);
  drawSilverFadeLine(ctx, sidebarW + 18, Math.max(sidebarW + 26, centerX - 88 - t1W - 14), scoreY - 6, 'left');

  ctx.font = '800 22px sans-serif';
  const t2Name = truncateCanvasText(ctx, match.teams[2].name, 172);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  const t2W = ctx.measureText(t2Name).width;
  ctx.fillText(t2Name, centerX + 88, scoreY - 10);
  ctx.font = '600 15px sans-serif';
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText('Away', centerX + 88, scoreY + 18);
  drawSilverFadeLine(ctx, Math.min(W - 26, centerX + 88 + t2W + 14), W - 18, scoreY - 6, 'right');
  ctx.restore();

  const bannerTitle = resolvePhaseBanner(match, phase);
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 50px "Impact", "Arial Black", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const bannerW = ctx.measureText(bannerTitle).width;
  const bottomY = H - 52;
  ctx.fillText(bannerTitle, centerX, bottomY);
  drawSilverFadeLine(ctx, sidebarW + 24, centerX - bannerW / 2 - 18, bottomY, 'left');
  drawSilverFadeLine(ctx, centerX + bannerW / 2 + 18, W - 24, bottomY, 'right');
  ctx.restore();

  return canvas;
}

export function renderLegacyScoreboardWebp(match: MatchState, phase?: LegacyBannerPhase): Buffer {
  const builtinImg = getDefaultLegacyCover();
  return buildLegacyScoreboardCanvas(match, phase, builtinImg, Boolean(builtinImg)).toBuffer('image/webp', 85);
}

export async function renderLegacyScoreboardWebpAsync(
  match: MatchState,
  phase?: LegacyBannerPhase,
  coverUrl?: string | null,
): Promise<Buffer> {
  const customImg = coverUrl ? await loadCachedImage(coverUrl) : null;
  if (customImg) return buildLegacyScoreboardCanvas(match, phase, customImg, false).toBuffer('image/webp', 85);
  const builtinImg = getDefaultLegacyCover();
  return buildLegacyScoreboardCanvas(match, phase, builtinImg, Boolean(builtinImg)).toBuffer('image/webp', 85);
}
