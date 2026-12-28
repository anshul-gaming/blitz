import { describe, expect, it } from 'vitest';
import { vi } from 'vitest';
import pino from 'pino';
import type { ButtonInteraction, Client, ModalSubmitInteraction } from 'discord.js';
import type { AppConfig } from '../src/config.js';
import { getSlashCommandJson } from '../src/discord/commands.js';
import { buildLineupEmbed, buildLineupOrLivescorePayload, buildLobbyEmbed } from '../src/discord/lobbyEmbeds.js';
import { MatchController } from '../src/discord/matchController.js';
import { buildMatchCreatedPayload } from '../src/discord/matchPreGameEmbeds.js';
import { buildFulltimeReportPayload } from '../src/discord/matchReport.js';
import { buildTournamentProfilePayload } from '../src/discord/profileEmbeds.js';
import { handleTournamentAutocomplete, handleTournamentCommand } from '../src/discord/tournamentCommands.js';
import {
  chooseTossOption,
  createMatch,
  isOfficialTournamentMatch,
  isTournamentMatch,
  joinMatch,
  performToss,
  startMatch,
  submitDuelChoice,
  submitKickoff,
  submitSaveAttempt,
  submitShotChoice,
} from '../src/engine/stateMachine.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { PostgresAdminStore } from '../src/storage/postgresAdminStore.js';
import { createFullMatch, makeUser } from './helpers.js';

