import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getSlashCommandJson } from '../src/discord/commands.js';
import { handleImageAutocomplete, handleImageCommand } from '../src/discord/imageCommands.js';
import { DEFAULT_GIF_URLS } from '../src/engine/defaultGifs.js';
import {
  BOT_IMAGE_SPECS,
  IMAGE_SLOT_CHOICES,
  buildForfeitNoticePayload,
  getDefaultImageDiskPath,
  getScoreboardCoverUrl,
} from '../src/discord/imageHelper.js';
import { buildLobbyPayload, buildLivescorePayloadAsync } from '../src/discord/lobbyEmbeds.js';
import { buildMatchCreatedPayload, buildVenueMatchPayload } from '../src/discord/matchPreGameEmbeds.js';
import { pickRandomVenue } from '../src/engine/venueHelper.js';
import { renderDuelVsCard } from '../src/renderers/duelCardCanvas.js';
import { renderStadiumKickoffCard } from '../src/renderers/kickoffCardCanvas.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { PostgresAdminStore } from '../src/storage/postgresAdminStore.js';
import { createFullMatch } from './helpers.js';

function createFakeImageInteraction(params: {
  sub: 'list' | 'view' | 'set' | 'reset';
  userId?: string;
  slot?: string;
  url?: string;
  attachment?: { url: string; width: number; height: number } | null;
}) {
  let replyPayload: unknown = null;
  return {
    guildId: 'g1',
    user: { id: params.userId ?? 'owner1' },
    options: {
      getSubcommand: () => params.sub,
      getString: (name: string) => {
        if (name === 'slot') return params.slot ?? null;
        if (name === 'url') return params.url ?? null;
        return null;
      },
      getAttachment: () => params.attachment ?? null,
    },
    deferReply: async () => {},
    editReply: async (payload: unknown) => {
      replyPayload = payload;
    },
    getLastReply: () => replyPayload,
  };
}

