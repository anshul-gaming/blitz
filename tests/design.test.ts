import type { ChatInputCommandInteraction, Client } from 'discord.js';
import pino from 'pino';
import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { getSlashCommandJson } from '../src/discord/commands.js';
import { buildActivePhasePromptAsync, buildTurnOutcomePayload } from '../src/discord/duelEmbeds.js';
import { buildLobbyEmbed } from '../src/discord/lobbyEmbeds.js';
import { MatchController } from '../src/discord/matchController.js';
import { buildFulltimeReportPayload } from '../src/discord/matchReport.js';
import { buildKickoffGraphicPayload, buildVenueMatchPayload } from '../src/discord/matchPreGameEmbeds.js';
import { buildProfileDisplayPayload } from '../src/discord/profileEmbeds.js';
import { buildMatchPlayerReportEntries } from '../src/engine/matchStats.js';
import {
  chooseTossOption,
  performToss,
  startMatch,
  submitDuelChoice,
  submitKickoff,
  submitSaveAttempt,
  submitShotChoice,
  substitutePlayer,
} from '../src/engine/stateMachine.js';
import { resolveSafeDisplayName } from '../src/renderers/avatarCache.js';
import { GOAL_EMOJI } from '../src/engine/shopCatalog.js';
import { renderDuelVsCard } from '../src/renderers/duelCardCanvas.js';
import { renderStadiumKickoffCard } from '../src/renderers/kickoffCardCanvas.js';
import { renderLegacyScoreboardWebp } from '../src/renderers/legacyScoreboardCanvas.js';
import { renderModernMatchReportCard } from '../src/renderers/modernReportCanvas.js';
import { renderLegacyRatingBox, renderModernProfileCard } from '../src/renderers/profileCardCanvas.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { createFullMatch, makeUser } from './helpers.js';

const TEST_CONFIG: AppConfig = {
  DISCORD_TOKEN: 'test-token',
  DISCORD_CLIENT_ID: 'app1',
  DISCORD_GUILD_ID: 'g1',
  DATABASE_URL: '',
  PG_SSL_REJECT_UNAUTHORIZED: false,
  SQLITE_PATH: ':memory:',
  BOT_OWNER_ID: 'host1',
  TURN_TIMEOUT_SECONDS: 60,
  HALFTIME_SECONDS: 120,
  LOG_LEVEL: 'silent',
};

function isWebp(buf: Buffer): boolean {
  return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
}

function makeFakeController(store: SqliteMatchStore) {
  const fakeClient = {
    user: { displayAvatarURL: () => 'https://cdn.discordapp.com/bot.png' },
    channels: { cache: new Map(), fetch: async () => null },
    application: null,
  } as unknown as Client;
  return new MatchController(fakeClient, store, TEST_CONFIG, pino({ level: 'silent' }));
}

function makeCommand(params: {
  channelId: string;
  userId: string;
  commandName: string;
  strings?: Record<string, string | null>;
}) {
  const edits: unknown[] = [];
  const interaction = {
    guildId: 'g1',
    channelId: params.channelId,
    commandName: params.commandName,
    deferred: false,
    replied: false,
    user: {
      id: params.userId,
      username: `user_${params.userId}`,
      displayName: `Player ${params.userId}`,
      globalName: null,
      displayAvatarURL: () => 'https://cdn.discordapp.com/avatar.png',
    },
    options: {
      getString: (key: string) => params.strings?.[key] ?? null,
      getInteger: () => 1,
      getUser: () => null,
    },
    deferReply: vi.fn(async () => {
      interaction.deferred = true;
    }),
    editReply: vi.fn(async (payload: unknown) => {
      edits.push(payload);
      return { id: `msg-${params.channelId}` };
    }),
    deleteReply: vi.fn(async () => {}),
    followUp: vi.fn(async () => ({ id: 'fu-1' })),
    reply: vi.fn(async () => {}),
  };
  return { interaction: interaction as unknown as ChatInputCommandInteraction, edits };
}

