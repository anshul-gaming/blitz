import type { Client } from 'discord.js';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { buildActivePhasePromptAsync, buildTurnOutcomePayload } from '../src/discord/duelEmbeds.js';
import { buildHalftimePayload, buildStartPingsText, buildTossChoicePayload } from '../src/discord/lobbyEmbeds.js';
import { dispatchPostTransitionEffects, type ControllerContext } from '../src/discord/interactionHandlers.js';
import { buildGoalLivescorePayload, buildVenueMatchPayload } from '../src/discord/matchPreGameEmbeds.js';
import { buildShootoutPromptPayload } from '../src/discord/shootoutEmbeds.js';
import { buildPendingTournamentPromptPayload } from '../src/discord/tournamentCommands.js';
import { buildActivePhasePayload } from '../src/discord/turnEmbeds.js';
import { sendTurnOutcomeToChannel } from '../src/discord/matchPostEffects.js';
import { MatchTimerManager } from '../src/discord/matchTimers.js';
import {
  chooseTossOption,
  createMatch,
  joinMatch,
  performToss,
  prelockBotDuelSidesIfMixed,
  startMatch,
  stepBotTurn,
  submitDuelChoice,
  submitKickoff,
  submitSaveAttempt,
  submitShotChoice,
} from '../src/engine/stateMachine.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { createFullMatch, makeUser } from './helpers.js';

const CFG: AppConfig = {
  DISCORD_TOKEN: 't', DISCORD_CLIENT_ID: 'a', DISCORD_GUILD_ID: 'g1',
  DATABASE_URL: '', PG_SSL_REJECT_UNAUTHORIZED: false, SQLITE_PATH: ':memory:',
  BOT_OWNER_ID: 'u1', TURN_TIMEOUT_SECONDS: 60, HALFTIME_SECONDS: 120, LOG_LEVEL: 'silent',
};

