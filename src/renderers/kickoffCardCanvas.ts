import fs from 'node:fs/promises';
import path from 'node:path';
import { createCanvas, loadImage, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import { getSlotNumber } from '../engine/constants.js';
import type { MatchState, PlayerSlot, Position, TeamId } from '../types/match.js';
import { drawCoverImage, drawRoundedRectPath, loadCachedImage, resolveSafeDisplayName, truncateCanvasText } from './avatarCache.js';

const KICKOFF_BASE_PATH = path.resolve(process.cwd(), 'assets', 'match', 'kickoff_stadium_base.png');
let cachedKickoffBase: Image | null = null;

async function getKickoffBaseImage(): Promise<Image | null> {
  if (cachedKickoffBase) return cachedKickoffBase;
  try {
    const buf = await fs.readFile(KICKOFF_BASE_PATH);
    cachedKickoffBase = await loadImage(buf);
    return cachedKickoffBase;
  } catch {
    return null;
  }
}
const POSITIONS: readonly Position[] = ['ATK', 'MID', 'DEF'];

interface TeamBoxSpec {
  teamId: TeamId;
  x: number;
  w: number;
  pillCenterX: number;
  pillEndX: number;
  accentColor: string;
}

const TEAM_BOXES: readonly TeamBoxSpec[] = [
  { teamId: 1, x: 65, w: 378, pillCenterX: 125, pillEndX: 159, accentColor: '#1d4ed8' },
  { teamId: 2, x: 900, w: 378, pillCenterX: 952, pillEndX: 987, accentColor: '#dc2626' },
];

const ROW_CENTERS: Record<Position, number> = {
  ATK: 409,
  MID: 456,
  DEF: 503,
};

function drawFittedText(
  ctx: SKRSContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  sizes: readonly number[],
  weight = '700',
  italic = false,
): void {
  const prefix = italic ? 'italic ' : '';
  let chosen = sizes[sizes.length - 1] ?? 14;
  for (const sz of sizes) {
    ctx.font = `${prefix}${weight} ${sz}px sans-serif`;
    if (ctx.measureText(text).width <= maxWidth) {
      chosen = sz;
      break;
    }
  }
  ctx.font = `${prefix}${weight} ${chosen}px sans-serif`;
  ctx.fillText(truncateCanvasText(ctx, text, maxWidth), x, y);
}

function getTeamLineupSlots(match: MatchState, teamId: TeamId): {
  primary: Record<Position, PlayerSlot | undefined>;
  extras: PlayerSlot[];
} {
  if (match.teamSize !== '5v5') {
    return {
      primary: {
        ATK: match.slots[getSlotNumber(teamId, 'ATK')],
        MID: match.slots[getSlotNumber(teamId, 'MID')],
        DEF: match.slots[getSlotNumber(teamId, 'DEF')],
      },
      extras: [],
    };
  }

  const start = teamId === 1 ? 1 : 6;
  const teamSlots: PlayerSlot[] = [];
  for (let i = 0; i < 5; i++) {
    const sl = match.slots[(start + i) as 1];
    if (sl) teamSlots.push(sl);
  }
  const primary: Record<Position, PlayerSlot | undefined> = { ATK: undefined, MID: undefined, DEF: undefined };
  const extras: PlayerSlot[] = [];
  for (const sl of teamSlots) {
    if (!primary[sl.position]) primary[sl.position] = sl;
    else extras.push(sl);
  }
  return { primary, extras };
}

function formatSlotLabel(match: MatchState, slot: PlayerSlot | undefined, teamId: TeamId, isPrimaryCap: boolean): string {
  if (!slot) return 'Open Slot';
  const clean = resolveSafeDisplayName(slot.displayName, slot.username);
  const capTag = isPrimaryCap && match.teams[teamId].captainPosition === slot.position ? ' (C)' : '';
  return `${clean}${capTag}`;
}

function drawKickoffTopBrand(ctx: SKRSContext2D, W: number, fullPlate: boolean, modeTitle: string): void {
  const topGrad = ctx.createLinearGradient(0, 74, 0, fullPlate ? 168 : 114);
  topGrad.addColorStop(0, '#fee004');
  topGrad.addColorStop(1, '#fcd901');
  ctx.fillStyle = topGrad;
  ctx.beginPath();
  ctx.moveTo(408, 79);
  ctx.lineTo(936, 79);
  if (fullPlate) {
    ctx.lineTo(890, 168);
    ctx.lineTo(452, 168);
  } else {
    ctx.lineTo(918, 114);
    ctx.lineTo(426, 114);
  }
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#0b1120';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawFittedText(ctx, 'BLITZ FOOTBALL', W / 2, 97, 380, [24, 21, 18], '900', true);
  if (fullPlate) {
    drawFittedText(ctx, modeTitle, W / 2, 141, 415, [42, 36, 30], '900', true);
  }
}

function drawCustomKickoffFrame(ctx: SKRSContext2D, W: number, H: number, modeTitle: string): void {
  ctx.fillStyle = 'rgba(7, 20, 43, 0.42)';
  ctx.fillRect(0, 0, W, H);
  drawKickoffTopBrand(ctx, W, true, modeTitle);

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'italic 900 30px sans-serif';
  ctx.fillText('KICKOFF', W / 2, 206);
  ctx.font = '900 128px sans-serif';
  ctx.fillText('0 : 0', W / 2, 366);

  ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
  drawRoundedRectPath(ctx, W / 2 - 140, 464, 280, 54, 27);
  ctx.fill();
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'italic 900 26px sans-serif';
  ctx.fillText('KICKOFF', W / 2, 491);

  for (const box of TEAM_BOXES) {
    ctx.fillStyle = 'rgba(248, 250, 252, 0.94)';
    drawRoundedRectPath(ctx, box.x, 266, box.w, 268, 22);
    ctx.fill();
    for (const pos of POSITIONS) {
      ctx.fillStyle = box.accentColor;
      drawRoundedRectPath(ctx, box.pillCenterX - 34, ROW_CENTERS[pos] - 15, 68, 30, 8);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 16px sans-serif';
      ctx.fillText(pos, box.pillCenterX, ROW_CENTERS[pos] + 1);
    }
  }
}

function hasBakedKickoffTemplate(ctx: SKRSContext2D): boolean {
  const sample = (x: number, y: number) => ctx.getImageData(x, y, 1, 1).data;
  const lBox = sample(250, 297);
  const rBox = sample(1090, 297);
  const lPill = sample(95, 456);
  const rPill = sample(925, 456);
  const isWhite = (p: Uint8ClampedArray) => p[0]! > 210 && p[1]! > 210 && p[2]! > 210;
  const isBlue = (p: Uint8ClampedArray) => p[2]! > 150 && p[0]! < 90;
  const isRed = (p: Uint8ClampedArray) => p[0]! > 150 && p[2]! < 90;
  return isWhite(lBox) && isWhite(rBox) && isBlue(lPill) && isRed(rPill);
}

export async function renderStadiumKickoffCard(match: MatchState, customBaseUrl?: string | null): Promise<Buffer> {
  const overrideImg = customBaseUrl ? await loadCachedImage(customBaseUrl) : null;
  const baseImg = overrideImg ?? (await getKickoffBaseImage());
  const W = 1344;
  const H = 756;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  if (baseImg) {
    drawCoverImage(ctx, baseImg, 0, 0, W, H, 0.5);
  } else {
    ctx.fillStyle = '#07142b';
    ctx.fillRect(0, 0, W, H);
  }

  const modeTitle = match.teamSize === '5v5' ? `5V5 ${match.mode.toUpperCase()}` : match.mode.toUpperCase();
  if (!baseImg || (overrideImg && !hasBakedKickoffTemplate(ctx))) {
    drawCustomKickoffFrame(ctx, W, H, modeTitle);
  } else if (!overrideImg) {
    drawKickoffTopBrand(ctx, W, match.mode !== 'Knockout' || match.teamSize === '5v5', modeTitle);
  }

  const koTeam = match.kickoffTeam ?? 1;

  for (const box of TEAM_BOXES) {
    const team = match.teams[box.teamId];
    const teamTitle = team.name.trim().toUpperCase() || `TEAM ${box.teamId}`;

    // Row 1 (y: 267..330): Team Name
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#0f172a';
    drawFittedText(ctx, teamTitle, box.x + box.w / 2, 297, box.w - 36, [25, 22, 19, 17], '900');

    ctx.fillStyle = box.accentColor;
    ctx.fillRect(box.x + 28, 324, box.w - 56, 3);

    const { primary, extras } = getTeamLineupSlots(match, box.teamId);

    // Row 2 (y: 330..385): Extra 5v5 wingers OR 3v3 Kickoff status
    if (extras.length > 0) {
      const yOffsets = [345, 371];
      extras.slice(0, 2).forEach((ex, idx) => {
        const ey = yOffsets[idx]!;
        const roleTag = ex.role5v5 ?? ex.position;
        ctx.fillStyle = box.accentColor;
        ctx.textAlign = 'center';
        ctx.font = '800 12px sans-serif';
        ctx.fillText(roleTag, box.pillCenterX, ey);

        ctx.textAlign = 'left';
        ctx.fillStyle = '#1e293b';
        const textX = box.pillEndX + 16;
        const maxW = box.x + box.w - textX - 18;
        drawFittedText(ctx, resolveSafeDisplayName(ex.displayName, ex.username), textX, ey, maxW, [15, 13], '700');
      });
    } else {
      const isKickingOff = koTeam === box.teamId;
      ctx.textAlign = 'center';
      ctx.fillStyle = isKickingOff ? box.accentColor : '#64748b';
      const subLabel = isKickingOff ? 'KICKING OFF FIRST' : 'DEFENDING KICKOFF';
      drawFittedText(ctx, subLabel, box.x + box.w / 2, 358, box.w - 36, [15, 13], '800');
    }

    // Rows 3-5: ATK, MID, DEF aligned next to baked-in blue/red pills
    const nameX = box.pillEndX + 16;
    const maxNameW = box.x + box.w - nameX - 18;
    for (const pos of POSITIONS) {
      const slot = primary[pos];
      const text = formatSlotLabel(match, slot, box.teamId, Boolean(slot));
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = slot ? '#0f172a' : '#94a3b8';
      drawFittedText(ctx, text, nameX, ROW_CENTERS[pos], maxNameW, [22, 20, 18, 16], slot ? '700' : '600');
    }
  }

  return canvas.toBuffer('image/png');
}
