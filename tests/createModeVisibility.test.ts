import type { ChatInputCommandInteraction, Client } from 'discord.js';
import pino from 'pino';
import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { getSlashCommandJson } from '../src/discord/commands.js';
import { buildLobbyEmbed } from '../src/discord/lobbyEmbeds.js';
import { MatchController } from '../src/discord/matchController.js';
import { buildMatchCreatedPayload } from '../src/discord/matchPreGameEmbeds.js';
import { buildActivePhasePayload } from '../src/discord/turnEmbeds.js';
import {
  chooseTossOption,
  createMatch,
  joinMatch,
  performToss,
  pickSetPiecePlayer,
  pickShootoutTaker,
  selectFreeKickMode,
  setFormation5v5,
  startMatch,
  submitDuelChoice,
  submitKickoff,
  submitSaveAttempt,
  submitShootoutSave,
  submitShootoutShot,
  submitShotChoice,
} from '../src/engine/stateMachine.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { makeUser } from './helpers.js';

const CFG: AppConfig = {
  DISCORD_TOKEN: 't', DISCORD_CLIENT_ID: 'a', DISCORD_GUILD_ID: 'g1',
  DATABASE_URL: '', PG_SSL_REJECT_UNAUTHORIZED: false, SQLITE_PATH: ':memory:',
  BOT_OWNER_ID: 'u1', TURN_TIMEOUT_SECONDS: 60, HALFTIME_SECONDS: 120, LOG_LEVEL: 'silent',
};

function makeCreateInteraction(channelId: string, userId: string, strings: Record<string, string | null>) {
  const followUps: Array<{ content?: string }> = [];
  const edits: unknown[] = [];
  const interaction = {
    guildId: 'g1',
    channelId,
    commandName: 'create',
    deferred: false,
    replied: false,
    user: { id: userId, username: userId, displayName: `Player_${userId}`, globalName: null, displayAvatarURL: () => 'https://cdn.discordapp.com/a.png' },
    options: { getString: (k: string) => strings[k] ?? null, getInteger: () => null, getUser: () => null },
    deferReply: vi.fn(async () => { interaction.deferred = true; }),
    editReply: vi.fn(async (p: unknown) => { edits.push(p); return { id: 'm1' }; }),
    deleteReply: vi.fn(async () => {}),
    followUp: vi.fn(async (p: { content?: string }) => { followUps.push(p); return { id: 'f1' }; }),
    reply: vi.fn(async () => ({ id: 'r1' })),
  } as unknown as ChatInputCommandInteraction;
  return { interaction, followUps, edits };
}

function setupMatch(mode: 'Classic' | 'Knockout', matchType: 'Casual' | 'Tournament', teamSize: '3v3' | '5v5' = '3v3') {
  const m = createMatch({ id: `m_${mode}_${matchType}`, guildId: 'g1', channelId: 'c1', hostId: 'u1', mode, matchType, teamSize });
  const total = teamSize === '5v5' ? 10 : 6;
  for (let i = 1; i <= total; i++) joinMatch(m, makeUser(`u${i}`));
  performToss(m, 'u1', () => 0.1);
  chooseTossOption(m, 'u1', 'CENTRE');
  startMatch(m, 'u1');
  submitKickoff(m, 'u1', 'PASS_TO_MID');
  return m;
}

