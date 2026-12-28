import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, loadImage, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import type { DesignTheme, PlayerSlot } from '../types/match.js';
import {
  drawCircularAvatar,
  drawCoverImage,
  drawRoundedRectPath,
  loadCachedImage,
  resolveSafeDisplayName,
  truncateCanvasText,
} from './avatarCache.js';

const DEFAULT_VS_PATH = path.resolve(process.cwd(), 'assets', 'match', 'vs_match.png');
let cachedVsBase: Image | null = null;

async function getDefaultVsCover(): Promise<Image | null> {
  if (cachedVsBase) return cachedVsBase;
  try {
    cachedVsBase = await loadImage(fs.readFileSync(DEFAULT_VS_PATH));
    return cachedVsBase;
  } catch {
    return null;
  }
}

function drawLightningBolts(ctx: SKRSContext2D, W: number, H: number): void {
  const drawBolt = (pts: Array<[number, number]>, color: string, width: number, blur: number) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.shadowColor = color;
    ctx.shadowBlur = blur;
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.stroke();
    ctx.restore();
  };

  drawBolt([[W / 2 + 12, 0], [W / 2 - 14, 110], [W / 2 + 16, 220], [W / 2 - 18, 330], [W / 2 + 8, H]], '#0f172a', 14, 0);
  drawBolt([[W / 2 + 12, 0], [W / 2 - 14, 110], [W / 2 + 16, 220], [W / 2 - 18, 330], [W / 2 + 8, H]], '#38bdf8', 2.5, 14);
}

function drawNamePlate(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  bg: string,
  border: string,
  role: string,
  name: string,
): void {
  ctx.save();
  ctx.fillStyle = bg;
  drawRoundedRectPath(ctx, x, y, w, h, 9);
  ctx.fill();
  ctx.strokeStyle = border;
  ctx.lineWidth = 2.2;
  ctx.stroke();

  ctx.fillStyle = border;
  ctx.font = '900 15px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(role.replace(/[^\x20-\x7E]/g, '').trim(), x + 14, y + h / 2);

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 24px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(truncateCanvasText(ctx, name, w - 102), x + w / 2 + 22, y + h / 2);
  ctx.restore();
}

export async function renderDuelVsCard(params: {
  posSlot: PlayerSlot;
  facSlot: PlayerSlot;
  zone: string;
  minute: number;
  minuteLabel?: string;
  scoreText?: string;
  design: DesignTheme;
  vsCoverUrl?: string | null;
}): Promise<Buffer> {
  const posName = resolveSafeDisplayName(params.posSlot.displayName, params.posSlot.username);
  const facName = resolveSafeDisplayName(params.facSlot.displayName, params.facSlot.username);
  const [posImg, facImg, customCover] = await Promise.all([
    loadCachedImage(params.posSlot.avatarUrl),
    loadCachedImage(params.facSlot.avatarUrl),
    params.vsCoverUrl ? loadCachedImage(params.vsCoverUrl) : Promise.resolve(null),
  ]);
  const builtinCover = customCover ? null : await getDefaultVsCover();

  if (builtinCover) {
    const W = 760;
    const H = 506;
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(builtinCover, 0, 0, W, H);

    // Minute + Zone pill cleanly in upper center below BLITZ FOOTBALL
    const clockTag = `${params.minuteLabel ?? `${params.minute}'`} • ${params.zone} ZONE`;
    ctx.save();
    ctx.font = '800 14px sans-serif';
    const pillW = Math.min(256, Math.max(185, ctx.measureText(clockTag).width + 32));
    ctx.fillStyle = 'rgba(5, 11, 24, 0.88)';
    drawRoundedRectPath(ctx, W / 2 - pillW / 2, 102, pillW, 28, 14);
    ctx.fill();
    ctx.strokeStyle = params.design === 'legacy' ? 'rgba(250, 204, 21, 0.78)' : 'rgba(56, 189, 248, 0.78)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(clockTag, W / 2, 116);

    if (params.scoreText) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
      ctx.shadowBlur = 12;
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 42px sans-serif';
      ctx.fillText(params.scoreText, W / 2, 166);
    }
    ctx.restore();

    // Left slanted blue bar (Ball) & right slanted red bar (Mark) centered inside frames (y: 422..472)
    const cy = 447;
    drawCircularAvatar(ctx, 58, cy, 20, posImg, posName, '#38bdf8');
    drawCircularAvatar(ctx, W - 58, cy, 20, facImg, facName, '#fb7185');

    const posRole = (params.posSlot.role5v5 ?? params.posSlot.position).replace(/[^\x20-\x7E]/g, '').trim();
    const facRole = (params.facSlot.role5v5 ?? params.facSlot.position).replace(/[^\x20-\x7E]/g, '').trim();

    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
    ctx.shadowBlur = 6;

    ctx.textAlign = 'left';
    ctx.fillStyle = '#38bdf8';
    ctx.font = '900 14px sans-serif';
    ctx.fillText(posRole, 90, cy + 1);
    const prW = ctx.measureText(posRole).width;
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 20px sans-serif';
    ctx.fillText(truncateCanvasText(ctx, posName, 220 - prW), 100 + prW, cy);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#fb7185';
    ctx.font = '900 14px sans-serif';
    ctx.fillText(facRole, W - 90, cy + 1);
    const frW = ctx.measureText(facRole).width;
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 20px sans-serif';
    ctx.fillText(truncateCanvasText(ctx, facName, 220 - frW), W - 100 - frW, cy);
    ctx.restore();

    return canvas.toBuffer('image/webp', 85);
  }

  const W = 760;
  const H = 400;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  if (customCover) {
    drawCoverImage(ctx, customCover, 0, 0, W, H, 0.45);
    ctx.fillStyle = 'rgba(5, 11, 22, 0.54)';
    ctx.fillRect(0, 0, W, H);
  } else {
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#050b16');
    bg.addColorStop(0.5, '#0b162c');
    bg.addColorStop(1, '#110a1a');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
  }
  drawLightningBolts(ctx, W, H);

  ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
  drawRoundedRectPath(ctx, W / 2 - 154, 16, 308, 38, 19);
  ctx.fill();
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.72)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.fillStyle = '#e0f2fe';
  ctx.font = '800 16px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${params.minuteLabel ?? `${params.minute}'`}  •  ${params.zone} ZONE`, W / 2, 35);

  drawCircularAvatar(ctx, 185, 186, 86, posImg, posName, '#22d3ee');
  drawCircularAvatar(ctx, W - 185, 186, 86, facImg, facName, '#fb7185');

  ctx.fillStyle = '#0f172a';
  drawRoundedRectPath(ctx, W / 2 - 36, 158, 72, 52, 14);
  ctx.fill();
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = '#fef08a';
  ctx.font = '900 30px sans-serif';
  ctx.fillText('VS', W / 2, 185);

  drawNamePlate(ctx, 22, H - 76, 326, 54, 'rgba(8, 47, 73, 0.88)', '#22d3ee', `⚡ ${params.posSlot.role5v5 ?? params.posSlot.position}`, posName);
  drawNamePlate(ctx, W - 348, H - 76, 326, 54, 'rgba(76, 5, 25, 0.88)', '#fb7185', `🛡 ${params.facSlot.role5v5 ?? params.facSlot.position}`, facName);
  return canvas.toBuffer('image/webp', 85);
}
