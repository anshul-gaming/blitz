import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, type Image } from '@napi-rs/canvas';
import { getAscendingTiersForTrack, type RankTierDef, type RankTrackId, type SeasonRankId } from '../engine/rankSystem.js';
import { drawRoundedRectPath, ensureCanvasFonts, loadCachedImage } from './avatarCache.js';

const RANK_ASSETS_DIR = path.resolve(process.cwd(), 'assets', 'ranks');

export function loadRankCrestBuffer(tierId: SeasonRankId): Buffer | null {
  try {
    const filePath = path.join(RANK_ASSETS_DIR, `${tierId}.png`);
    return fs.existsSync(filePath) ? fs.readFileSync(filePath) : null;
  } catch {
    return null;
  }
}

function drawSlantedBanner(
  ctx: ReturnType<ReturnType<typeof createCanvas>['getContext']>,
  x: number,
  yTop: number,
  w: number,
  yBottom: number,
  tier: RankTierDef,
  activeMode: 'none' | 'global' | 'champions' | 'both',
): void {
  const slantTop = 10;
  const slantBot = 10;
  const drawPath = () => {
    ctx.beginPath();
    ctx.moveTo(x + 6, yTop);
    ctx.lineTo(x + w - 4, yTop - slantTop);
    ctx.lineTo(x + w - 4 - slantBot, yBottom);
    ctx.lineTo(x + 6 - slantBot, yBottom);
    ctx.closePath();
  };

  ctx.save();
  drawPath();
  const grad = ctx.createLinearGradient(x, yTop - 10, x, yBottom);
  grad.addColorStop(0, tier.palette[0]);
  grad.addColorStop(0.58, tier.palette[1]);
  grad.addColorStop(1, 'rgba(6, 11, 22, 0.92)');
  ctx.fillStyle = grad;
  ctx.fill();

  // Soft vertical sheen down center
  drawPath();
  const sheen = ctx.createLinearGradient(x, yTop, x + w, yTop);
  sheen.addColorStop(0, 'rgba(255,255,255,0)');
  sheen.addColorStop(0.5, 'rgba(255,255,255,0.14)');
  sheen.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sheen;
  ctx.fill();

  drawPath();
  if (activeMode !== 'none') {
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = activeMode === 'champions' ? '#facc15' : activeMode === 'global' ? '#38bdf8' : '#fef08a';
    ctx.shadowColor = ctx.strokeStyle;
    ctx.shadowBlur = 12;
  } else {
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  }
  ctx.stroke();
  ctx.restore();
}

