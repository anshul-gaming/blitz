import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSlashCommandJson } from '../src/discord/commands.js';
import { resolveGifEventChoice } from '../src/discord/adminCommands.js';
import { attachGifToPayload, normalizeMediaGifUrl, resolveDirectGifUrl } from '../src/discord/gifHelper.js';
import { getPendingTurnUserIds } from '../src/discord/matchTimers.js';
import { resolveGif, type ControllerContext } from '../src/discord/interactionHandlers.js';
import { GIF_EVENT_CHOICES, GIF_EVENT_GROUPS } from '../src/engine/constants.js';
import { DEFAULT_GIF_URLS, seedMissingDefaultGifs } from '../src/engine/defaultGifs.js';
import {
  chooseTossOption,
  forceResolveDuelTimeout,
  performToss,
  pickSetPiecePlayer,
  startMatch,
  submitDuelChoice,
  submitKickoff,
  submitSaveAttempt,
  submitShotChoice,
} from '../src/engine/stateMachine.js';
import { renderScoreboardPng } from '../src/renderers/scoreboardCanvas.js';
import { PostgresMatchStore, SqliteMatchStore, buildPgPoolConfig } from '../src/storage/matchStore.js';
import { createFullMatch } from './helpers.js';

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

describe('Canvas Scoreboard, Slash Commands, GIFs, Storage & 300-Line Rule', () => {
  it('enforces <= 300 lines on every TypeScript source and test file', () => {
    const root = path.resolve(process.cwd());
    const files = [...collectTsFiles(path.join(root, 'src')), ...collectTsFiles(path.join(root, 'tests'))];
    for (const file of files) {
      const lineCount = fs.readFileSync(file, 'utf8').split(/\r?\n/).length;
      expect(lineCount, `${path.relative(root, file)} exceeded 300 lines (${lineCount})`).toBeLessThanOrEqual(300);
    }
  });

  it('renders a valid PNG scoreboard image buffer', () => {
    const match = createFullMatch('u1');
    match.teams[1].name = 'World Champions';
    match.teams[2].name = 'Most Wanted';
    match.teams[1].score = 2;
    match.teams[2].score = 1;
    match.status = 'IN_PROGRESS';
    match.turn = 10;

    const buf = renderScoreboardPng(match);
    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf.length).toBeGreaterThan(10_000);
    expect(buf.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  });

  it('registers all required slash commands including /gif and /botadmin', () => {
    const names = getSlashCommandJson().map((c) => c.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'create', 'join', 'leave', 'livescore', 'swap', 'cc', 'ch', 'ctn', 'sub',
        'yeet', 'toss', 'start', 'stats', 'leaderboard', 'gif', 'botadmin', 'help', 'cd', 'vote', 'voteadmin', 'econadmin', 'reminders',
      ]),
    );
    expect(resolveGifEventChoice('possession forfeited (def) (possession_forfeited_def)')?.value).toBe('possession_forfeited_def');
    expect(resolveGifEventChoice('Possession Forfeited (ATK) (possession_forfeited_atk)')?.value).toBe('possession_forfeited_atk');
    expect(resolveGifEventChoice('possession forfeited def')?.value).toBe('possession_forfeited_def');
  });

  it('persists active matches, stats, GIFs, and delegated Bot Admins in SQLite', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const match = createFullMatch('u1');
    await store.saveActiveMatch(match);
    expect((await store.loadAllActiveMatches()).length).toBe(1);

    performToss(match, 'u1', () => 0.1);
    chooseTossOption(match, 'u1', 'CENTRE');
    startMatch(match, 'u1');
    submitKickoff(match, 'u1', 'PASS_TO_MID');
    submitDuelChoice(match, 'u2', 'POSSESSION', 'PASS_TO_ATK');
    submitDuelChoice(match, 'u5', 'FACING', 'DRIBBLE');
    submitDuelChoice(match, 'u1', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(match, 'u6', 'FACING', 'LONG_SHOT');
    submitShotChoice(match, 'u1', 'Top Right');
    submitSaveAttempt(match, 'u6', 'Centre');
    submitSaveAttempt(match, 'u6', 'Bottom Left');
    submitSaveAttempt(match, 'u6', 'Chip');
    match.status = 'FINISHED';
    match.finishedAt = Date.now();
    await store.recordCompletedMatch(match);

    expect((await store.getPlayerStats('g1', 'u1'))?.goals).toBe(1);
    expect((await store.getPlayerStats('g1', 'u2'))?.assists).toBe(1);

    // Casual matches with practice bots do not credit career stats or pollute player_career_stats
    const botMatch = createFullMatch('u1');
    botMatch.id = 'bot_m2';
    botMatch.slots[4] = { slot: 4, team: 2, position: 'ATK', userId: 'bot_99999_1', username: 'Bot_99999', displayName: 'Bot_99999', warningCard: false, wasSubbedIn: false };
    botMatch.stats.bot_99999_1 = { ...botMatch.stats.u2!, userId: 'bot_99999_1', username: 'Bot_99999', goals: 4 };
    botMatch.stats.u1!.goals = 5;
    botMatch.status = 'FINISHED';
    await store.recordCompletedMatch(botMatch);
    expect(await store.getPlayerStats('g1', 'bot_99999_1')).toBeNull();
    expect((await store.getPlayerStats('g1', 'u1'))?.goals).toBe(1);

    // GIF & BotAdmin storage
    await store.setGif('g1', 'goal', 'https://media.tenor.com/goal.gif', 'u1');
    expect(await store.getGif('g1', 'goal')).toBe('https://media.tenor.com/goal.gif');
    expect((await store.listGifs('g1')).goal).toBe('https://media.tenor.com/goal.gif');
    expect(await store.deleteGif('g1', 'goal')).toBe(true);
    expect(await store.getGif('g1', 'goal')).toBeNull();

    await store.addBotAdmin('g1', 'u2', 'u1');
    expect(await store.isBotAdmin('g1', 'u2')).toBe(true);
    expect(await store.listBotAdmins('g1')).toEqual(['u2']);
    expect(await store.removeBotAdmin('g1', 'u2')).toBe(true);
    expect(await store.isBotAdmin('g1', 'u2')).toBe(false);

    // GIF attachment helper (normalizes media1.tenor.com/m/... -> media.tenor.com/...)
    const withDirectGif = attachGifToPayload({ content: 'Goal!' }, 'https://media1.tenor.com/m/wIo3ymVJ2vgAAAAC/abc.gif');
    expect(withDirectGif.embeds?.length).toBe(1);
    expect((withDirectGif.embeds![0] as { toJSON(): { image?: { url: string } } }).toJSON().image?.url).toBe('https://media.tenor.com/wIo3ymVJ2vgAAAAC/abc.gif');
    const withPageGif = attachGifToPayload({ content: 'Goal!' }, 'https://tenor.com/view/goal-123');
    expect(withPageGif.content).toContain('https://tenor.com/view/goal-123');
    await store.close();
  });

  it('builds clean Aiven SSL pool config and runs PostgresMatchStore queries', async () => {
    const cfg = buildPgPoolConfig('postgres://user:pass@host.aivencloud.com:11816/defaultdb?sslmode=require', false);
    expect(cfg.connectionString).not.toContain('sslmode=');
    expect(cfg.ssl).toEqual({ rejectUnauthorized: false });
    expect(cfg.keepAlive).toBe(true);

    const calls: string[] = [];
    const mockClient = { query: async (sql: string) => (calls.push(sql), { rows: [] }), release: () => {} };
    const mockPool = { query: async (sql: string) => (calls.push(sql), { rows: [] }), connect: async () => mockClient, end: async () => {} };

    const pgStore = new PostgresMatchStore(mockPool as unknown as ConstructorParameters<typeof PostgresMatchStore>[0]);
    await pgStore.init();
    expect(calls[0]).toContain('bot_gifs');
    expect(calls[0]).toContain('bot_admins');
    await pgStore.close();
  });

  it('gives keep, steam_through, and every pass/shot/kickoff type separate GIF keys', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const fakeCtx = { store } as unknown as ControllerContext;

    await store.setGif('g1', 'keep', 'https://media.tenor.com/keep.gif', 'u1');
    await store.setGif('g1', 'steam_through', 'https://media.tenor.com/steam.gif', 'u1');
    await store.setGif('g1', 'pass', 'https://media.tenor.com/pass.gif', 'u1');
    await store.setGif('g1', 'pass_to_atk', 'https://media.tenor.com/pass-atk.gif', 'u1');
    await store.setGif('g1', 'pass_back', 'https://media.tenor.com/pass-back.gif', 'u1');

    expect(await resolveGif(fakeCtx, 'g1', 'keep')).toBe('https://media.tenor.com/keep.gif');
    expect(await resolveGif(fakeCtx, 'g1', 'steam_through')).toBe('https://media.tenor.com/steam.gif');
    expect(await resolveGif(fakeCtx, 'g1', 'pass_to_atk')).toBe('https://media.tenor.com/pass-atk.gif');
    expect(await resolveGif(fakeCtx, 'g1', 'pass_back')).toBe('https://media.tenor.com/pass-back.gif');
    // Unset specific pass gracefully falls back to generic pass until configured
    expect(await resolveGif(fakeCtx, 'g1', 'pass_to_mid')).toBe('https://media.tenor.com/pass.gif');

    // DEF keep -> Steam Through emits distinct gifEvents
    const match = createFullMatch('u1');
    performToss(match, 'u1', () => 0.1);
    chooseTossOption(match, 'u1', 'CENTRE');
    startMatch(match, 'u1');
    const ko = submitKickoff(match, 'u1', 'PASS_TO_DEF');
    expect(ko.gifEvent).toBe('kickoff_def');
    const keepRes = submitDuelChoice(match, 'u3', 'POSSESSION', 'KEEP');
    expect(keepRes.phaseChanged).toBe(false);
    const keepDone = submitDuelChoice(match, 'u4', 'FACING', 'DRIBBLE');
    expect(keepDone.gifEvent).toBe('keep');
    submitDuelChoice(match, 'u3', 'POSSESSION', 'STEAM_THROUGH');
    const steamDone = submitDuelChoice(match, 'u4', 'FACING', 'PASS_TO_MID');
    expect(steamDone.gifEvent).toBe('steam_through');

    const choiceValues = GIF_EVENT_CHOICES.map((c) => c.value);
    const groupValues = GIF_EVENT_GROUPS.flatMap((g) => g.keys);
    expect(GIF_EVENT_GROUPS.every((g) => g.keys.length <= 25)).toBe(true);
    expect(new Set(groupValues)).toEqual(new Set(choiceValues));
    expect(choiceValues).toEqual(
      expect.arrayContaining([
        'keep', 'steam_through', 'pass_to_atk', 'pass_to_mid', 'pass_to_def',
        'long_pass_to_atk', 'through_pass', 'through_pass_to_def', 'pass_back', 'kickoff_mid', 'kickoff_def',
        'dribble_shot_corner', 'long_shot_goal', 'timed_shot_goal',
        'kicking', 'free_kick_taken', 'free_kick_cross', 'free_kick_cross_cleared', 'free_kick_save', 'free_kick', 'free_kick_header_goal',
        'possession_forfeited_def', 'possession_forfeited_atk',
        'corner_crossed', 'corner_cleared', 'corner_header', 'corner_interception',
      ]),
    );
    for (const removed of ['shot', 'dribble_shot_save', 'dribble_shot', 'long_shot', 'timed_shot']) {
      expect(choiceValues).not.toContain(removed);
    }
    expect(resolveGifEventChoice('kicking')?.value).toBe('kicking');
    expect(resolveGifEventChoice('dribble_goal')?.value).toBe('goal');

    // Multi-hop fallback: through_pass_to_def -> through_pass -> pass; dribble_shot_corner -> corner_save -> save
    expect(await resolveGif(fakeCtx, 'g1', 'through_pass_to_def')).toBe('https://media.tenor.com/pass.gif');
    await store.setGif('g1', 'through_pass', 'https://klipy.com/gifs/toni-kroos-pass', 'u1');
    expect(await resolveGif(fakeCtx, 'g1', 'through_pass_to_def')).toBe('https://klipy.com/gifs/toni-kroos-pass');

    const urls = GIF_EVENT_CHOICES.map((c) => DEFAULT_GIF_URLS[c.value]);
    expect(urls.every((u) => u.startsWith('https://'))).toBe(true);
    expect(new Set(urls).size).toBe(GIF_EVENT_CHOICES.length);
    const added = await seedMissingDefaultGifs(store, 'g1', 'u1');
    expect(added).toBeGreaterThanOrEqual(30);
    expect(await store.getGif('g1', 'pass_to_atk')).toBe('https://media.tenor.com/pass-atk.gif');
    expect(await store.getGif('g1', 'corner_header')).toBe(DEFAULT_GIF_URLS.corner_header);

    // Dribble shot -> 3rd-try save emits dribble_shot_corner
    const m1 = createFullMatch('u1');
    performToss(m1, 'u1', () => 0.1);
    chooseTossOption(m1, 'u1', 'CENTRE');
    startMatch(m1, 'u1');
    submitKickoff(m1, 'u1', 'PASS_TO_MID');
    submitDuelChoice(m1, 'u2', 'POSSESSION', 'PASS_TO_ATK');
    submitDuelChoice(m1, 'u5', 'FACING', 'DRIBBLE');
    submitDuelChoice(m1, 'u1', 'POSSESSION', 'DRIBBLE');
    expect(submitDuelChoice(m1, 'u6', 'FACING', 'KEEP').gifEvent).toBe('dribble');
    expect(submitShotChoice(m1, 'u1', 'Chip').gifEvent).toBe('kicking');
    submitSaveAttempt(m1, 'u6', 'Centre');
    submitSaveAttempt(m1, 'u6', 'Top Right');
    expect(submitSaveAttempt(m1, 'u6', 'Chip').gifEvent).toBe('dribble_shot_corner');

    // Tenor/Discord proxy .mp4 links unwrap cleanly to direct .gif embeds without raw text URLs
    const unwrapped = normalizeMediaGifUrl(
      'https://images-ext-1.discordapp.net/external/abc123/https/media.tenor.com/mrj3Hc3mc7EAAAPo/bayernmunich-bayernmuenchen.mp4',
    );
    expect(unwrapped).toBe('https://media.tenor.com/mrj3Hc3mc7EAAAAC/bayernmunich-bayernmuenchen.gif');
    const attached = attachGifToPayload({ content: '⚡ Dribbles forward' }, unwrapped);
    expect(attached.content).toBe('⚡ Dribbles forward');
    expect(attached.embeds?.length).toBe(1);

    // resolveDirectGifUrl auto-extracts direct GIFs from Tenor & Imgur pages and normalizes media1
    const mockTenorFetch = (async () =>
      new Response('<meta name="twitter:image" content="https://media1.tenor.com/m/qG1AAAAM/x.gif"><meta property="og:image" content="https://media1.tenor.com/m/qG1AAAAd/kroos.gif">', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })) as unknown as typeof fetch;
    expect(await resolveDirectGifUrl('https://tenor.com/view/toni-kroos-pass-gif-123', mockTenorFetch)).toBe('https://media.tenor.com/qG1AAAAd/kroos.gif');
    const mockImgurFetch = (async () =>
      new Response('<meta property="og:image" content="https://i.imgur.com/LcfVzTM.gif?noredirect">', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })) as unknown as typeof fetch;
    expect(await resolveDirectGifUrl('https://imgur.com/LcfVzTM', mockImgurFetch)).toBe('https://i.imgur.com/LcfVzTM.gif');
    expect(await resolveDirectGifUrl('https://media1.tenor.com/m/abcAAAAC/x.gif')).toBe('https://media.tenor.com/abcAAAAC/x.gif');

    // 40s AFK pending user resolution pings only players who haven't acted yet
    m1.captainPick = null;
    m1.subPhase = 'DUEL';
    m1.duel = { kind: 'ATK_VS_DEF', possessingTeam: 1, possessionRole: 'ATK', facingRole: 'DEF', possessionChoice: 'DRIBBLE', facingChoice: null };
    expect(getPendingTurnUserIds(m1)).toEqual(['u6']);

    // Timeout forfeit emits possession_forfeited_def / possession_forfeited_atk
    m1.captainPick = null;
    m1.subPhase = 'DUEL';
    m1.duel = { kind: 'DEF_VS_ATK', possessingTeam: 2, possessionRole: 'DEF', facingRole: 'ATK', possessionChoice: null, facingChoice: 'DRIBBLE' };
    const toDef = forceResolveDuelTimeout(m1);
    expect(toDef.ok).toBe(true);
    expect(toDef.gifEvent).toBe('possession_forfeited_def');

    m1.subPhase = 'DUEL';
    m1.duel = { kind: 'ATK_VS_DEF', possessingTeam: 1, possessionRole: 'ATK', facingRole: 'DEF', possessionChoice: null, facingChoice: 'TACKLE' };
    const toAtk = forceResolveDuelTimeout(m1);
    expect(toAtk.ok).toBe(true);
    expect(toAtk.gifEvent).toBe('possession_forfeited_atk');

    m1.subPhase = 'DUEL';
    m1.duel = { kind: 'ATK_VS_DEF', possessingTeam: 1, possessionRole: 'ATK', facingRole: 'DEF', keepUpgrade: 'TIMED_SHOT', possessionChoice: null, facingChoice: null };
    submitDuelChoice(m1, 'u1', 'POSSESSION', 'TIMED_SHOT');
    expect(submitDuelChoice(m1, 'u6', 'FACING', 'DRIBBLE').gifEvent).toBeUndefined();
    expect(submitShotChoice(m1, 'u1', m1.shooting!.options[0]!).gifEvent).toBe('kicking');
    submitSaveAttempt(m1, 'u6', m1.saving!.options[1]!);
    submitSaveAttempt(m1, 'u6', m1.saving!.options[2]!);
    expect(submitSaveAttempt(m1, 'u6', m1.saving!.options[3]!).gifEvent).toBe('timed_shot_goal');

    m1.subPhase = 'SET_PIECE_CAPTAIN_PICK';
    m1.captainPick = { kind: 'PENALTY', team: 1, reason: 'Box foul' };
    expect(pickSetPiecePlayer(m1, 'u1', 'ATK').gifEvent).toBeUndefined();
    m1.subPhase = 'SET_PIECE_CAPTAIN_PICK';
    m1.captainPick = { kind: 'FREE_KICK', team: 1, reason: 'Foul' };
    expect(pickSetPiecePlayer(m1, 'u1', 'ATK').gifEvent).toBeUndefined();
    expect(submitShotChoice(m1, 'u1', 'Curve').gifEvent).toBe('free_kick_taken');
    submitSaveAttempt(m1, 'u6', 'Power');
    submitSaveAttempt(m1, 'u6', 'Knuckle');
    expect(submitSaveAttempt(m1, 'u6', 'Low Driven').gifEvent).toBe('free_kick');
    m1.subPhase = 'SAVING';
    m1.saving = { context: 'CORNER_HEADER', shootingTeam: 1, shooterRole: 'ATK', shooterSlot: 1, shooterUserId: 'u1', chosenShot: 'Power Header', options: ['Power Header', 'Diving Header'], attempt: 1, maxAttempts: 3, triedOptions: [], saverRole: 'DEF', saverSlot: 6, saverUserId: 'u6' };
    expect(submitSaveAttempt(m1, 'u6', 'Power Header').gifEvent).toBe('corner_cleared');
    await store.close();
  });
});