describe('Image List, Manual Overrides & Fallbacks', () => {
  it('registers /image with autocomplete slot options covering all local default files', async () => {
    expect(IMAGE_SLOT_CHOICES.length).toBe(BOT_IMAGE_SPECS.length);
    expect(BOT_IMAGE_SPECS.length).toBe(36);
    expect(BOT_IMAGE_SPECS.some((s) => s.key === 'team1_crest')).toBe(true);
    expect(BOT_IMAGE_SPECS.some((s) => s.key === 'team2_crest')).toBe(true);
    expect(BOT_IMAGE_SPECS.some((s) => s.key === ('kickoff_red' as never) || s.key === ('kickoff_blue' as never))).toBe(false);
    for (const c of IMAGE_SLOT_CHOICES) {
      expect(c.name.length).toBeLessThanOrEqual(100);
    }
    for (const spec of BOT_IMAGE_SPECS) {
      expect(fs.existsSync(getDefaultImageDiskPath(spec.key))).toBe(true);
    }

    const cmds = getSlashCommandJson();
    const imgCmd = cmds.find((c) => c.name === 'image');
    expect(imgCmd).toBeDefined();
    const subs = (imgCmd?.options ?? []).map((o: { name: string }) => o.name);
    expect(subs).toEqual(['list', 'view', 'set', 'reset']);
    const viewOpt = (imgCmd?.options?.[1] as { options?: Array<{ name: string; autocomplete?: boolean }> })?.options?.[0];
    expect(viewOpt?.name).toBe('slot');
    expect(viewOpt?.autocomplete).toBe(true);

    let acChoices: Array<{ name: string; value: string }> = [];
    await handleImageAutocomplete({
      options: { getFocused: () => ({ name: 'slot', value: 'trafford' }) },
      respond: async (items: Array<{ name: string; value: string }>) => { acChoices = items; },
    } as never);
    expect(acChoices.some((c) => c.value === 'stadium_old_trafford')).toBe(true);
  });

  it('stores and isolates image overrides from interaction GIFs in SQLite and cached PostgresAdminStore', async () => {
    const sqlite = new SqliteMatchStore(':memory:');
    await sqlite.init();
    await sqlite.setGif('g1', 'goal', 'https://cdn.example.com/goal.gif', 'u1');
    await sqlite.setImage('g1', 'classic_lobby', 'https://cdn.example.com/classic.png', 'u1');

    expect(await sqlite.listGifs('g1')).toEqual({ goal: 'https://cdn.example.com/goal.gif' });
    expect(await sqlite.listImages('g1')).toEqual({ classic_lobby: 'https://cdn.example.com/classic.png' });
    expect(await sqlite.getImage('g1', 'classic_lobby')).toBe('https://cdn.example.com/classic.png');
    expect(await sqlite.deleteImage('g1', 'classic_lobby')).toBe(true);
    expect(await sqlite.getImage('g1', 'classic_lobby')).toBeNull();
    expect(await sqlite.getGif('g1', 'goal')).toBe('https://cdn.example.com/goal.gif');

    const rows = new Map<string, string>();
    let queries = 0;
    const fakePool = {
      query: async (sql: string, params: unknown[]) => {
        queries++;
        const guildId = String(params[0]);
        if (sql.startsWith('INSERT INTO bot_gifs')) {
          rows.set(`${guildId}:${params[1]}`, String(params[2]));
          return { rows: [] };
        }
        if (sql.startsWith('DELETE FROM bot_gifs')) {
          const existed = rows.delete(`${guildId}:${params[1]}`);
          return { rows: existed ? [{ event_key: params[1] }] : [] };
        }
        const matched = [...rows.entries()]
          .filter(([k]) => k.startsWith(`${guildId}:`))
          .map(([k, v]) => ({ event_key: k.slice(guildId.length + 1), url: v }));
        return { rows: matched };
      },
    };
    const pgAdmin = new PostgresAdminStore(fakePool as never);
    await pgAdmin.setGif('g1', 'pass', 'https://cdn.example.com/pass.gif', 'u1');
    await pgAdmin.setImage('g1', 'vs_cover', 'https://cdn.example.com/vs.jpg', 'u1');
    expect(await pgAdmin.listGifs('g1')).toEqual({ pass: 'https://cdn.example.com/pass.gif' });
    const qAfterWarm = queries;
    expect(await pgAdmin.listImages('g1')).toEqual({ vs_cover: 'https://cdn.example.com/vs.jpg' });
    expect(await pgAdmin.getImage('g1', 'vs_cover')).toBe('https://cdn.example.com/vs.jpg');
    expect(queries).toBe(qAfterWarm);
    expect(await pgAdmin.deleteImage('g1', 'vs_cover')).toBe(true);
    expect(await pgAdmin.getImage('g1', 'vs_cover')).toBeNull();
    sqlite.close();
  });

  it('wires custom image URLs into lobby, created, venue & forfeit payloads and falls back cleanly', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const match = createFullMatch('u1');
    match.mode = 'Classic';
    match.matchVenue = { stadium: 'Wembley', pitch: 'Lush', weather: 'Clear', tempC: 19, referee: 'Taylor' };

    const customUrl = 'https://cdn.example.com/custom-banner.png';
    const createdCustom = buildMatchCreatedPayload(match, undefined, customUrl);
    expect(createdCustom.files).toHaveLength(0);
    expect(createdCustom.embeds[0]?.toJSON().image?.url).toBe(customUrl);

    const lobbyCustom = buildLobbyPayload(match, undefined, customUrl);
    expect(lobbyCustom.files).toHaveLength(0);
    expect(lobbyCustom.embeds[0]?.toJSON().image?.url).toBe(customUrl);

    const venueDefault = buildVenueMatchPayload(match);
    expect(venueDefault?.files[0]?.name).toBe('stadium_england.jpg');
    expect(pickRandomVenue(() => 0, 'old-trafford').stadium).toBe('Old Trafford, England');
    expect(pickRandomVenue(() => 0, 'real-madrid').stadium).toBe('Santiago Bernabeu, Spain');
    expect(pickRandomVenue(() => 0, 'allianz-stadium-turin').stadium).toBe('Allianz Stadium (Turin), Italy');
    expect(pickRandomVenue(() => 0, 'general').stadium).toBe('Wembley Stadium, England');
    const stadiumChecks: Array<[string, string]> = [
      ['Santiago Bernabeu, Spain', 'stadium_bernabeu.jpg'],
      ['Spotify Camp Nou, Spain', 'stadium_camp_nou.jpg'],
      ['San Siro, Italy', 'stadium_san_siro.jpg'],
      ['Allianz Stadium (Turin), Italy', 'stadium_juventus.jpg'],
      ['Allianz Arena, Germany', 'stadium_allianz.jpg'],
      ['Anfield, England', 'stadium_anfield.jpg'],
      ['Signal Iduna Park, Germany', 'stadium_dortmund.jpg'],
      ['Parc des Princes, France', 'stadium_paris.jpg'],
      ['Old Trafford, England', 'stadium_old_trafford.jpg'],
      ['Etihad Stadium, England', 'stadium_etihad.jpg'],
      ['Emirates Stadium, England', 'stadium_emirates.jpg'],
      ['Stamford Bridge, England', 'stadium_stamford_bridge.jpg'],
      ['Tottenham Hotspur Stadium, England', 'stadium_tottenham.jpg'],
      ['Metropolitano Stadium, Spain', 'stadium_metropolitano.jpg'],
      ['Stadio Olimpico, Italy', 'stadium_olimpico.jpg'],
      ['Johan Cruyff Arena, Netherlands', 'stadium_johan_cruyff.jpg'],
      ['Estádio da Luz, Portugal', 'stadium_luz.jpg'],
    ];
    for (const [stadium, file] of stadiumChecks) {
      match.matchVenue = { stadium, pitch: 'Lush', weather: 'Clear', tempC: 19, referee: 'Taylor' };
      expect(buildVenueMatchPayload(match)?.files[0]?.name).toBe(file);
    }
    const venueCustom = buildVenueMatchPayload(match, customUrl);
    expect(venueCustom?.files).toHaveLength(0);
    expect(venueCustom?.embeds[0]?.toJSON().image?.url).toBe(customUrl);

    const forfeitDefault = await buildForfeitNoticePayload(store, 'g1', 'Cancelled');
    expect(forfeitDefault.content).toBe('');
    expect(forfeitDefault.embeds).toHaveLength(1);
    expect(forfeitDefault.embeds[0]?.toJSON().title).toBe('Cancelled');
    expect(forfeitDefault.embeds[0]?.toJSON().image?.url).toBe(DEFAULT_GIF_URLS.yeet);
    expect(forfeitDefault.files).toHaveLength(0);
    expect(forfeitDefault.components).toEqual([]);
    await store.setImage('g1', 'forfeit', customUrl, 'u1');
    const forfeitCustom = await buildForfeitNoticePayload(store, 'g1', 'Cancelled');
    expect(forfeitCustom.files).toHaveLength(0);
    expect(forfeitCustom.components).toEqual([]);
    expect(forfeitCustom.embeds[0]?.toJSON().image?.url).toBe(customUrl);

    const koBuf = await renderStadiumKickoffCard(match, null);
    expect(koBuf.byteLength).toBeGreaterThan(1000);
    const vsBuf = await renderDuelVsCard({
      posSlot: match.slots[1]!,
      facSlot: match.slots[4]!,
      zone: 'MIDFIELD',
      minute: 12,
      design: 'modern',
      vsCoverUrl: null,
    });
    expect(vsBuf.byteLength).toBeGreaterThan(1000);
    const sbBuf = await buildLivescorePayloadAsync(match, undefined, null);
    expect(sbBuf.files[0]?.name).toBe('scoreboard.webp');
    sqliteClose(store);
  });

  it('enforces permissions and handles /image list, view, set, reset', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const owners = new Set(['owner1']);

    const nonAdminSet = createFakeImageInteraction({ sub: 'set', userId: 'u99', slot: 'stadium_venue', url: 'https://cdn.example.com/a.png' });
    await handleImageCommand(nonAdminSet as never, store, owners);
    expect(String(nonAdminSet.getLastReply())).toContain('Only the Bot Owner or delegated Bot Admins');

    const badUrl = createFakeImageInteraction({ sub: 'set', userId: 'owner1', slot: 'stadium_venue', url: 'not-a-url' });
    await handleImageCommand(badUrl as never, store, owners);
    expect(String(badUrl.getLastReply())).toContain('Provide a valid `url`');

    const listReq = createFakeImageInteraction({ sub: 'list', userId: 'u99' });
    await handleImageCommand(listReq as never, store, owners);
    const listJson = (listReq.getLastReply() as { embeds: Array<{ toJSON(): { title?: string; description?: string } }> }).embeds[0]!.toJSON();
    expect(listJson.title).toContain(`0/${BOT_IMAGE_SPECS.length} Custom`);
    expect(listJson.description).toContain('classic_lobby');
    expect(listJson.description).toContain('stadium_bernabeu');
    expect(listJson.description).toContain('scoreboard_cover');
    expect(listJson.description).toContain('goal_cover');
    expect(listJson.description).toContain('fulltime_cover');
    expect(listJson.description).toContain('legacy_scoreboard_cover');
    expect(listJson.description).toContain('halftime_cover');
    expect(listJson.description).toContain('badges_cover');
    expect(listJson.description).toContain('default_profile_banner');
    expect(listJson.description).toContain('forfeit');

    await store.setImage('g1', 'scoreboard_cover', 'https://cdn.example.com/sb-mod.png', 'owner1');
    await store.setImage('g1', 'legacy_scoreboard_cover', 'https://cdn.example.com/sb-leg.png', 'owner1');
    await store.setImage('g1', 'halftime_cover', 'https://cdn.example.com/ht.png', 'owner1');
    expect(await getScoreboardCoverUrl(store, { guildId: 'g1', status: 'IN_PROGRESS', design: 'modern' })).toBe('https://cdn.example.com/sb-mod.png');
    expect(await getScoreboardCoverUrl(store, { guildId: 'g1', status: 'IN_PROGRESS', design: 'legacy' })).toBe('https://cdn.example.com/sb-leg.png');
    expect(await getScoreboardCoverUrl(store, { guildId: 'g1', status: 'HALFTIME', design: 'legacy' })).toBe('https://cdn.example.com/ht.png');

    const viewReq = createFakeImageInteraction({ sub: 'view', userId: 'u99', slot: 'forfeit' });
    await handleImageCommand(viewReq as never, store, owners);
    const viewReply = viewReq.getLastReply() as { files: Array<{ name: string }> };
    expect(viewReply.files[0]?.name).toBe('forfeit.png');

    const setReq = createFakeImageInteraction({
      sub: 'set',
      userId: 'owner1',
      slot: 'forfeit',
      attachment: { url: 'https://cdn.example.com/forfeit-new.png', width: 800, height: 450 },
    });
    await handleImageCommand(setReq as never, store, owners);
    expect(await store.getImage('g1', 'forfeit')).toBe('https://cdn.example.com/forfeit-new.png');

    const resetReq = createFakeImageInteraction({ sub: 'reset', userId: 'owner1', slot: 'forfeit' });
    await handleImageCommand(resetReq as never, store, owners);
    expect(String(resetReq.getLastReply())).toContain('Reverted');
    expect(await store.getImage('g1', 'forfeit')).toBeNull();
    store.close();
  });
});

function sqliteClose(s: SqliteMatchStore) {
  s.close();
}
