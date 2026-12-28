import { describe, expect, it } from 'vitest';
import {
  evaluateHorizontalGif,
  parseImageDimensions,
  validateHorizontalGifUrl,
} from '../src/discord/gifValidation.js';
import { GLOBAL_ASSET_GUILD_ID, listGlobalGifs, resolveGifFromStore, saveGlobalGif } from '../src/discord/gifHelper.js';
import {
  clearMediaHealthCache,
  getTemporaryMediaUrlReason,
  isTemporaryScratchUrl,
  resolveHealthyMediaUrl,
} from '../src/discord/mediaHealth.js';
import { DEFAULT_GIF_URLS } from '../src/engine/defaultGifs.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';

function makeGifHeader(width: number, height: number): Buffer {
  const buf = Buffer.alloc(10);
  buf.write('GIF89a', 0, 'ascii');
  buf.writeUInt16LE(width, 6);
  buf.writeUInt16LE(height, 8);
  return buf;
}

function makePngHeader(width: number, height: number): Buffer {
  const buf = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

describe('GIF horizontal dimension validation', () => {
  it('parses GIF and PNG headers and enforces landscape width requirements', () => {
    expect(parseImageDimensions(makeGifHeader(520, 293))).toEqual({ width: 520, height: 293 });
    expect(parseImageDimensions(makePngHeader(640, 360))).toEqual({ width: 640, height: 360 });

    // Rejects portrait, square, and tiny GIFs
    const portrait = evaluateHorizontalGif({ width: 240, height: 426 });
    expect(portrait.ok).toBe(false);
    expect(portrait.reason).toContain('240×426');

    const square = evaluateHorizontalGif({ width: 498, height: 498 });
    expect(square.ok).toBe(false);
    expect(square.reason).toContain('Square');

    const tiny = evaluateHorizontalGif({ width: 232, height: 150 });
    expect(tiny.ok).toBe(false);
    expect(tiny.reason).toContain('too small');

    // Warns on narrow/sub-400 landscape while allowing save
    const narrow = evaluateHorizontalGif({ width: 356, height: 200 });
    expect(narrow.ok).toBe(true);
    expect(narrow.warning).toBeTruthy();

    // Clean pass for standard 16:9 widescreen
    const wide = evaluateHorizontalGif({ width: 520, height: 293 });
    expect(wide.ok).toBe(true);
    expect(wide.warning).toBeUndefined();
  });

  it('probes remote GIF headers and uses Discord attachment dimensions when provided', async () => {
    const mockFetch = (async () =>
      new Response(makeGifHeader(220, 400), { status: 200 })) as unknown as typeof fetch;
    const rejected = await validateHorizontalGifUrl('https://example.com/tall.gif', mockFetch);
    expect(rejected.ok).toBe(false);

    const fromAttachment = await validateHorizontalGifUrl(
      'https://cdn.discordapp.com/attachments/1/2/kick.gif',
      (async () => { throw new Error('should not fetch'); }) as unknown as typeof fetch,
      { width: 498, height: 280 },
    );
    expect(fromAttachment.ok).toBe(true);
    expect(fromAttachment.dims).toEqual({ width: 498, height: 280 });
    expect(fromAttachment.warning).toBeUndefined();
  });

  it('rejects temporary Ezgif /tmp/ links and heals dead or expiring URLs cleanly', async () => {
    clearMediaHealthCache();
    expect(isTemporaryScratchUrl('https://s6.ezgif.com/tmp/ezgif-669642c289fa955b.gif')).toBe(true);
    expect(getTemporaryMediaUrlReason('https://s6.ezgif.com/tmp/ezgif-669642c289fa955b.gif')).toContain('expire');
    expect(getTemporaryMediaUrlReason('https://cdn.imgchest.com/files/b88536d85874.gif')).toBeNull();

    // Fast path keeps ImgChest/Tenor untouched without network calls
    const neverFetch = (async () => { throw new Error('should not fetch'); }) as unknown as typeof fetch;
    expect(await resolveHealthyMediaUrl('https://cdn.imgchest.com/files/d1440f4db70f.gif', { fetchImpl: neverFetch }))
      .toBe('https://cdn.imgchest.com/files/d1440f4db70f.gif');

    // Expired Discord attachment refreshes & persists when alive
    let persisted = '';
    const expiredDiscord = 'https://cdn.discordapp.com/attachments/1/2/kick.gif?ex=1&is=1&hm=aa&';
    const freshDiscord = 'https://cdn.discordapp.com/attachments/1/2/kick.gif?ex=ffffffff&is=1&hm=bb&';
    const mockRefreshFetch = (async (input: string) => {
      if (String(input).includes('/attachments/refresh-urls')) {
        return new Response(JSON.stringify({ refreshed_urls: [{ refreshed: freshDiscord }] }), { status: 200 });
      }
      return new Response(null, { status: 200, headers: { 'content-type': 'image/gif' } });
    }) as unknown as typeof fetch;
    const healed = await resolveHealthyMediaUrl(expiredDiscord, {
      token: 'bot-token',
      fetchImpl: mockRefreshFetch,
      onPersist: async (next) => { persisted = next; },
    });
    expect(healed).toBe(freshDiscord);
    expect(persisted).toBe(freshDiscord);

    // Dead temporary Ezgif /tmp/ returns null & falls back to verified default in resolveGifFromStore
    clearMediaHealthCache();
    const deadEzgif = 'https://s6.ezgif.com/tmp/ezgif-dead.gif';
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response(null, { status: 404 })) as unknown as typeof fetch;
    try {
      const store = new SqliteMatchStore(':memory:');
      await store.init();
      expect(await resolveGifFromStore(store, 'g1', 'corner_interception')).toBeNull();
      await store.setGif('g1', 'corner_interception', deadEzgif, 'u1');
      expect(await resolveGifFromStore(store, 'g1', 'corner_interception')).toBe(DEFAULT_GIF_URLS.corner_interception);

      await saveGlobalGif(store, 'guild_setup', 'long_shot', 'https://cdn.imgchest.com/files/01a648371d87.gif', 'u1');
      expect(await resolveGifFromStore(store, 'guild_other', 'long_shot')).toBe('https://cdn.imgchest.com/files/01a648371d87.gif');
      expect((await listGlobalGifs(store, 'guild_other')).long_shot).toBe('https://cdn.imgchest.com/files/01a648371d87.gif');
      expect(await store.getGif(GLOBAL_ASSET_GUILD_ID, 'long_shot')).toBe('https://cdn.imgchest.com/files/01a648371d87.gif');
      await store.close();
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