describe('Visual Designs (/design), Legacy & Modern Renderers, and Room Snapshots', () => {
  it('keeps room creation in unified Blitz Football mode while /design toggles /profile themes', async () => {
    const names = getSlashCommandJson().map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining(['design', 'lineup', 'tprofile']));

    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const controller = makeFakeController(store);

    const defProf = await store.getProfile('g1', 'u1');
    expect(defProf.matchDesign).toBe('legacy');
    expect(defProf.profileDesign).toBe('legacy');

    // Updating another field on a fresh user also preserves Legacy default
    await store.setProfileField('g1', 'u2', 'bio', 'Striker');
    expect((await store.getProfile('g1', 'u2')).profileDesign).toBe('legacy');

    // Host switches /design profile:modern -> updates profileDesign only; rooms stay unified modern
    const d1 = makeCommand({
      channelId: 'ch-1',
      userId: 'u1',
      commandName: 'design',
      strings: { profile: 'modern' },
    });
    await controller.handleSlashCommand(d1.interaction);
    const updated = await store.getProfile('g1', 'u1');
    expect(updated.profileDesign).toBe('modern');

    const ng = makeCommand({ channelId: 'ch-1', userId: 'u1', commandName: 'create', strings: { mode: 'Classic' } });
    await controller.handleSlashCommand(ng.interaction);
    const match = controller.matches.get('ch-1')!;
    expect(match.design).toBe('modern');
    expect(buildLobbyEmbed(match).toJSON().color).toBe(0x2563eb);

    const d2 = makeCommand({
      channelId: 'ch-1',
      userId: 'u1',
      commandName: 'design',
      strings: { profile: 'legacy' },
    });
    await controller.handleSlashCommand(d2.interaction);
    expect((await store.getProfile('g1', 'u1')).profileDesign).toBe('legacy');

    await store.close();
  });

  it('renders valid Legacy & Modern canvases, duel outcomes, profiles, and fulltime timelines', async () => {
    const match = createFullMatch('u1');
    match.design = 'legacy';
    performToss(match, 'u1', () => 0.1);
    chooseTossOption(match, 'u1', 'CENTRE');
    startMatch(match, 'u1');

    expect(isWebp(renderLegacyScoreboardWebp(match, 'LIVE'))).toBe(true);
    expect(isWebp(renderLegacyScoreboardWebp(match, 'FULLTIME'))).toBe(true);

    const duelPromptLegacy = await buildActivePhasePromptAsync(match, 999999);
    // Start is KICKOFF -> let's pass to MID to enter DUEL
    submitKickoff(match, 'u1', 'PASS_TO_MID');
    expect(duelPromptLegacy).not.toBeNull();

    const activeDuel = await buildActivePhasePromptAsync(match, 999999);
    expect(activeDuel?.files?.some((f) => f.name === 'duel_vs.webp')).toBe(true);
    expect(activeDuel?.embeds[0]?.toJSON().image?.url).toBe('attachment://duel_vs.webp');
    expect(activeDuel?.embeds[0]?.toJSON().author?.name).toContain('Zone');

    const vsLegacy = await renderDuelVsCard({
      posSlot: match.slots[2]!,
      facSlot: match.slots[5]!,
      zone: 'MIDFIELD',
      minute: 8,
      design: 'legacy',
    });
    const vsModern = await renderDuelVsCard({
      posSlot: match.slots[2]!,
      facSlot: match.slots[5]!,
      zone: 'MIDFIELD',
      minute: 8,
      design: 'modern',
    });
    expect(isWebp(vsLegacy)).toBe(true);
    expect(isWebp(vsModern)).toBe(true);

    submitDuelChoice(match, 'u2', 'POSSESSION', 'PASS_TO_ATK');
    const outcomeRes = submitDuelChoice(match, 'u5', 'FACING', 'DRIBBLE');
    const legacyOutcome = buildTurnOutcomePayload(match, outcomeRes, null);
    expect(legacyOutcome.content).toContain("`5'`");
    expect(legacyOutcome.embeds?.[0]).toBeDefined();

    // Goal + Sub populate match timeline
    submitDuelChoice(match, 'u1', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(match, 'u6', 'FACING', 'LONG_SHOT');
    submitShotChoice(match, 'u1', 'Top Right');
    submitSaveAttempt(match, 'u6', 'Centre');
    submitSaveAttempt(match, 'u6', 'Bottom Left');
    submitSaveAttempt(match, 'u6', 'Chip');
    substitutePlayer(match, 'u1', 'DEF', makeUser('u7'));
    match.status = 'FINISHED';
    match.finishedAt = Date.UTC(2026, 11, 26, 17, 0, 0);

    const legacyReport = await buildFulltimeReportPayload(match);
    expect(legacyReport.embeds).toHaveLength(1);
    expect(legacyReport.embeds[0]!.toJSON().description).toContain('MOTM:');
    expect(legacyReport.files.some((f) => f.name === 'scoreboard.webp')).toBe(true);

    match.design = 'modern';
    const modernReport = await buildFulltimeReportPayload(match);
    expect(modernReport.files.some((f) => f.name === 'scoreboard.webp')).toBe(true);

    const entries = buildMatchPlayerReportEntries(match);
    expect(isWebp(await renderModernMatchReportCard(match, entries))).toBe(true);
    expect(renderLegacyRatingBox(8.7).subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const prof = await store.getProfile('g1', 'u1');
    const emptyRow = {
      userId: 'u1', guildId: 'g1', username: 'u1', matchesPlayed: 0, wins: 0, draws: 0, losses: 0,
      goals: 0, assists: 0, shotsTaken: 0, successfulDribbles: 0, passesCompleted: 0, possessionWon: 0, possessionLost: 0,
      saves: 0, interceptions: 0, tacklesWon: 0, foulsCommitted: 0, foulsEarned: 0, impactPoints: 0, mvps: 0,
      penaltiesWon: 0, penaltiesLost: 0, penaltyGoals: 0, penaltySaves: 0,
      tournamentMatches: 0, tournamentGoals: 0, tournamentAssists: 0, tournamentSaves: 0,
    };
    const modernProfilePayload = await buildProfileDisplayPayload({
      guildId: 'g1', userId: 'u1', username: 'u1', discordAvatarUrl: 'https://invalid.local/a.png',
      stats: null, profile: { ...prof, profileDesign: 'modern' },
    });
    expect(modernProfilePayload.files.some((f) => f.name === 'profile_card.webp')).toBe(true);
    expect(modernProfilePayload.embeds).toHaveLength(1);
    expect(modernProfilePayload.embeds[0]!.toJSON().color).toBe(0x2563eb);
    expect(modernProfilePayload.embeds[0]!.toJSON().image?.url).toBe('attachment://profile_card.webp');
    expect(isWebp(await renderModernProfileCard({ username: 'u1', avatarSrc: null, bannerSrc: null, rankLabel: '**Rookie**', stats: emptyRow }))).toBe(true);

    const legacyProfilePayload = await buildProfileDisplayPayload({
      guildId: 'g1',
      userId: 'u1',
      username: 'u1',
      discordAvatarUrl: 'https://cdn.discordapp.com/default.png',
      stats: null,
      profile: { ...prof, profileDesign: 'legacy' },
    });
    expect(legacyProfilePayload.embeds[0].toJSON().color).toBe(0x2563eb);
    await store.close();
  });

  it('sanitizes special Unicode display names to username and renders non-overflowing kickoff cards', async () => {
    expect(resolveSafeDisplayName('LORD GOKU', 'lordgoku')).toBe('LORD GOKU');
    expect(resolveSafeDisplayName('★彡[Sʜɪᴠ]彡★ 🔥', 'shiv_07')).toBe('shiv_07');
    expect(resolveSafeDisplayName('〆ˢᵖᵃᵈᵉˢ', 'spades_xd')).toBe('spades_xd');

    const match = createFullMatch('m-ko-gfx');
    match.mode = 'Knockout';
    match.teams[1].name = 'ROYAL STRIKERS UNITED FC CHAMPIONSHIP';
    match.teams[2].name = 'NEON PHANTOMS ATHLETIC CLUB INTERNATIONAL';
    match.slots[1] = {
      userId: 'p1', username: 'lordgoku_ultra_long_handle',
      displayName: '♛ 𝕷𝕺𝕽𝕯 𝕲𝕺𝕶𝕺 ⚡', position: 'ATK', team: 1, slotNumber: 1, isBot: false,
    };
    match.slots[4] = {
      userId: 'p4', username: 'sanji_cook',
      displayName: 'SupercalifragilisticexpialidociousPlayer', position: 'ATK', team: 2, slotNumber: 4, isBot: false,
    };

    const koPng = await renderStadiumKickoffCard(match);
    expect(koPng.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect(koPng.length).toBeGreaterThan(150_000);

    for (const d of ['legacy', 'modern'] as const) {
      match.design = d;
      const venue = buildVenueMatchPayload(match);
      expect(venue?.embeds[0]?.toJSON().color).toBeLessThanOrEqual(0xffffff);
    }

    const payload = await buildKickoffGraphicPayload(match);
    expect(payload.files.some((f) => f.name === 'kickoff.png')).toBe(true);
    expect(payload.embeds[0]?.toJSON().image?.url).toBe('attachment://kickoff.png');

    match.mode = 'Classic';
    expect((await renderStadiumKickoffCard(match)).subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  });

  it('puts clean ticker outcomes inside GIF embed while keeping score/clock, defender guesses and misses separate', () => {
    const match = createFullMatch('m-outcome-fmt');
    match.design = 'modern';
    const out = buildTurnOutcomePayload(match, { ok: true, events: ['⚡ (8\') **u2** passes to ATK *(🛡️ u5 guessed **Dribble**)*'], gifEvent: 'pass_to_atk', actorUserId: 'u2', phaseChanged: true }, 'https://cdn.imgchest.com/files/8e3080ce245b.gif');
    expect(out.content).toContain("`0'`");
    expect(out.embeds?.[0]?.toJSON().author?.name).toContain('Pass to Attack');
    expect(out.embeds?.[0]?.toJSON().description).toContain('🛡️ u5: **Dribble**');
    expect(out.embeds?.[0]?.toJSON().description).toContain('⚡ (8\') **u2** passes to ATK');
    expect(out.embeds?.[0]?.toJSON().image?.url).toBe('https://cdn.imgchest.com/files/8e3080ce245b.gif');
    const noGuess = buildTurnOutcomePayload(match, { ok: true, events: ['🧱 (10\') **u5** intercepts!'], gifEvent: 'interception', actorUserId: 'u5', phaseChanged: true }, 'https://cdn.imgchest.com/files/6f5ac1f8096a.gif');
    expect(noGuess.embeds?.[0]?.toJSON().author?.name).toContain('Intercepted');
    expect(noGuess.embeds?.[0]?.toJSON().description).not.toContain('🛡️');
    expect(noGuess.embeds?.[0]?.toJSON().description).toContain('🧱 (10\') **u5** intercepts!');
    const missOut = buildTurnOutcomePayload(match, { ok: true, events: ['❌ **u4** missed **Ground Pass** — **MID** next!'], phaseChanged: false }, null);
    expect(missOut.embeds).toHaveLength(0);
    expect(missOut.content).toContain('❌ **u4** missed');
  });
});