describe('Tournament Stats, /tprofile & /lineup', () => {
  it('shows #mechanism vertical lineup view and supports Team 1 & Team 2 rename buttons/modals', async () => {
    const lobby = createMatch({ id: 'm1', guildId: 'g1', channelId: 'c1', hostId: 'u1', mode: 'Tournament' });
    joinMatch(lobby, makeUser('u1'));
    const partial = buildLineupEmbed(lobby).toJSON();
    expect(partial.title).toContain('Tournament (1/6)');
    expect(partial.description).toContain('# Team 1 Lineup');
    expect(partial.description).toContain('*Waiting for player*');
    expect(partial.description).toContain('## TOURNAMENT 🏆');
    expect(partial.description).toContain('# → ⏱️ Pre Match');

    const full = createFullMatch('u1');
    full.mode = 'Tournament';
    const fullEmbed = buildLineupEmbed(full).toJSON();
    expect(fullEmbed.title).toContain('Current Lineup');
    expect(fullEmbed.description).toContain('Mode: **Tournament**');
    expect(fullEmbed.description).toContain('🧢 👑');

    // Rename Team 1 & Team 2 via controller modal + permissions
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const cfg: AppConfig = {
      DISCORD_TOKEN: 't', DISCORD_CLIENT_ID: 'a', DISCORD_GUILD_ID: 'g1',
      DATABASE_URL: '', PG_SSL_REJECT_UNAUTHORIZED: false, SQLITE_PATH: ':memory:',
      BOT_OWNER_ID: 'u1', TURN_TIMEOUT_SECONDS: 60, HALFTIME_SECONDS: 120, LOG_LEVEL: 'silent',
    };
    const sent: unknown[] = [];
    const client = {
      channels: { cache: new Map(), fetch: async () => ({ isTextBased: () => true, send: async (p: unknown) => sent.push(p) }) },
      application: null,
    } as unknown as Client;
    const ctrl = new MatchController(client, store, cfg, pino({ level: 'silent' }));
    ctrl.matches.set('c1', full);

    const denyBtn = {
      customId: `blitz:${full.id}:rename_team:2`,
      channelId: 'c1',
      user: { id: 'u2' },
      reply: vi.fn(async () => {}),
    } as unknown as ButtonInteraction;
    await ctrl.handleButton(denyBtn);
    expect(denyBtn.reply).toHaveBeenCalled();

    const okBtn = {
      customId: `blitz:${full.id}:rename_team:2`,
      channelId: 'c1',
      user: { id: 'u4' }, // Team 2 captain
      showModal: vi.fn(async () => {}),
    } as unknown as ButtonInteraction;
    await ctrl.handleButton(okBtn);
    expect(okBtn.showModal).toHaveBeenCalled();

    const modal = {
      customId: `blitz_modal:${full.id}:rename_team:2`,
      channelId: 'c1',
      user: { id: 'u4' },
      fields: { getTextInputValue: () => 'Real Madrid' },
      deferReply: vi.fn(async () => {}),
      editReply: vi.fn(async () => {}),
    } as unknown as ModalSubmitInteraction;
    await ctrl.handleModalSubmit(modal);
    expect(full.teams[2].name).toBe('Real Madrid');

    const refreshed = buildLineupOrLivescorePayload(full);
    expect(refreshed.embeds[0]!.toJSON().description).toContain('# Real Madrid Lineup');
    expect(refreshed.embeds[0]!.toJSON().description).toContain('## Real Madrid - 0');
    await store.close();
  });

  it('tracks Tournament Goals, Assists & Saves in matches and admin adjustments', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const match = createFullMatch('u1');
    match.mode = 'Tournament';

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

    const u1Stats = await store.getPlayerStats('g1', 'u1');
    const u2Stats = await store.getPlayerStats('g1', 'u2');
    expect(u1Stats?.tournamentGoals).toBe(1);
    expect(u1Stats?.tournamentMatches).toBe(1);
    expect(u2Stats?.tournamentAssists).toBe(1);

    await store.adjustTournamentStats('g1', 'u6', 'u6', { goals: 0, assists: 0, saves: 3, matches: 1 });
    const u6Stats = await store.getPlayerStats('g1', 'u6');
    expect(u6Stats?.tournamentSaves).toBe(3);

    const prof = await store.getProfile('g1', 'u1');
    const tp = buildTournamentProfilePayload({
      guildId: 'g1',
      userId: 'u1',
      username: 'u1',
      discordAvatarUrl: 'https://cdn.discordapp.com/default.png',
      stats: u1Stats,
      profile: prof,
    });
    expect(tp.embeds[0].toJSON().title).toContain('Tournament Profile');
    expect(tp.embeds[0].toJSON().fields?.find((f) => f.name.includes('Goals'))?.value).toBe('**1**');

    const topTourney = await store.getLeaderboard('g1', 'tournament_goals', 5);
    expect(topTourney[0]?.userId).toBe('u1');
    await store.close();
  });

  it('supports /tournament add/remove/list and prompts Host to pick Casual Match vs Tournament Name after /create', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const owners = new Set(['owner1']);
    expect(getSlashCommandJson().some((c) => c.name === 'tournament')).toBe(true);

    const makeCmd = (sub: string, userId: string, name?: string) => {
      let reply: unknown = null;
      return {
        commandName: 'tournament',
        guildId: 'g1',
        user: { id: userId },
        options: { getSubcommand: () => sub, getString: () => name ?? null },
        deferReply: async () => {},
        editReply: async (p: unknown) => { reply = p; },
        getReply: () => reply,
      };
    };

    // Non-owner denied
    const nonOwnerAdd = makeCmd('add', 'u2', 'Blitz UCL');
    await handleTournamentCommand(nonOwnerAdd as never, store, owners);
    expect(String(nonOwnerAdd.getReply())).toContain('Bot Owner');

    // Owner feeds tournament names
    await handleTournamentCommand(makeCmd('add', 'owner1', 'Blitz UCL') as never, store, owners);
    await handleTournamentCommand(makeCmd('add', 'owner1', 'World Series') as never, store, owners);
    expect(await store.listTournaments('g1')).toEqual(['Blitz UCL', 'World Series']);

    let ac: Array<{ value: string }> = [];
    await handleTournamentAutocomplete({ guildId: 'g1', options: { getFocused: () => ({ value: 'ucl' }) }, respond: async (v: Array<{ value: string }>) => { ac = v; } } as never, store);
    expect(ac.map((x) => x.value)).toEqual(['Blitz UCL']);

    const cfg: AppConfig = {
      DISCORD_TOKEN: 't', DISCORD_CLIENT_ID: 'a', DISCORD_GUILD_ID: 'g1',
      DATABASE_URL: '', PG_SSL_REJECT_UNAUTHORIZED: false, SQLITE_PATH: ':memory:',
      BOT_OWNER_ID: 'owner1', TURN_TIMEOUT_SECONDS: 60, HALFTIME_SECONDS: 120, LOG_LEVEL: 'silent',
    };
    const client = { channels: { cache: new Map(), fetch: async () => null }, application: null, user: { displayAvatarURL: () => '' } } as unknown as Client;
    const ctrl = new MatchController(client, store, cfg, pino({ level: 'silent' }));

    // /create type:Tournament creates pending prompt with Select Tournament dropdown + Casual Match button
    let createdPayload: { embeds: Array<{ toJSON(): { description?: string } }>; components: Array<{ toJSON(): { components: Array<{ custom_id?: string; options?: Array<{ value: string }> }> } }> } | null = null;
    const createReq = {
      guildId: 'g1', channelId: 'ch_t', commandName: 'create', deferred: false, replied: false,
      user: { id: 'host1', username: 'host1', displayName: 'Host1', globalName: null, displayAvatarURL: () => '' },
      options: { getString: (k: string) => (k === 'mode' ? 'Classic' : k === 'type' ? 'Tournament' : null), getInteger: () => null, getUser: () => null },
      deferReply: async () => { createReq.deferred = true; }, deleteReply: async () => {}, followUp: async () => {},
      editReply: async (p: unknown) => { createdPayload = p as typeof createdPayload; return { id: 'msg1' }; },
      reply: async () => ({ id: 'msg1' }),
    };
    await ctrl.handleSlashCommand(createReq as never);

    const m = ctrl.matches.get('ch_t')!;
    expect(m.tournamentKind).toBe('pending');
    expect(createdPayload?.components).toHaveLength(2);
    expect(createdPayload?.components[0]?.toJSON().components[0]?.options?.map((o) => o.value)).toEqual(['Blitz UCL', 'World Series']);
    expect(createdPayload?.components[1]?.toJSON().components[0]?.custom_id).toContain(':tourn_casual');

    // Fill lobby; /toss blocked until Host picks Casual Match or Tournament Name
    for (let i = 2; i <= 6; i++) joinMatch(m, makeUser(`u${i}`));
    expect(performToss(m, 'host1').ok).toBe(false);

    // Selecting Official Tournament Name unlocks match & tags banners + /tprofile
    let updatedCreated: { embeds: Array<{ toJSON(): { description?: string } }>; components: unknown[] } | null = null;
    await ctrl.handleSelectMenu({
      customId: `blitz:${m.id}:tourn_pick`, channelId: 'ch_t', user: { id: 'host1' },
      values: ['Blitz UCL'], deferred: false, replied: false, client,
      deferUpdate: async () => {}, editReply: async (p: unknown) => { updatedCreated = p as typeof updatedCreated; }, followUp: async () => {},
    } as never);
    expect(m.tournamentKind).toBe('official');
    expect(m.tournamentName).toBe('Blitz UCL');
    expect(isTournamentMatch(m)).toBe(true);
    expect(isOfficialTournamentMatch(m)).toBe(true);
    expect(updatedCreated?.components).toEqual([]);
    expect(updatedCreated?.embeds[0]?.toJSON().description).toContain('Blitz UCL');
    expect(buildLobbyEmbed(m).toJSON().description).toContain('BLITZ UCL');
    expect(buildMatchCreatedPayload(m).embeds[0]?.toJSON().description).toContain('Blitz UCL');

    performToss(m, 'host1', () => 0.1);
    chooseTossOption(m, 'host1', 'CENTRE');
    startMatch(m, 'host1');
    submitKickoff(m, 'host1', 'PASS_TO_MID');
    submitDuelChoice(m, 'u2', 'POSSESSION', 'PASS_TO_ATK');
    submitDuelChoice(m, 'u5', 'FACING', 'DRIBBLE');
    submitDuelChoice(m, 'host1', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m, 'u6', 'FACING', 'LONG_SHOT');
    submitShotChoice(m, 'host1', 'Top Right');
    submitSaveAttempt(m, 'u6', 'Centre');
    submitSaveAttempt(m, 'u6', 'Bottom Left');
    submitSaveAttempt(m, 'u6', 'Chip');
    m.status = 'FINISHED';
    m.finishedAt = Date.now();
    const report = await buildFulltimeReportPayload(m);
    expect(report.embeds[0]?.toJSON().title).toContain('Blitz UCL');
    await store.recordCompletedMatch(m);
    expect((await store.getPlayerStats('g1', 'host1'))?.tournamentGoals).toBe(1);

    // Selecting Casual Match keeps shots hidden (isTournamentMatch=true) WITHOUT /tprofile stats (isOfficialTournamentMatch=false)
    const casualM = createMatch({ id: 'cas1', guildId: 'g1', channelId: 'ch_c', hostId: 'host2', mode: 'Classic', matchType: 'Tournament', tournamentKind: 'pending' });
    joinMatch(casualM, makeUser('host2'));
    ctrl.matches.set('ch_c', casualM);
    await ctrl.handleButton({
      customId: `blitz:${casualM.id}:tourn_casual`, channelId: 'ch_c', user: { id: 'host2' },
      deferred: false, replied: false, client,
      deferUpdate: async () => {}, editReply: async () => {}, followUp: async () => {},
    } as never);
    expect(casualM.tournamentKind).toBe('casual');
    expect(isTournamentMatch(casualM)).toBe(true);
    expect(isOfficialTournamentMatch(casualM)).toBe(false);
    for (let i = 2; i <= 6; i++) joinMatch(casualM, makeUser(`cu${i}`));
    casualM.stats.host2!.goals = 2;
    casualM.status = 'FINISHED';
    casualM.finishedAt = Date.now();
    await store.recordCompletedMatch(casualM);
    expect((await store.getPlayerStats('g1', 'host2'))?.tournamentGoals).toBe(0);
    expect((await store.getPlayerStats('g1', 'host2'))?.goals).toBe(2);

    // PostgresAdminStore caching for tournaments
    const tRows = new Map<string, { name_key: string; name: string }>();
    const pgAdmin = new PostgresAdminStore({
      query: async (sql: string, params: unknown[]) => {
        if (sql.startsWith('SELECT name_key, name')) return { rows: [...tRows.values()] };
        if (sql.startsWith('INSERT INTO server_tournaments')) { tRows.set(String(params[1]), { name_key: String(params[1]), name: String(params[2]) }); return { rows: [] }; }
        if (sql.startsWith('DELETE FROM server_tournaments')) { const ex = tRows.delete(String(params[1])); return { rows: ex ? [{ name_key: params[1] }] : [] }; }
        return { rows: [] };
      },
    } as never);
    expect((await pgAdmin.addTournament('g1', 'Super Cup', 'owner1')).ok).toBe(true);
    expect(await pgAdmin.listTournaments('g1')).toEqual(['Super Cup']);
    expect(await pgAdmin.removeTournament('g1', 'super cup')).toBe(true);
    expect(await pgAdmin.listTournaments('g1')).toEqual([]);

    await store.close();
  });
});
