import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { GlobalFonts, loadImage } from '@napi-rs/canvas';
let fontsRegistered = false;
/** Register bundled DejaVu Sans TTF fonts so Linux/Docker containers (e.g. Wispbyte) never render tofu boxes. */
export function ensureCanvasFonts() {
    if (fontsRegistered)
        return;
    fontsRegistered = true;
    try {
        const req = createRequire(import.meta.url);
        const ttfDir = path.join(path.dirname(req.resolve('dejavu-fonts-ttf/package.json')), 'ttf');
        for (const file of ['DejaVuSans.ttf', 'DejaVuSans-Bold.ttf', 'DejaVuSans-Oblique.ttf', 'DejaVuSans-BoldOblique.ttf']) {
            const fullPath = path.join(ttfDir, file);
            if (fs.existsSync(fullPath))
                GlobalFonts.registerFromPath(fullPath, 'DejaVu Sans');
        }
        if (!GlobalFonts.has('Arial') && !GlobalFonts.has('Liberation Sans')) {
            GlobalFonts.setAlias('DejaVu Sans', 'sans-serif');
        }
        if (!GlobalFonts.has('Impact'))
            GlobalFonts.setAlias('DejaVu Sans', 'Impact');
        if (!GlobalFonts.has('Arial Black'))
            GlobalFonts.setAlias('DejaVu Sans', 'Arial Black');
    }
    catch {
        // Non-fatal fallback to system fonts if dejavu-fonts-ttf is unavailable
    }
}
ensureCanvasFonts();
const CACHE = new Map();
const MAX_CACHE = 96;
const PROFILE_ASSETS_DIR = path.resolve(process.cwd(), 'assets', 'profiles');
const SHOP_ASSETS_DIR = path.resolve(process.cwd(), 'assets', 'shop');
const BADGE_ASSETS_DIR = path.resolve(process.cwd(), 'assets', 'badges');
const RANK_ASSETS_DIR = path.resolve(process.cwd(), 'assets', 'ranks');
export function drawRoundedRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
}
export function truncateCanvasText(ctx, text, maxW) {
    const clean = text.replace(/[\r\n]+/g, ' ').trim();
    if (ctx.measureText(clean).width <= maxW)
        return clean;
    let cut = clean;
    while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxW) {
        cut = cut.slice(0, -1);
    }
    return `${cut}…`;
}
/**
 * If a Discord display name contains non-ASCII / fancy Unicode symbols (tofu risk or weird widths),
 * automatically fall back to the clean Discord username.
 */
export function resolveSafeDisplayName(displayName, username) {
    const rawDisplay = (displayName ?? '').trim();
    const rawUser = (username ?? '').trim() || 'Player';
    if (!rawDisplay)
        return rawUser;
    const isCleanAscii = /^[a-zA-Z0-9 _.\-']+$/.test(rawDisplay);
    if (!isCleanAscii)
        return rawUser;
    return rawDisplay;
}
export async function loadCachedImage(src) {
    if (!src)
        return null;
    const hit = CACHE.get(src);
    if (hit)
        return hit;
    try {
        let img;
        if (src.startsWith('asset://')) {
            const filePath = path.join(PROFILE_ASSETS_DIR, path.basename(src.slice('asset://'.length)));
            if (!fs.existsSync(filePath))
                return null;
            img = await loadImage(fs.readFileSync(filePath));
        }
        else if (src.startsWith('shop://')) {
            const filePath = path.join(SHOP_ASSETS_DIR, path.basename(src.slice('shop://'.length)));
            if (!fs.existsSync(filePath))
                return null;
            img = await loadImage(fs.readFileSync(filePath));
        }
        else if (src.startsWith('badge://')) {
            const filePath = path.join(BADGE_ASSETS_DIR, path.basename(src.slice('badge://'.length)));
            if (!fs.existsSync(filePath))
                return null;
            img = await loadImage(fs.readFileSync(filePath));
        }
        else if (src.startsWith('rank://')) {
            const filePath = path.join(RANK_ASSETS_DIR, path.basename(src.slice('rank://'.length)));
            if (!fs.existsSync(filePath))
                return null;
            img = await loadImage(fs.readFileSync(filePath));
        }
        else if (src.startsWith('http://') || src.startsWith('https://')) {
            const res = await fetch(src, { signal: AbortSignal.timeout(3500) });
            if (!res.ok)
                return null;
            const buf = Buffer.from(await res.arrayBuffer());
            img = await loadImage(buf);
        }
        else {
            return null;
        }
        if (CACHE.size >= MAX_CACHE) {
            const oldest = CACHE.keys().next().value;
            if (oldest)
                CACHE.delete(oldest);
        }
        CACHE.set(src, img);
        return img;
    }
    catch {
        return null;
    }
}
export function drawCoverImage(ctx, img, x, y, w, h, focusY = 0.4) {
    const iw = img.width || w;
    const ih = img.height || h;
    const scale = Math.max(w / iw, h / ih);
    const sw = w / scale;
    const sh = h / scale;
    const sx = Math.max(0, (iw - sw) / 2);
    const sy = Math.max(0, Math.min(ih - sh, (ih - sh) * focusY));
    ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}
export function drawCircularAvatar(ctx, cx, cy, r, img, fallbackName, ringColor) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = 4;
    ctx.shadowColor = ringColor;
    ctx.shadowBlur = 14;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    if (img) {
        drawCoverImage(ctx, img, cx - r, cy - r, r * 2, r * 2, 0.35);
    }
    else {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
        ctx.fillStyle = '#f8fafc';
        ctx.font = `900 ${Math.round(r * 0.85)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText((fallbackName[0] || 'P').toUpperCase(), cx, cy + 2);
    }
    ctx.restore();
}
