import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { GlobalFonts, type SKRSContext2D } from '@napi-rs/canvas';
import { drawCoverImage, drawRoundedRectPath, ensureCanvasFonts, loadCachedImage } from './avatarCache.js';

let blitzFontsRegistered = false;

export function ensureBroadcastFonts(): void {
  ensureCanvasFonts();
  if (blitzFontsRegistered) return;
  blitzFontsRegistered = true;
  try {
    const req = createRequire(import.meta.url);
    const ttfDir = path.join(path.dirname(req.resolve('dejavu-fonts-ttf/package.json')), 'ttf');
    const upright = path.join(ttfDir, 'DejaVuSans.ttf');
    const bold = path.join(ttfDir, 'DejaVuSans-Bold.ttf');
    if (fs.existsSync(upright)) GlobalFonts.registerFromPath(upright, 'BlitzSans');
    if (fs.existsSync(bold)) GlobalFonts.registerFromPath(bold, 'BlitzSans');
  } catch {
    // Non-fatal fallback
  }
}

ensureBroadcastFonts();

export const UI_THEME = {
  bgBase: '#0B0F17',
  bgSurface: '#121826',
  bgElevated: '#192234',
  bgRowAlt: '#151D2B',
  borderSubtle: 'rgba(255, 255, 255, 0.09)',
  borderStrong: 'rgba(255, 255, 255, 0.16)',
  textPrimary: '#F8FAFC',
  textSecondary: '#94A3B8',
  textMuted: '#64748B',
  home: '#3B82F6',
  homeSoft: 'rgba(59, 130, 246, 0.16)',
  away: '#EF4444',
  awaySoft: 'rgba(239, 68, 68, 0.16)',
  pitchGreen: '#10B981',
  pitchGreenSoft: 'rgba(16, 185, 129, 0.16)',
  cardAmber: '#F59E0B',
  cardAmberSoft: 'rgba(245, 158, 11, 0.16)',
  brandBlue: '#2563EB',
  embedNeutral: 0x1e293b,
  embedBrand: 0x2563eb,
  embedLive: 0x10b981,
  embedWarning: 0xf59e0b,
  embedDanger: 0xdc2626,
} as const;

export const FONT_SANS = '"BlitzSans", "DejaVu Sans", Arial, sans-serif';

export function drawCleanBackdrop(
  ctx: SKRSContext2D,
  w: number,
  h: number,
  accentLeft: string = UI_THEME.home,
  accentRight: string = UI_THEME.away,
): void {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, UI_THEME.bgBase);
  g.addColorStop(1, UI_THEME.bgSurface);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(w / 2, h / 2, Math.min(w, h) * 0.22, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  const gL = ctx.createRadialGradient(0, 0, 10, 0, 0, w * 0.55);
  gL.addColorStop(0, accentLeft === UI_THEME.home ? 'rgba(59,130,246,0.14)' : 'rgba(16,185,129,0.13)');
  gL.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gL;
  ctx.fillRect(0, 0, w, h);

  const gR = ctx.createRadialGradient(w, 0, 10, w, 0, w * 0.55);
  gR.addColorStop(0, accentRight === UI_THEME.away ? 'rgba(239,68,68,0.13)' : 'rgba(37,99,235,0.12)');
  gR.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gR;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = UI_THEME.borderSubtle;
  ctx.lineWidth = 1.5;
  drawRoundedRectPath(ctx, 1, 1, w - 2, h - 2, 16);
  ctx.stroke();
}

export function drawBadgePill(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  text: string,
  bg: string,
  fg: string,
  padX = 14,
  h = 32,
  fontSize = 14,
  align: 'left' | 'center' | 'right' = 'left',
): number {
  ctx.save();
  ctx.font = `bold ${fontSize}px ${FONT_SANS}`;
  const tw = ctx.measureText(text).width;
  const w = Math.ceil(tw + padX * 2);
  const drawX = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
  ctx.fillStyle = bg;
  drawRoundedRectPath(ctx, drawX, y, w, h, 8);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, drawX + w / 2, y + h / 2 + 0.5);
  ctx.restore();
  return w;
}

export function drawMonogramCircle(
  ctx: SKRSContext2D,
  cx: number,
  cy: number,
  r: number,
  name: string,
  accent: string,
): void {
  const words = name.replace(/[^a-zA-Z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean);
  const initials = words.length >= 2
    ? `${words[0]![0]}${words[1]![0]}`.toUpperCase()
    : (name.slice(0, 2) || 'BF').toUpperCase();

  ctx.save();
  ctx.fillStyle = UI_THEME.bgElevated;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = accent;
  ctx.stroke();

  ctx.fillStyle = UI_THEME.textPrimary;
  ctx.font = `bold ${Math.round(r * 0.75)}px ${FONT_SANS}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(initials, cx, cy + 1);
  ctx.restore();
}

export async function drawAvatarOrMonogram(
  ctx: SKRSContext2D,
  cx: number,
  cy: number,
  r: number,
  name: string,
  accent: string,
  url?: string | null,
): Promise<void> {
  const img = url ? await loadCachedImage(url) : null;
  if (!img) {
    drawMonogramCircle(ctx, cx, cy, r, name, accent);
    return;
  }
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  drawCoverImage(ctx, img, cx - r, cy - r, r * 2, r * 2, 0.25);
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.lineWidth = 3;
  ctx.strokeStyle = accent;
  ctx.stroke();
  ctx.restore();
}

export interface RatingTierColors {
  accent: string;
  box: string;
  embed: number;
}

/** Maps match/avg rating: <6 red, 6-6.99 amber, 7-7.99 green, 8-8.99 cyan, 9-10 blue. */
export function getRatingTierColors(rating: number): RatingTierColors {
  if (rating >= 9.0) return { accent: '#3b82f6', box: '#2563eb', embed: 0x2563eb };
  if (rating >= 8.0) return { accent: '#06b6d4', box: '#0891b2', embed: 0x06b6d4 };
  if (rating >= 7.0) return { accent: '#16a34a', box: '#15803d', embed: 0x10b981 };
  if (rating >= 6.0) return { accent: '#d97706', box: '#d97706', embed: 0xf59e0b };
  return { accent: '#dc2626', box: '#dc2626', embed: 0xdc2626 };
}

/** Draws centered text, shrinking font size cleanly so wide labels (e.g. 10.0) never clip. */
export function drawFittedCenteredText(
  ctx: SKRSContext2D,
  text: string,
  cx: number,
  cy: number,
  maxWidth: number,
  baseSize: number,
  fontFamily = FONT_SANS,
  weight = 'bold',
  baseline?: 'top' | 'hanging' | 'middle' | 'alphabetic' | 'ideographic' | 'bottom',
): void {
  ctx.save();
  let size = baseSize;
  ctx.font = `${weight} ${size}px ${fontFamily}`;
  while (size > 10 && ctx.measureText(text).width > maxWidth) {
    size -= 1;
    ctx.font = `${weight} ${size}px ${fontFamily}`;
  }
  ctx.textAlign = 'center';
  if (baseline) ctx.textBaseline = baseline;
  ctx.fillText(text, cx, cy);
  ctx.restore();
}