describe('Commentary Boxes, Half-Time Save Flow & Timer Race Guard', () => {
  it('renders rich commentary boxes with clean guess notes (no broken parentheses)', () => {
    const m = createFullMatch('u1');
    m.slots[2]!.avatarUrl = 'https://cdn.discordapp.com/u2.png';
    performToss(m, 'u1', () => 0.1);
    chooseTossOption(m, 'u1', 'CENTRE');
    startMatch(m, 'u1');
    submitKickoff(m, 'u1', 'PASS_TO_MID');

    submitDuelChoice(m, 'u2', 'POSSESSION', 'PASS_TO_ATK');
    const res = submitDuelChoice(m, 'u5', 'FACING', 'DRIBBLE');
    const payload = buildTurnOutcomePayload(m, res, 'https://media.tenor.com/pass.gif');

    expect(payload.content).toContain("`5'`");
    const json = payload.embeds[0]!.toJSON();
    expect(json.description).toContain('🛡️ Player_u5: **Dribble**');
    expect(json.author?.name).toBe("5' · Pass to Attack");
    expect(json.author?.icon_url).toBe('https://cdn.discordapp.com/u2.png');
    expect(json.image?.url).toBe('https://media.tenor.com/pass.gif');
    expect(json.description).toContain('passes to ATK');
  });

  it('sends the final Save embed + Save GIF BEFORE Half-Time scoreboard & whistle', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    await store.setGif('g1', 'save', 'https://media.tenor.com/save-ht.gif', 'u1');
    await store.setGif('g1', 'halftime', 'https://media.tenor.com/ht-whistle.gif', 'u1');

    const m = createFullMatch('u1');
    performToss(m, 'u1', () => 0.1);
    chooseTossOption(m, 'u1', 'CENTRE');
    startMatch(m, 'u1');
    m.turn = 14;
    m.subPhase = 'SHOOTING';
    m.shooting = { context: 'ATK_DRIBBLE', shootingTeam: 1, shooterRole: 'ATK', shooterSlot: 1, shooterUserId: 'u1', options: ['Nutmeg GK', 'Centre', 'Chip', 'Finesse'] };
    submitShotChoice(m, 'u1', 'Nutmeg GK');
    submitSaveAttempt(m, 'u6', 'Centre');
    const saveHt = submitSaveAttempt(m, 'u6', 'Nutmeg GK');

    expect(saveHt.triggeredHalftime).toBe(true);
    expect(saveHt.gifEvent).toBe('save');

    const sent: Array<{ content?: string; embeds?: Array<{ toJSON(): { title?: string; description?: string; image?: { url?: string } } }> }> = [];
    const channel = {
      send: async (p: (typeof sent)[number]) => {
        sent.push(p);
        return { id: `msg_${sent.length}` };
      },
    } as never;
    const ctx: ControllerContext = {
      matches: new Map([[m.channelId, m]]),
      store,
      config: CFG,
      enqueue: async (_c, fn) => fn(),
      saveMatchState: async () => {},
      scheduleTimersForMatch: () => {},
      persistAndReschedule: async () => {},
      getSendableChannel: async () => channel,
    };

    await sendTurnOutcomeToChannel(store, channel, m, saveHt);
    await dispatchPostTransitionEffects(ctx, channel, m, saveHt);

    // 0: Saved commentary box + Save GIF, 1: Live Match Scoreboard (HT), 2: Half-Time whistle GIF & buttons
    expect(sent.length).toBe(3);
    const saveEmbed = sent[0]?.embeds?.[0]?.toJSON();
    expect(saveEmbed?.author?.name).toContain('Shot Saved');
    expect(saveEmbed?.description).toContain('Saved (#2)!');
    expect(saveEmbed?.description).not.toContain('Half-Time');
    expect(saveEmbed?.image?.url).toBe('https://media.tenor.com/save-ht.gif');

    const htBoard = sent[1]?.embeds?.[0]?.toJSON();
    expect(htBoard?.description).toContain('Half-Time');
    expect(htBoard?.description).not.toContain('Saved (#2)!');

    const htWhistle = sent[2]?.embeds?.[0]?.toJSON();
    expect(htWhistle?.image?.url).toBe('https://media.tenor.com/ht-whistle.gif');

    await store.close();
  });

  it('prevents stale queued timeouts from forfeiting newly scheduled turns and improves bot duel picks', async () => {
    const queue: Array<() => Promise<void>> = [];
    let timeoutCalls = 0;
    const mgr = new MatchTimerManager(
      { ...CFG, TURN_TIMEOUT_SECONDS: 0.02 as unknown as number },
      {
        enqueue: async (_ch, work) => { queue.push(work); },
        onBotTurn: async () => {},
        onTurnWarning: async () => {},
        onPhaseTimeout: async () => { timeoutCalls++; },
        onHalftimeExpiry: async () => {},
        onShootoutTimeout: async () => {},
        onLobbyWarning: async () => {},
        onLobbyTimeout: async () => {},
      },
    );

    const m = createFullMatch('u1');
    m.status = 'IN_PROGRESS';
    m.subPhase = 'DUEL';
    mgr.schedule(m);
    await new Promise((r) => setTimeout(r, 35));
    // Stale timeout callback was queued right as turn transitioned and schedule() ran again
    mgr.schedule(m);
    mgr.clearAll();

    for (const job of queue) await job();
    expect(timeoutCalls).toBe(0);

    // Bot in DEF_MIDFIELD_VS_MID retains possession across all options; 5v5 mixed bot picks 2 guesses
    const bm = createMatch({ id: 'bm1', guildId: 'g1', channelId: 'c1', hostId: 'u1', teamSize: '5v5' });
    joinMatch(bm, makeUser('u1'));
    for (let i = 2; i <= 10; i++) joinMatch(bm, { id: `bot_${i}`, username: `Bot_${i}`, displayName: `Bot_${i}` });
    performToss(bm, 'u1', () => 0.1);
    chooseTossOption(bm, 'u1', 'CENTRE');
    startMatch(bm, 'u1');

    bm.subPhase = 'DUEL';
    bm.duel = { kind: 'DEF_MIDFIELD_VS_MID', possessingTeam: 1, possessionRole: 'DEF', facingRole: 'MID', possessionSlot: 5, facingSlot: 8, keepUpgrade: null, possessionChoice: null, facingChoice: null };
    bm.slots[5]!.userId = 'bot_5';
    stepBotTurn(bm, () => 0.99); // DEF_MIDFIELD_VS_MID KEEP lays off cleanly to Team 1 MID
    expect(bm.duel?.possessingTeam ?? 1).toBe(1);

    bm.subPhase = 'DUEL';
    bm.duel = { kind: 'ATK_VS_DEF', possessingTeam: 1, possessionRole: 'ATK', facingRole: 'DEF', possessionSlot: 1, facingSlot: 10, keepUpgrade: null, possessionChoice: null, facingChoice: null };
    expect(prelockBotDuelSidesIfMixed(bm, () => 0.5)).toBe(true);
    expect(bm.duel.facingChoices?.length).toBe(2);

    // Goal livescore embed spaces sections cleanly and renders Bot display names without raw <@bot_...>
    bm.slots[2] = { ...bm.slots[2]!, userId: 'bot_92509_1', displayName: 'Bot_92509', username: 'Bot_92509' };
    bm.addedTime = { firstHalf: 2, secondHalf: 5 };
    bm.turn = 42;
    bm.teams[1].score = 1;
    const goalCard = await buildGoalLivescorePayload(
      bm,
      { scoringTeam: 1, scorerId: 'u1', assistId: 'bot_92509_1', shotName: 'Chip' },
      ['⏱️ **+5\' Added Time** (90+5\')', "⚽ **Kick-Off (91')** • Team 2"],
    );
    const gcJson = goalCard.embeds[0]!.toJSON();
    expect(gcJson.title).toContain('1 - 0');
    const scorerVal = gcJson.fields?.find((f) => f.name.includes('Scorer'))?.value ?? '';
    const assistVal = gcJson.fields?.find((f) => f.name.includes('Assist'))?.value ?? '';
    expect(scorerVal).toContain('<@u1>');
    expect(assistVal).toContain('**Bot_92509** 🤖');
    expect(assistVal).not.toContain('<@bot_');
    expect(gcJson.footer?.text).toContain("91'/90+5'");
    expect(gcJson.description ?? '').not.toContain('Added Time');

    // Penalty / Goal commentary box renders clean Goal emoji & single-line Shot / GK Tries fields
    bm.subPhase = 'SHOOTING';
    bm.shooting = { context: 'PENALTY', shootingTeam: 2, shooterRole: 'ATK', shooterSlot: 6, shooterUserId: 'bot_6', options: ['Slow Roll', 'Panenka', 'Straight Run Up', 'Stutter Step'] };
    submitShotChoice(bm, 'bot_6', 'Slow Roll');
    const saverId = bm.saving!.saverUserId;
    submitSaveAttempt(bm, saverId, 'Panenka');
    submitSaveAttempt(bm, saverId, 'Straight Run Up');
    const penGoalRes = submitSaveAttempt(bm, saverId, 'Stutter Step');
    const penCard = buildTurnOutcomePayload(bm, penGoalRes, 'https://media.tenor.com/pen.gif');
    const penJson = penCard.embeds[0]!.toJSON();
    expect(penJson.description).toContain('**GOAL!!** **Bot_6**');
    expect(penJson.fields?.find((f) => f.name.includes('Shot'))?.value).toBe('`Slow Roll`');
    expect(penJson.fields?.find((f) => f.name.includes('GK Tries'))?.value).toBe('`Panenka · Straight Run Up · Stutter Step`');
    expect(penJson.description).toContain('\n\n⚽ **Kick-Off');
  });

  it('never leaks raw <@bot_...> mentions across live prompts, toss, halftime, shootouts, and tournament venue cards', async () => {
    const bm = createMatch({ id: 'bm_mentions', guildId: 'g1', channelId: 'c1', hostId: 'u1', matchType: 'Tournament', tournamentKind: 'pending' });
    joinMatch(bm, makeUser('u1'));
    for (let i = 2; i <= 6; i++) joinMatch(bm, { id: `bot_${i}`, username: `Bot_${i}`, displayName: `Bot_${i}` });

    const store = new SqliteMatchStore(':memory:');
    await store.init();
    await store.addTournament('g1', 'Blitz Cup', 'u1');
    const pendingPrompt = await buildPendingTournamentPromptPayload(store, 'g1', bm, 'before `/toss`');
    expect(pendingPrompt.content).toContain('<@u1>');
    expect(pendingPrompt.components.length).toBe(2);
    await store.close();

    bm.tournamentKind = 'official';
    bm.tournamentName = 'Blitz Cup';
    const venue = buildVenueMatchPayload(bm);
    expect(venue?.embeds[0]!.toJSON().description).toContain('🏆 **Tournament:** Blitz Cup');

    expect(buildStartPingsText(bm)).toMatch(/\*\*Bot_\d+\*\* 🤖/);
    expect(buildStartPingsText(bm)).not.toContain('<@bot_');

    bm.toss.winnerTeam = 2;
    const tossCard = buildTossChoicePayload(bm);
    expect(tossCard.content).toMatch(/^\*\*Bot_\d+\*\* 🤖$/);
    expect(buildHalftimePayload(bm, 9999999).embeds[0]!.toJSON().description).toMatch(/\*\*Bot_\d+\*\* 🤖/);

    bm.toss.winnerTeam = null;
    performToss(bm, 'u1', () => 0.1);
    chooseTossOption(bm, 'u1', 'CENTRE');
    startMatch(bm, 'u1');
    submitKickoff(bm, 'u1', 'MID');

    const promptSync = buildActivePhasePayload(bm, 9999999);
    const promptAsync = await buildActivePhasePromptAsync(bm, 9999999);
    for (const p of [promptSync, promptAsync]) {
      expect(p?.content).toMatch(/\*\*Bot_\d+\*\* 🤖/);
      expect(p?.content).not.toContain('<@bot_');
      expect(p?.embeds[0]!.toJSON().description).toMatch(/\*\*Bot_\d+\*\* 🤖/);
      expect(p?.embeds[0]!.toJSON().description).not.toContain('<@bot_');
    }

    bm.status = 'PENALTY_SHOOTOUT';
    bm.shootout = {
      round: 1, kicksInRound: 0, firstTeam: 2, kickingTeam: 2, stage: 'CAPTAIN_PICK',
      shooterRole: null, shooterUserId: null, chosenDirection: null,
      usedRolesThisCycle: { 1: [], 2: [] }, scores: { 1: 0, 2: 0 }, kicksTaken: { 1: 0, 2: 0 },
      history: [], winnerTeam: null,
    };
    const soCard = buildShootoutPromptPayload(bm, 9999999);
    expect(soCard?.content).toMatch(/^\*\*Bot_\d+\*\* 🤖$/);
    expect(soCard?.embeds[0]!.toJSON().description).not.toContain('<@bot_');
  });
});