describe('/create Command & Casual vs Tournament Shot/GK Guess Visibility', () => {
  it('registers /create with mode (Classic/Knockout), size (3v3/5v5), and type (Casual/Tournament) instead of /newgame', async () => {
    const cmds = getSlashCommandJson();
    expect(cmds.find((c) => c.name === 'newgame')).toBeUndefined();
    const createCmd = cmds.find((c) => c.name === 'create');
    expect(createCmd).toBeDefined();

    const opts = (createCmd?.options ?? []) as Array<{ name: string; required?: boolean; choices?: Array<{ value: string }> }>;
    expect(opts.map((o) => o.name)).toEqual(['mode', 'size', 'type']);
    expect(opts[0]?.required).toBe(true);
    expect(opts[0]?.choices?.map((c) => c.value)).toEqual(['Classic', 'Knockout']);
    expect(opts[1]?.required).toBe(false);
    expect(opts[1]?.choices?.map((c) => c.value)).toEqual(['3v3', '5v5']);
    expect(opts[2]?.required).toBe(false);
    expect(opts[2]?.choices?.map((c) => c.value)).toEqual(['Casual', 'Tournament']);

    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const client = { channels: { cache: new Map(), fetch: async () => null }, application: null } as unknown as Client;
    const ctrl = new MatchController(client, store, CFG, pino({ level: 'silent' }));

    // Default size (3v3) & type (Casual)
    const c1 = makeCreateInteraction('ch1', 'u1', { mode: 'Classic' });
    await ctrl.handleSlashCommand(c1.interaction);
    const m1 = ctrl.matches.get('ch1')!;
    expect(m1.mode).toBe('Classic');
    expect(m1.teamSize).toBe('3v3');
    expect(m1.matchType).toBe('Casual');

    // Knockout + Tournament 3v3
    const c2 = makeCreateInteraction('ch2', 'u2', { mode: 'Knockout', size: '3v3', type: 'Tournament' });
    await ctrl.handleSlashCommand(c2.interaction);
    const m2 = ctrl.matches.get('ch2')!;
    expect(m2.mode).toBe('Knockout');
    expect(m2.matchType).toBe('Tournament');
    expect(buildMatchCreatedPayload(m2).files[0]?.name).toBe('lobby_matchday.png');
    expect(buildLobbyEmbed(m2).toJSON().author?.name).toContain('Knockout • Tournament');

    // 5v5 gated unless unlocked via /lock
    const c3Locked = makeCreateInteraction('ch3', 'u3', { mode: 'Classic', size: '5v5', type: 'Tournament' });
    await ctrl.handleSlashCommand(c3Locked.interaction);
    expect(ctrl.matches.has('ch3')).toBe(false);
    expect(c3Locked.followUps[0]?.content).toContain('5v5 Match Mode');

    await store.economy.updateGuildSettings('g1', { fiveVFiveEnabled: true });
    const c3Open = makeCreateInteraction('ch3', 'u3', { mode: 'Knockout', size: '5v5', type: 'Tournament' });
    await ctrl.handleSlashCommand(c3Open.interaction);
    const m3 = ctrl.matches.get('ch3')!;
    expect(m3.mode).toBe('Knockout');
    expect(m3.teamSize).toBe('5v5');
    expect(m3.matchType).toBe('Tournament');

    await store.close();
  });

  it('shows striker shot and GK guesses in Casual mode across goals, saves, corners, and shootouts', () => {
    const m = setupMatch('Knockout', 'Casual');
    submitDuelChoice(m, 'u2', 'POSSESSION', 'PASS_TO_ATK');
    submitDuelChoice(m, 'u5', 'FACING', 'DRIBBLE');
    submitDuelChoice(m, 'u1', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m, 'u6', 'FACING', 'LONG_SHOT');
    submitShotChoice(m, 'u1', 'Chip');

    const miss1 = submitSaveAttempt(m, 'u6', 'Centre');
    expect(miss1.events.join('\n')).toContain('Missed (**Centre**)');
    const p2 = buildActivePhasePayload(m, 99999)!;
    expect(p2.embeds[0]!.toJSON().description).toContain('Tried: ~~Centre~~');

    const save2 = submitSaveAttempt(m, 'u6', 'Chip');
    expect(save2.events.join('\n')).toContain('caught **Chip**');
    expect(save2.events.join('\n')).toContain('**Shot:** **Chip**');
    expect(save2.events.join('\n')).toContain('• 🧤 **GK Guessed:**\n1. Centre\n2. Chip');

    // 3rd try tipped wide for Corner in Casual -> shows shot + all 3 GK guesses
    submitDuelChoice(m, 'u6', 'POSSESSION', 'LONG_PASS_TO_ATK');
    submitDuelChoice(m, 'u1', 'FACING', 'DRIBBLE');
    submitDuelChoice(m, 'u4', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m, 'u3', 'FACING', 'KEEP');
    submitShotChoice(m, 'u4', 'Finesse');
    submitSaveAttempt(m, 'u3', 'Top Right');
    submitSaveAttempt(m, 'u3', 'Bottom Right');
    const tipCorner = submitSaveAttempt(m, 'u3', 'Finesse');
    expect(tipCorner.events.join('\n')).toContain('**Shot:** **Finesse**');
    expect(tipCorner.events.join('\n')).toContain('• 🧤 **GK Guessed:**\n1. Top Right\n2. Bottom Right\n3. Finesse');

    // Goal in Casual -> shows goal shot AND GK guesses
    m.subPhase = 'SHOOTING';
    m.shooting = { context: 'ATK_DRIBBLE', shootingTeam: 1, shooterRole: 'ATK', shooterSlot: 1, shooterUserId: 'u1', options: ['Top Right', 'Centre', 'Chip', 'Finesse'] };
    submitShotChoice(m, 'u1', 'Top Right');
    submitSaveAttempt(m, 'u6', 'Centre');
    submitSaveAttempt(m, 'u6', 'Chip');
    const goalRes = submitSaveAttempt(m, 'u6', 'Finesse');
    expect(goalRes.events.join('\n')).toContain('(**Top Right**)');
    expect(goalRes.events.join('\n')).toContain('• 🧤 **GK Guessed:**\n1. Centre\n2. Chip\n3. Finesse');

    // Shootout in Casual -> shows shot & dive directions
    m.status = 'PENALTY_SHOOTOUT';
    m.shootout = {
      round: 1, kicksInRound: 0, firstTeam: 1, kickingTeam: 1, stage: 'CAPTAIN_PICK',
      shooterRole: null, shooterUserId: null, chosenDirection: null,
      usedRolesThisCycle: { 1: [], 2: [] }, scores: { 1: 0, 2: 0 }, kicksTaken: { 1: 0, 2: 0 },
      history: [], winnerTeam: null,
    };
    pickShootoutTaker(m, 'u1', 'ATK');
    submitShootoutShot(m, 'u1', 'LEFT');
    const soGoal = submitShootoutSave(m, 'u6', 'RIGHT');
    expect(soGoal.events.join('\n')).toContain('LEFT');
    expect(soGoal.events.join('\n')).toContain('RIGHT');
    expect(soGoal.gifEvent).toBe('shootout_left_goal');
  });

  it('hides striker shots & GK guesses in Tournament mode while keeping retries, duel guesses, goal names, ET/pens, and stats', async () => {
    const m = setupMatch('Knockout', 'Tournament');
    // Duel guesses stay visible in Tournament mode
    submitDuelChoice(m, 'u2', 'POSSESSION', 'PASS_TO_ATK');
    const duelRes = submitDuelChoice(m, 'u5', 'FACING', 'DRIBBLE');
    expect(duelRes.events.join('\n')).toContain('guessed **Dribble**');

    submitDuelChoice(m, 'u1', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m, 'u6', 'FACING', 'LONG_SHOT');
    submitShotChoice(m, 'u1', 'Finesse');

    // Try 1 miss: hides guess in events and hides Tried list in prompt, while filtering tried option from dropdown!
    const miss1 = submitSaveAttempt(m, 'u6', 'Centre');
    expect(miss1.events.join('\n')).toBe('❌ Missed — 2 tries left!');
    const p2 = buildActivePhasePayload(m, 99999)!;
    const p2Desc = p2.embeds[0]!.toJSON().description ?? '';
    expect(p2Desc).not.toContain('Tried:');
    expect(p2Desc).not.toContain('Centre');
    const menuOpts = (p2.components![0]!.toJSON().components[0] as { options: Array<{ value: string }> }).options;
    expect(menuOpts.some((o) => o.value === 'Centre')).toBe(false);

    // Save on Try 2: hides shot & GK guesses
    const save2 = submitSaveAttempt(m, 'u6', 'Finesse');
    expect(save2.events.join('\n')).not.toContain('Finesse');
    expect(save2.events.join('\n')).not.toContain('Centre');
    expect(save2.events.join('\n')).not.toContain('GK Guessed');

    // Direct Free Kick save & 3rd-try Corner tip hide shot & guesses
    m.subPhase = 'SET_PIECE_CAPTAIN_PICK';
    m.captainPick = { kind: 'FREE_KICK', team: 1, reason: 'Foul' };
    selectFreeKickMode(m, 'u1', 'DIRECT');
    pickSetPiecePlayer(m, 'u1', 'ATK');
    submitShotChoice(m, 'u1', 'Knuckle');
    const fkSave = submitSaveAttempt(m, 'u6', 'Knuckle', Date.now(), () => 0.8);
    expect(fkSave.events.join('\n')).not.toContain('Knuckle');
    expect(fkSave.events.join('\n')).not.toContain('GK Guessed');

    // Goal in Tournament: keeps goal shot name visible, hides GK guesses
    m.subPhase = 'SHOOTING';
    m.shooting = { context: 'ATK_DRIBBLE', shootingTeam: 1, shooterRole: 'ATK', shooterSlot: 1, shooterUserId: 'u1', options: ['Chip', 'Centre', 'Finesse', 'Top Right'] };
    submitShotChoice(m, 'u1', 'Chip');
    submitSaveAttempt(m, 'u6', 'Centre');
    submitSaveAttempt(m, 'u6', 'Finesse');
    const goalRes = submitSaveAttempt(m, 'u6', 'Top Right');
    expect(goalRes.events.join('\n')).toContain('(**Chip**)');
    expect(goalRes.events.join('\n')).not.toContain('GK Guessed');
    expect(goalRes.events.join('\n')).not.toContain('Top Right');

    // Knockout + Tournament ties at turn 28 -> Extra Time -> Shootout (directions hidden + generic shootout GIFs)
    m.teams[1].score = 1;
    m.teams[2].score = 1;
    m.turn = 28;
    m.halfTimeTriggered = true;
    m.subPhase = 'DUEL';
    m.duel = { kind: 'MID_VS_MID', possessingTeam: 1, possessionRole: 'MID', facingRole: 'MID', keepUpgrade: null, possessionChoice: null, facingChoice: null };
    submitDuelChoice(m, 'u2', 'POSSESSION', 'PASS_TO_ATK');
    expect(submitDuelChoice(m, 'u5', 'FACING', 'DRIBBLE').triggeredExtraTime).toBe(true);
    expect(m.extraTime).toBe(true);

    m.status = 'PENALTY_SHOOTOUT';
    m.shootout = {
      round: 1, kicksInRound: 0, firstTeam: 1, kickingTeam: 1, stage: 'CAPTAIN_PICK',
      shooterRole: null, shooterUserId: null, chosenDirection: null,
      usedRolesThisCycle: { 1: [], 2: [] }, scores: { 1: 0, 2: 0 }, kicksTaken: { 1: 0, 2: 0 },
      history: [], winnerTeam: null,
    };
    pickShootoutTaker(m, 'u1', 'ATK');
    submitShootoutShot(m, 'u1', 'LEFT');
    const soGoal = submitShootoutSave(m, 'u6', 'RIGHT');
    expect(soGoal.events.join('\n')).not.toContain('LEFT');
    expect(soGoal.events.join('\n')).not.toContain('RIGHT');
    expect(soGoal.gifEvent).toBe('shootout_goal');

    pickShootoutTaker(m, 'u4', 'ATK');
    submitShootoutShot(m, 'u4', 'CENTRE');
    const soSave = submitShootoutSave(m, 'u3', 'CENTRE');
    expect(soSave.events.join('\n')).not.toContain('CENTRE');
    expect(soSave.gifEvent).toBe('shootout_save');

    // Classic + Tournament records /tprofile stats; 5v5 Dual-GK Tournament hides missed guess on switch
    const m5 = setupMatch('Classic', 'Tournament', '5v5');
    setFormation5v5(m5, 'u6', '2-1-2');
    m5.subPhase = 'SHOOTING';
    m5.shooting = { context: 'ATK_DRIBBLE', shootingTeam: 1, shooterRole: 'ATK', shooterSlot: 1, shooterUserId: 'u1', options: ['Chip', 'Centre', 'Finesse', 'Top Right', 'Bottom Left'] };
    submitShotChoice(m5, 'u1', 'Chip');
    submitSaveAttempt(m5, 'u9', 'Centre');
    const switchMiss = submitSaveAttempt(m5, 'u9', 'Finesse');
    expect(switchMiss.events.join('\n')).not.toContain('Finesse');
    m5.stats.u1!.goals = 2;
    m5.status = 'FINISHED';

    const store = new SqliteMatchStore(':memory:');
    await store.init();
    await store.recordCompletedMatch(m5);
    expect((await store.getPlayerStats('g1', 'u1'))?.tournamentGoals).toBe(2);
    expect((await store.getPlayerStats('g1', 'u1'))?.tournamentMatches).toBe(1);
    await store.close();
  });
});
