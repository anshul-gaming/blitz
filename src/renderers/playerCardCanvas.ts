import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas';
import type { CareerStatsRow } from '../storage/types.js';
import type { PlayerCardRatings } from '../engine/shopCatalog.js';
import type { CardTierId } from '../types/economy.js';
import type { ViewMode } from '../types/match.js';
import {
  drawCircularAvatar,
  drawCoverImage,
  drawRoundedRectPath,
  loadCachedImage,
  resolveSafeDisplayName,
  truncateCanvasText,
} from './avatarCache.js';

interface TierPalette {
  bgTop: string;
  bgBottom: string;
  border: string;
  accent: string;
  text: string;
  label: string;
}

const TIER_PALETTES: Record<CardTierId, TierPalette> = {
  BRONZE: { bgTop: '#4a3222', bgBottom: '#23160e', border: '#c48f5a', accent: '#e7b57d', text: '#fff7ed', label: 'BRONZE' },
  SILVER: { bgTop: '#475569', bgBottom: '#1e293b', border: '#cbd5e1', accent: '#f1f5f9', text: '#ffffff', label: 'SILVER' },
  GOLD: { bgTop: '#785a16', bgBottom: '#2d1f05', border: '#facc15', accent: '#fde047', text: '#fefce8', label: 'GOLD RARE' },
  TOTW: { bgTop: '#18181b', bgBottom: '#09090b', border: '#eab308', accent: '#facc15', text: '#fef08a', label: 'IN FORM' },
  HERO: { bgTop: '#4c1d95', bgBottom: '#1e1b4b', border: '#fb7185', accent: '#f472b6', text: '#fdf2f8', label: 'HERO' },
  ICON: { bgTop: '#f8fafc', bgBottom: '#cbd5e1', border: '#d97706', accent: '#b45309', text: '#1e293b', label: 'ICON' },
  TOTY: { bgTop: '#0f172a', bgBottom: '#020617', border: '#38bdf8', accent: '#facc15', text: '#f0f9ff', label: 'TOTY' },
};

function drawStatPair(ctx: SKRSContext2D, x: number, y: number, val: number, label: string, p: TierPalette): void {
  ctx.textAlign = 'left';
  ctx.font = '900 36px sans-serif';
  ctx.fillStyle = p.accent;
  ctx.fillText(String(val), x, y);

  ctx.font = '700 24px sans-serif';
  ctx.fillStyle = p.text;
  ctx.fillText(label, x + 56, y + 1);
}

