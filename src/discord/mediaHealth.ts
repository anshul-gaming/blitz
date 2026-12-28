const TEMP_HEALTH_TTL_MS = 5 * 60_000;
const DEAD_HEALTH_TTL_MS = 30 * 60_000;
const DISCORD_REFRESH_BUFFER_MS = 2 * 60 * 60_000;
const MAX_CACHE_ENTRIES = 500;

interface CacheEntry {
  status: 'ok' | 'dead';
  checkedAt: number;
  resolvedUrl?: string;
}

const mediaHealthCache = new Map<string, CacheEntry>();

function trimCache(): void {
  if (mediaHealthCache.size <= MAX_CACHE_ENTRIES) return;
  const oldest = mediaHealthCache.keys().next().value;
  if (oldest) mediaHealthCache.delete(oldest);
}

export function clearMediaHealthCache(): void {
  mediaHealthCache.clear();
}

/** True for temporary editor scratch URLs (like Ezgif /tmp/) that auto-delete soon after creation. */
export function isTemporaryScratchUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    const host = u.hostname.toLowerCase();
    const path = u.pathname.toLowerCase();
    return (host === 'ezgif.com' || host.endsWith('.ezgif.com')) && path.includes('/tmp/');
  } catch {
    return false;
  }
}

/** Clear validation error when an admin pastes a known temporary URL. */
export function getTemporaryMediaUrlReason(raw: string): string | null {
  if (isTemporaryScratchUrl(raw)) {
    return '❌ **Ezgif `/tmp/` links are temporary and expire within minutes** (causing `Image failed to load.` in matches).\nDownload the GIF from Ezgif first, then upload it with `file:` or host it on ImgChest / Tenor.';
  }
  return null;
}

export function isDiscordAttachmentUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    const host = u.hostname.toLowerCase();
    if (host !== 'cdn.discordapp.com' && host !== 'media.discordapp.net') return false;
    return u.pathname.startsWith('/attachments/') || u.pathname.startsWith('/ephemeral-attachments/');
  } catch {
    return false;
  }
}

export function isDiscordEphemeralAttachmentUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    const host = u.hostname.toLowerCase();
    return (host === 'cdn.discordapp.com' || host === 'media.discordapp.net') && u.pathname.startsWith('/ephemeral-attachments/');
  } catch {
    return false;
  }
}

export function getDiscordAttachmentExpiryMs(raw: string): number | null {
  try {
    const ex = new URL(raw.trim()).searchParams.get('ex');
    if (!ex || !/^[0-9a-f]+$/i.test(ex)) return null;
    const ms = Number.parseInt(ex, 16) * 1000;
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  } catch {
    return null;
  }
}

async function probeMediaAlive(url: string, fetchImpl: typeof fetch): Promise<boolean> {
  try {
    const head = await fetchImpl(url, { method: 'HEAD', signal: AbortSignal.timeout(3000) });
    if (head.ok) {
      const ct = (head.headers.get('content-type') ?? '').toLowerCase();
      return !ct || ct.startsWith('image/') || ct.startsWith('video/') || ct.startsWith('application/octet-stream');
    }
    if (head.status !== 405) return false;
    const getRes = await fetchImpl(url, {
      method: 'GET',
      headers: { Range: 'bytes=0-63' },
      signal: AbortSignal.timeout(3000),
    });
    return getRes.ok;
  } catch {
    return true; // Network timeout should not falsely nuke otherwise valid URLs during matches.
  }
}

/** Refresh signed Discord attachment URLs via Bot REST API. */
export async function refreshDiscordAttachmentUrl(
  url: string,
  token = process.env.DISCORD_TOKEN,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  if (!token || !isDiscordAttachmentUrl(url) || isDiscordEphemeralAttachmentUrl(url)) return null;
  try {
    const res = await fetchImpl('https://discord.com/api/v10/attachments/refresh-urls', {
      method: 'POST',
      headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ attachment_urls: [url] }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { refreshed_urls?: Array<{ refreshed?: string }> };
    return data.refreshed_urls?.[0]?.refreshed ?? null;
  } catch {
    return null;
  }
}

/**
 * Returns a live media URL cleanly, refreshing expiring Discord CDN attachments when needed
 * and returning `null` if a temporary/expired link is confirmed dead (404).
 */
export async function resolveHealthyMediaUrl(
  raw: string,
  opts: {
    token?: string;
    onPersist?: (nextUrl: string) => Promise<void>;
    fetchImpl?: typeof fetch;
    nowMs?: number;
  } = {},
): Promise<string | null> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.nowMs ?? Date.now();
  const isTemp = isTemporaryScratchUrl(raw);
  const isDiscord = isDiscordAttachmentUrl(raw);

  if (!isTemp && !isDiscord) return raw;

  const cached = mediaHealthCache.get(raw);
  if (cached) {
    const ttl = cached.status === 'ok' ? TEMP_HEALTH_TTL_MS : DEAD_HEALTH_TTL_MS;
    if (now - cached.checkedAt < ttl) {
      return cached.status === 'ok' ? (cached.resolvedUrl ?? raw) : null;
    }
  }

  if (isDiscord && !isTemp) {
    const exMs = getDiscordAttachmentExpiryMs(raw);
    if (exMs !== null && exMs - now > DISCORD_REFRESH_BUFFER_MS) {
      return raw; // Fast path (0ms): non-expired Discord CDN URL.
    }
    const refreshed = await refreshDiscordAttachmentUrl(raw, opts.token, fetchImpl);
    const candidate = refreshed ?? raw;
    const alive = await probeMediaAlive(candidate, fetchImpl);
    if (!alive) {
      mediaHealthCache.set(raw, { status: 'dead', checkedAt: now });
      trimCache();
      return null;
    }
    if (refreshed && refreshed !== raw && opts.onPersist) {
      await opts.onPersist(refreshed).catch(() => {});
    }
    mediaHealthCache.set(raw, { status: 'ok', checkedAt: now, resolvedUrl: candidate });
    trimCache();
    return candidate;
  }

  // Temporary scratch URL already in DB (e.g. legacy ezgif /tmp/): verify once & cache.
  const alive = await probeMediaAlive(raw, fetchImpl);
  mediaHealthCache.set(raw, { status: alive ? 'ok' : 'dead', checkedAt: now, resolvedUrl: raw });
  trimCache();
  return alive ? raw : null;
}
