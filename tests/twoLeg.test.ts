import type { AutocompleteInteraction, ChatInputCommandInteraction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { TOTAL_TURNS } from '../src/engine/constants.js';
import { handlePeriodCompletion } from '../src/engine/knockoutEngine.js';
import { chooseTossOption, createMatch, joinMatch, performToss, startMatch } from '../src/engine/stateMachine.js';
import { attachSecondLegTie, getAggregateScores } from '../src/engine/twoLegEngine.js';
import { buildMatchCreatedPayload } from '../src/discord/matchPreGameEmbeds.js';
import { buildFulltimeReportPayload } from '../src/discord/matchReport.js';
import { handleTwoLegAutocomplete, handleTwoLegCommand } from '../src/discord/twoLegCommands.js';
import type { ControllerContext } from '../src/discord/interactionHandlers.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { createFullMatch, makeUser } from './helpers.js';

function makeMockCtx(store: SqliteMatchStore): ControllerContext {
  return {
    matches: new Map(),
    store,
    config: {
      DISCORD_TOKEN: 'x',
      DATABASE_URL: undefined,
      PG_SSL_REJECT_UNAUTHORIZED: false,
      SQLITE_PATH: ':memory:',
      TURN_TIMEOUT_SECONDS: 45,
      HALFTIME_SECONDS: 120,
      SHOOTOUT_TIMEOUT_SECONDS: 30,
      BOT_OWNER_IDS: ['owner1'],
    },
    ownerIds: new Set(['owner1']),
    enqueue: async (_c, w) => w(),
    saveMatchState: async () => {},
    scheduleTimersForMatch: () => {},
    persistAndReschedule: async () => {},
    getSendableChannel: async () => null,
  };
}

describe('2-Legged Tournament Matches (/twoleg, Aggregate & Direct Penalties at 90m)', () => {
  it('goes straight to Penalty Shootout after 90m if aggregate is tied, and ends at 90m if aggregate has a winner', async () => {
    // Scenario A: Leg 1 was 2-1, Leg 2 ends 1-2 after 90m -> Agg 3-3 -> straight to Pens (skipping ET!)
    const mTied = createFullMatch('u1');
    mTied.teams[1].name = 'Real Madrid';
    mTied.teams[2].name = 'Bayern';
    attachSecondLegTie(mTied, {
      leg1MatchId: 'leg1a',
      leg1Team1Name: 'Real Madrid',
      leg1Team2Name: 'Bayern',
      leg1Team1Score: 2,
      leg1Team2Score: 1,
      tournamentName: 'Blitz CL',
    });
    expect(mTied.mode).toBe('Knockout');
    expect(mTied.matchType).toBe('Tournament');

    performToss(mTied, 'u1', () => 0.1);
    chooseTossOption(mTied, 'u1', 'CENTRE');
    startMatch(mTied, 'u1');

    mTied.turn = TOTAL_TURNS;
    mTied.teams[1].score = 1;
    mTied.teams[2].score = 2;
    expect(getAggregateScores(mTied)).toEqual({ 1: 3, 2: 3 });

    const resTied = handlePeriodCompletion(mTied, [], Date.now());
    expect(resTied.ok).toBe(true);
    expect(resTied.triggeredShootout).toBe(true);
    expect(resTied.triggeredExtraTime).toBeUndefined();
    expect(mTied.extraTime).toBeUndefined();
    expect(mTied.status).toBe('PENALTY_SHOOTOUT');
    expect(resTied.events.join('\n')).toContain('3-3 Agg');

    // Scenario B: Leg 1 was 2-1, Leg 2 ends 1-1 after 90m -> Leg 2 score tied, but Agg 3-2 -> Finished at 90'!
    const mDecided = createFullMatch('u1');
    attachSecondLegTie(mDecided, {
      leg1MatchId: 'leg1b',
      leg1Team1Name: 'Real Madrid',
      leg1Team2Name: 'Bayern',
      leg1Team1Score: 2,
      leg1Team2Score: 1,
    });
    performToss(mDecided, 'u1', () => 0.1);
    chooseTossOption(mDecided, 'u1', 'CENTRE');
    startMatch(mDecided, 'u1');

    mDecided.turn = TOTAL_TURNS;
    mDecided.teams[1].score = 1;
    mDecided.teams[2].score = 1;
    const resDec = handlePeriodCompletion(mDecided, [], Date.now());
    expect(resDec.triggeredFulltime).toBe(true);
    expect(resDec.triggeredShootout).toBeUndefined();
    expect(mDecided.status).toBe('FINISHED');
    expect(resDec.events.join('\n')).toContain('3-2');

    const report = await buildFulltimeReportPayload(mDecided);
    const json = report.embeds[1]!.toJSON();
    expect(json.description).toContain('3-2 Agg');
    expect(json.footer?.text).toContain(`Match ID: ${mDecided.id}`);
  });

  it('stores finished matches, autocompletes Leg 1 IDs, and lets Mods run /twoleg start, link, status & manual', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    await store.addTournament('g1', 'Blitz Champions League', 'owner1');

    // Finish a Classic Leg 1 match
    const leg1 = createFullMatch('u1');
    leg1.id = 'leg1_999';
    leg1.teams[1].name = 'Arsenal';
    leg1.teams[2].name = 'Inter';
    leg1.teams[1].score = 3;
    leg1.teams[2].score = 1;
    leg1.status = 'FINISHED';
    await store.recordCompletedMatch(leg1);

    const hist = await store.getMatchHistoryById('g1', 'LEG1_999');
    expect(hist?.team1Score).toBe(3);

    // Autocomplete finds finished Leg 1
    let ac: Array<{ name: string; value: string }> = [];
    await handleTwoLegAutocomplete(
      {
        guildId: 'g1',
        options: { getFocused: () => ({ name: 'leg1_id', value: 'arsenal' }) },
        respond: async (items: Array<{ name: string; value: string }>) => { ac = items; },
      } as unknown as AutocompleteInteraction,
      store,
    );
    expect(ac.some((c) => c.value === 'leg1_999' && c.name.includes('Arsenal 3-1 Inter'))).toBe(true);

    const ctx = makeMockCtx(store);
    const replies: unknown[] = [];
    const mkCmd = (opts: {
      userId: string;
      sub: string;
      isMod?: boolean;
      strings?: Record<string, string>;
      booleans?: Record<string, boolean>;
      ints?: Record<string, number>;
    }) =>
      ({
        guildId: 'g1',
        channelId: 'ch-2leg',
        channel: { name: 'tourney-pitch' },
        user: makeUser(opts.userId),
        client: { user: { displayAvatarURL: () => 'https://cdn.discordapp.com/bot.png' } },
        memberPermissions: { has: (p: string) => Boolean(opts.isMod && p === 'ModerateMembers') },
        options: {
          getSubcommand: () => opts.sub,
          getString: (k: string) => opts.strings?.[k] ?? null,
          getBoolean: (k: string) => opts.booleans?.[k] ?? null,
          getInteger: (k: string) => opts.ints?.[k] ?? null,
        },
        reply: vi.fn(async (p: unknown) => { replies.push(p); }),
        deferReply: vi.fn(async () => {}),
        editReply: vi.fn(async (p: unknown) => { replies.push(p); }),
      }) as unknown as ChatInputCommandInteraction;

    // Non-mod rejected
    await handleTwoLegCommand(ctx, mkCmd({ userId: 'u_reg', sub: 'start', strings: { leg1_id: 'leg1_999' } }));
    expect(String(replies.at(-1))).toContain('Only **Mods / Admins / Bot Owner**');

    // Server Mod starts Leg 2 with flip_home_away=true (Inter at home, trailing 1-3)
    await handleTwoLegCommand(
      ctx,
      mkCmd({ userId: 'mod1', sub: 'start', isMod: true, strings: { leg1_id: 'leg1_999' }, booleans: { flip_home_away: true } }),
    );
    const leg2 = ctx.matches.get('ch-2leg')!;
    expect(leg2.twoLeg?.leg1MatchId).toBe('leg1_999');
    expect(leg2.twoLeg?.leg1Score).toEqual({ 1: 1, 2: 3 });
    expect(leg2.teams[1].name).toBe('Inter');
    expect(leg2.teams[2].name).toBe('Arsenal');
    expect(leg2.tournamentName).toBe('Blitz Champions League');
    expect(leg2.mode).toBe('Knockout');
    expect(leg2.matchType).toBe('Tournament');

    const createdPayload = buildMatchCreatedPayload(leg2);
    expect(createdPayload.embeds[0]!.toJSON().description).toContain('Aggregate: Inter 1 - 3 Arsenal');

    // Status command works
    await handleTwoLegCommand(ctx, mkCmd({ userId: 'u_reg', sub: 'status' }));
    const stJson = (replies.at(-1) as { embeds: { toJSON(): { description?: string } }[] }).embeds[0]!.toJSON();
    expect(stJson.description).toContain('leg1_999');
    expect(stJson.description).toContain('Inter 1 - 3 Arsenal');

    // /twoleg link also works on an existing pre-kickoff Classic lobby
    const linkMatch = createMatch({ id: 'm_link', guildId: 'g1', channelId: 'ch-link', hostId: 'u2', mode: 'Classic' });
    joinMatch(linkMatch, makeUser('u2'));
    ctx.matches.set('ch-link', linkMatch);
    const linkCmd = mkCmd({ userId: 'mod1', sub: 'link', isMod: true, strings: { leg1_id: 'leg1_999' } });
    Object.defineProperty(linkCmd, 'channelId', { value: 'ch-link' });
    await handleTwoLegCommand(ctx, linkCmd);
    expect(linkMatch.mode).toBe('Knockout');
    expect(linkMatch.matchType).toBe('Tournament');
    expect(linkMatch.twoLeg?.leg1Score).toEqual({ 1: 3, 2: 1 });

    await store.close();
  });
});