export async function renderFutPlayerCard(params: {
  username: string;
  avatarSrc: string | null;
  ratings: PlayerCardRatings;
  stats: CareerStatsRow | null;
  badgeIds?: string[];
  badgeLabels?: string[];
  viewMode?: ViewMode;
  coverUrl?: string | null;
}): Promise<Buffer> {
  const W = 520;
  const H = 720;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const p = TIER_PALETTES[params.ratings.tier];
  const [badgeImgs, coverImg] = await Promise.all([
    Promise.all((params.badgeIds ?? []).slice(0, 6).map((id) => loadCachedImage(`badge://${id}.png`))),
    params.coverUrl ? loadCachedImage(params.coverUrl) : Promise.resolve(null),
  ]);

  // Outer backdrop
  if (coverImg) {
    drawCoverImage(ctx, coverImg, 0, 0, W, H, 0.5);
    ctx.fillStyle = 'rgba(3, 7, 18, 0.55)';
    ctx.fillRect(0, 0, W, H);
  } else {
    ctx.fillStyle = '#030712';
    ctx.fillRect(0, 0, W, H);
  }

  // Shield Card Frame
  const pad = 28;
  const grad = ctx.createLinearGradient(0, pad, W, H - pad);
  grad.addColorStop(0, p.bgTop);
  grad.addColorStop(1, p.bgBottom);
  ctx.fillStyle = grad;
  drawRoundedRectPath(ctx, pad, pad, W - pad * 2, H - pad * 2, 42);
  ctx.fill();

  ctx.lineWidth = 5;
  ctx.strokeStyle = p.border;
  ctx.stroke();

  // Diagonal shimmer stripe
  ctx.save();
  drawRoundedRectPath(ctx, pad, pad, W - pad * 2, H - pad * 2, 42);
  ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.beginPath();
  ctx.moveTo(0, 120);
  ctx.lineTo(W, 30);
  ctx.lineTo(W, 130);
  ctx.lineTo(0, 220);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Top-left OVR + POS + Tier Tag
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 84px sans-serif';
  ctx.fillStyle = p.accent;
  ctx.fillText(String(params.ratings.ovr), 120, 118);

  ctx.font = '900 30px sans-serif';
  ctx.fillStyle = p.text;
  ctx.fillText(params.ratings.pos, 120, 178);

  ctx.strokeStyle = p.border;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(78, 206);
  ctx.lineTo(162, 206);
  ctx.stroke();

  ctx.font = '800 16px sans-serif';
  ctx.fillStyle = p.accent;
  ctx.fillText(p.label, 120, 232);

  const cleanUser = resolveSafeDisplayName(params.username, params.username);
  // Avatar right of OVR
  const avatarImg = await loadCachedImage(params.avatarSrc);
  drawCircularAvatar(ctx, 326, 176, 86, avatarImg, cleanUser, p.border);

  // Name Banner
  ctx.strokeStyle = p.border;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(68, 330);
  ctx.lineTo(W - 68, 330);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.font = '900 36px sans-serif';
  ctx.fillStyle = p.text;
  ctx.fillText(truncateCanvasText(ctx, cleanUser.toUpperCase(), W - 110), W / 2, 368);

  ctx.beginPath();
  ctx.moveTo(88, 404);
  ctx.lineTo(W - 88, 404);
  ctx.stroke();

  // 6 FUT Attributes Grid
  const r = params.ratings;
  drawStatPair(ctx, 102, 450, r.pac, 'PAC', p);
  drawStatPair(ctx, 102, 502, r.sho, 'SHO', p);
  drawStatPair(ctx, 102, 554, r.pas, 'PAS', p);

  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.beginPath();
  ctx.moveTo(W / 2, 424);
  ctx.lineTo(W / 2, 578);
  ctx.stroke();

  drawStatPair(ctx, 294, 450, r.dri, 'DRI', p);
  drawStatPair(ctx, 294, 502, r.def, 'DEF', p);
  drawStatPair(ctx, 294, 554, r.phy, 'PHY', p);

  // Footer Summary + Custom Badge PNG Strip
  const s = params.stats;
  ctx.font = '700 17px sans-serif';
  ctx.fillStyle = p.accent;
  ctx.textAlign = 'center';
  ctx.fillText(
    truncateCanvasText(ctx, `${s?.matchesPlayed ?? 0} MP  •  ${s?.goals ?? 0}G  •  ${s?.assists ?? 0}A  •  ${s?.mvps ?? 0} MVP`, W - 90),
    W / 2,
    610,
  );
  const drawnBadges = badgeImgs.filter((img): img is NonNullable<typeof img> => Boolean(img));
  if (drawnBadges.length > 0) {
    const iconSize = 32;
    const gap = 10;
    const totalW = drawnBadges.length * iconSize + (drawnBadges.length - 1) * gap;
    const startX = (W - totalW) / 2;
    drawnBadges.forEach((bImg, idx) => {
      ctx.drawImage(bImg, startX + idx * (iconSize + gap), 634, iconSize, iconSize);
    });
  } else if (params.badgeLabels && params.badgeLabels.length > 0) {
    ctx.font = '700 14px sans-serif';
    ctx.fillStyle = p.text;
    ctx.fillText(truncateCanvasText(ctx, params.badgeLabels.slice(0, 3).join('  •  '), W - 96), W / 2, 650);
  }

  return canvas.toBuffer('image/png');
}