function drawThresholdShield(
  ctx: ReturnType<ReturnType<typeof createCanvas>['getContext']>,
  cx: number,
  y: number,
  valueText: string,
): void {
  const w = 84;
  const h = 42;
  const x = cx - w / 2;
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.moveTo(x + 8, y);
  ctx.lineTo(x + w - 8, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + 8);
  ctx.lineTo(x + w, y + h - 13);
  ctx.lineTo(cx, y + h);
  ctx.lineTo(x, y + h - 13);
  ctx.lineTo(x, y + 8);
  ctx.quadraticCurveTo(x, y, x + 8, y);
  ctx.closePath();

  const fill = ctx.createLinearGradient(0, y, 0, y + h);
  fill.addColorStop(0, '#ffffff');
  fill.addColorStop(1, '#dce3ee');
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.fillStyle = '#0b1220';
  ctx.font = `900 ${valueText.length >= 4 ? 20 : 22}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(valueText, cx, y + h * 0.45);
  ctx.restore();
}

function drawBotBrandLogo(
  ctx: ReturnType<ReturnType<typeof createCanvas>['getContext']>,
  cx: number,
  cy: number,
  r: number,
  iconImg: Image | null,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r + 3, 0, Math.PI * 2);
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2.5;
  ctx.shadowColor = '#38bdf8';
  ctx.shadowBlur = 12;
  ctx.stroke();
  ctx.shadowBlur = 0;

  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (iconImg) {
    ctx.drawImage(iconImg, cx - r, cy - r, r * 2, r * 2);
  } else {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.fillStyle = '#38bdf8';
    ctx.font = '900 22px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('BF', cx, cy + 1);
  }
  ctx.restore();
}

export async function renderRankLadderCard(params: {
  globalTierId: SeasonRankId;
  championsTierId: SeasonRankId;
  track?: RankTrackId;
  botIconUrl?: string | null;
}): Promise<Buffer> {
  const track = params.track ?? 'global';
  const tiersAsc = getAscendingTiersForTrack(track);
  ensureCanvasFonts();
  const W = 1200;
  const H = 520;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // Deep obsidian arena gradient background
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#040812');
  bg.addColorStop(0.55, '#0b1528');
  bg.addColorStop(1, '#040810');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Diagonal spotlight glows behind high ranks
  const spot1 = ctx.createRadialGradient(1040, 120, 20, 1040, 120, 420);
  spot1.addColorStop(0, 'rgba(52, 211, 153, 0.22)');
  spot1.addColorStop(1, 'rgba(52, 211, 153, 0)');
  ctx.fillStyle = spot1;
  ctx.fillRect(0, 0, W, H);

  const spot2 = ctx.createRadialGradient(640, 230, 20, 640, 230, 380);
  spot2.addColorStop(0, 'rgba(56, 189, 248, 0.14)');
  spot2.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = spot2;
  ctx.fillRect(0, 0, W, H);

  // Top-left branding: BLITZ [Logo] / FOOTBALL
  const [botImg, crestImgs] = await Promise.all([
    loadCachedImage(params.botIconUrl ?? null),
    Promise.all(tiersAsc.map((t) => loadCachedImage(`rank://${t.id}.png`))),
  ]);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 44px sans-serif';
  ctx.fillText('BLITZ', 44, 52);
  drawBotBrandLogo(ctx, 202, 50, 21, botImg);
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '900 38px sans-serif';
  ctx.fillText('FOOTBALL', 44, 98);

  ctx.fillStyle = '#7dd3fc';
  ctx.font = '800 13px sans-serif';
  ctx.fillText(
    track === 'champions'
      ? 'CHAMPIONS DIVISION  •  OFFICIAL TOURNAMENTS'
      : 'GLOBAL DIVISION  •  ALL MATCHES RANKING',
    46,
    132,
  );

  // Ascending staircase of 8 rank ribbons
  const x0 = 48;
  const colW = 116;
  const dx = 140;
  const cy0 = 236;
  const stepY = 22;
  const floorY = 486;

  tiersAsc.forEach((tier, idx) => {
    const x = x0 + idx * dx;
    const cx = x + colW / 2 - 4;
    const cy = cy0 - idx * stepY;
    const isGlobal = tier.id === params.globalTierId;
    const isChamp = tier.id === params.championsTierId;
    const activeMode: 'none' | 'global' | 'champions' | 'both' =
      isGlobal && isChamp ? 'both' : isGlobal ? 'global' : isChamp ? 'champions' : 'none';

    const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, 68);
    glow.addColorStop(0, activeMode !== 'none' ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.12)');
    glow.addColorStop(0.55, `${tier.accent}44`);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(cx - 72, cy - 72, 144, 144);

    drawSlantedBanner(ctx, x, cy + 6, colW, floorY, tier, activeMode);

    const crest = crestImgs[idx];
    if (crest) {
      ctx.drawImage(crest, cx - 46, cy - 46, 92, 92);
    }

    // Tier name
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = 6;
    const label = tier.name.toUpperCase();
    ctx.font = `900 ${label.length >= 8 ? 15 : 17}px sans-serif`;
    ctx.fillText(label, cx - 2, cy + 68);
    ctx.shadowBlur = 0;

    // White shield threshold pill
    drawThresholdShield(ctx, cx - 3, cy + 88, String(tier.minPoints));

    if (activeMode !== 'none') {
      const tag = activeMode === 'both' ? 'GLOBAL + CHAMPS' : activeMode === 'global' ? 'GLOBAL' : 'CHAMPS';
      const pillW = activeMode === 'both' ? 104 : 74;
      const pillH = 22;
      const py = Math.min(floorY - 28, cy + 144);
      const px = cx - 4 - pillW / 2;
      ctx.fillStyle = activeMode === 'global' ? '#0284c7' : '#b45309';
      drawRoundedRectPath(ctx, px, py, pillW, pillH, 6);
      ctx.fill();
      ctx.strokeStyle = activeMode === 'global' ? '#7dd3fc' : '#fde047';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 10px sans-serif';
      ctx.fillText(tag, cx - 4, py + pillH / 2 + 1);
    }
  });

  // Subtle floor fade + border
  const floorFade = ctx.createLinearGradient(0, floorY - 34, 0, H);
  floorFade.addColorStop(0, 'rgba(4, 8, 18, 0)');
  floorFade.addColorStop(1, 'rgba(4, 8, 18, 0.85)');
  ctx.fillStyle = floorFade;
  ctx.fillRect(0, floorY - 34, W, H - (floorY - 34));

  ctx.strokeStyle = 'rgba(56, 189, 248, 0.32)';
  ctx.lineWidth = 2;
  drawRoundedRectPath(ctx, 2, 2, W - 4, H - 4, 14);
  ctx.stroke();

  return canvas.toBuffer('image/webp', 92);
}
