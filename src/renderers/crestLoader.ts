import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, Image, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import type { TeamId } from '../types/match.js';
import { loadCachedImage } from './avatarCache.js';
import { FONT_SANS, UI_THEME } from './broadcastTheme.js';

export interface CrestImages {
  t1?: Canvas | Image | null;
  t2?: Canvas | Image | null;
}

const DEFAULT_CREST_PATHS: Record<TeamId, string> = {
  1: path.resolve(process.cwd(), 'assets', 'match', 'team1_crest.jpg'),
  2: path.resolve(process.cwd(), 'assets', 'match', 'team2_crest.jpg'),
};
const cachedDefaultCrests: Partial<Record<TeamId, Canvas>> = {};

function makeTransparentShieldCanvas(img: Image): Canvas {
  const S = 320;
  const off = createCanvas(S, S);
  const octx = off.getContext('2d');
  const iw = img.width || S;
  const ih = img.height || S;
  octx.drawImage(img, iw * 0.14, ih * 0.10, iw * 0.72, ih * 0.80, 0, 0, S, S);

  const imgData = octx.getImageData(0, 0, S, S);
  const d = imgData.data;
  const visited = new Uint8Array(S * S);
  const isOuterBg = (idx: number): boolean => {
    const p = idx * 4;
    return d[p + 3]! < 32 || (d[p]! < 60 && d[p + 1]! < 65 && d[p + 2]! < 75);
  };

  const queue: number[] = [];
  const enqueue = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= S || y >= S) return;
    const idx = y * S + x;
    if (visited[idx] || !isOuterBg(idx)) return;
    visited[idx] = 1;
    queue.push(idx);
  };

  for (let x = 0; x < S; x++) {
    enqueue(x, 0);
    enqueue(x, S - 1);
  }
  for (let y = 0; y < S; y++) {
    enqueue(0, y);
    enqueue(S - 1, y);
  }

  let head = 0;
  while (head < queue.length) {
    const idx = queue[head++]!;
    d[idx * 4 + 3] = 0;
    const x = idx % S;
    const y = (idx - x) / S;
    enqueue(x - 1, y);
    enqueue(x + 1, y);
    enqueue(x, y - 1);
    enqueue(x, y + 1);
  }

  for (let idx = 0; idx < S * S; idx++) {
    if (visited[idx]) continue;
    const x = idx % S;
    const y = (idx - x) / S;
    const touchesCleared =
      (x > 0 && visited[idx - 1]) ||
      (x < S - 1 && visited[idx + 1]) ||
      (y > 0 && visited[idx - S]) ||
      (y < S - 1 && visited[idx + S]);
    if (touchesCleared) {
      const p = idx * 4;
      const maxC = Math.max(d[p]!, d[p + 1]!, d[p + 2]!);
      if (maxC < 120) {
        d[p + 3] = Math.round(Math.max(0, Math.min(1, (maxC - 45) / 75)) * 255);
      }
    }
  }

  octx.putImageData(imgData, 0, 0);
  return off;
}

export function getDefaultCrestCanvasSync(teamId: TeamId): Canvas | null {
  if (cachedDefaultCrests[teamId]) return cachedDefaultCrests[teamId]!;
  try {
    const p = DEFAULT_CREST_PATHS[teamId];
    if (!fs.existsSync(p)) return null;
    const img = new Image();
    img.src = fs.readFileSync(p);
    const clean = makeTransparentShieldCanvas(img);
    cachedDefaultCrests[teamId] = clean;
    return clean;
  } catch {
    return null;
  }
}

export async function getCrestSource(teamId: TeamId, customUrl?: string | null): Promise<Canvas | Image | null> {
  if (customUrl) {
    const img = await loadCachedImage(customUrl);
    if (img) return img;
  }
  return getDefaultCrestCanvasSync(teamId);
}

export function drawClubCrestSync(
  ctx: SKRSContext2D,
  cx: number,
  cy: number,
  r: number,
  teamId: TeamId,
  teamName: string,
  color: string,
  customImg?: Canvas | Image | null,
): void {
  const src = customImg ?? getDefaultCrestCanvasSync(teamId);
  if (src) {
    const size = r * 2.15;
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    ctx.drawImage(src, cx - size / 2, cy - size / 2, size, size);
    ctx.restore();
    return;
  }

  const clean = teamName.replace(/[^a-zA-Z0-9 ]/g, '').trim();
  const code = /^team\s*1$/i.test(clean) ? 'T1' : /^team\s*2$/i.test(clean) ? 'T2' : clean.slice(0, 3).toUpperCase() || `T${teamId}`;
  ctx.save();
  ctx.fillStyle = color === UI_THEME.home ? 'rgba(59,130,246,0.18)' : 'rgba(239,68,68,0.18)';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = UI_THEME.textPrimary;
  ctx.font = `bold ${Math.round(r * 0.56)}px ${FONT_SANS}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(code, cx, cy + 1);
  ctx.restore();
}
