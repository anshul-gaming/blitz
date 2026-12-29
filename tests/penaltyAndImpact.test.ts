import { PermissionsBitField } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { getSlashCommandJson } from '../src/discord/commands.js';
import { handleBalanceOrClaimCommand } from '../src/discord/economyCommands.js';
import { buildActivePhasePayload, buildTurnOutcomePayload } from '../src/discord/embeds.js';
import {
  buildMatchImpactPayload,
  handleImpactButton,
  handleImpactMessageReply,
  handleImpactSelectMenu,
  parseRawStatsBlock,
} from '../src/discord/matchImpactService.js';
import { buildFulltimeRawStatsPayload } from '../src/discord/matchReport.js';
import { PenaltyDuelController } from '../src/discord/penaltyDuelController.js';
import {
  createPenaltyDuel,
  forceResolvePenaltyDuelTimeout,
  respondPenaltyDuelChallenge,
  submitPenaltyDuelSave,
  submitPenaltyDuelShot,
} from '../src/engine/penaltyDuelEngine.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { createFullMatch, makeUser } from './helpers.js';

describe('1v1 /penalty Shootout, Raw Stats Match Impact, and /cd + Match UI Cleanup', () => {
  it('registers /penalty and handles 1v1 challenge accept/reject (buttons & typed text), Best-of-5 clinch & Sudden Death', async () => {
    const cmds = getSlashCommandJson();
    const penCmd = cmds.find((c) => c.name === 'penalty');
    expect(penCmd).toBeDefined();

    const p1 = makeUser('u101');
    const p2 = makeUser('u202');
    const rejectDuel = createPenaltyDuel({ id: 'pen1', guildId: 'g1', channelId: 'c1', challenger: p1, opponent: p2 });
    expect(respondPenaltyDuelChallenge(rejectDuel, 'u101', true).ok).toBe(false); // only opponent
    const decl = respondPenaltyDuelChallenge(rejectDuel, 'u202', false);
    expect(decl.ok).toBe(true);
    expect(rejectDuel.status).toBe('CANCELLED');

    // Accept and play through 3-0 clinch in Best-of-5 (P1 scores 3, P2 misses 3 -> P2 can max 2 < 3)
    const duel = createPenaltyDuel({ id: 'pen2', guildId: 'g1', channelId: 'c1', challenger: p1, opponent: p2 });
    expect(respondPenaltyDuelChallenge(duel, 'u202', true).ok).toBe(true);
    expect(duel.status).toBe('ACTIVE');

    for (let r = 1; r <= 3; r++) {
      expect(submitPenaltyDuelShot(duel, 'u202', 'LEFT').ok).toBe(false); // wrong kicker
      expect(submitPenaltyDuelShot(duel, 'u101', 'LEFT').ok).toBe(true);
      expect(submitPenaltyDuelSave(duel, 'u101', 'RIGHT').ok).toBe(false); // wrong keeper
      const s1 = submitPenaltyDuelSave(duel, 'u202', 'RIGHT');
      expect(s1.finished).toBe(false);

      expect(submitPenaltyDuelShot(duel, 'u202', 'CENTRE').ok).toBe(true);
      const s2 = submitPenaltyDuelSave(duel, 'u101', 'CENTRE'); // saved!
      expect(s2.kickResult?.scored).toBe(false);
      if (r < 3) expect(s2.finished).toBe(false);
      else {
        expect(s2.finished).toBe(true);
        expect(duel.winnerSlot).toBe(1);
      }
    }

    // Sudden Death after 5-5 tie
    const sdDuel = createPenaltyDuel({ id: 'pen3', guildId: 'g1', channelId: 'c1', challenger: p1, opponent: p2 });
    respondPenaltyDuelChallenge(sdDuel, 'u202', true);
    for (let r = 1; r <= 5; r++) {
      submitPenaltyDuelShot(sdDuel, 'u101', 'LEFT');
      submitPenaltyDuelSave(sdDuel, 'u202', 'RIGHT'); // 1 scores
      submitPenaltyDuelShot(sdDuel, 'u202', 'LEFT');
      const r2 = submitPenaltyDuelSave(sdDuel, 'u101', 'RIGHT'); // 2 scores
      expect(r2.finished).toBe(false);
    }
    expect(sdDuel.round).toBe(6);
    submitPenaltyDuelShot(sdDuel, 'u101', 'RIGHT');
    const sdLead = submitPenaltyDuelSave(sdDuel, 'u202', 'LEFT'); // 6-5, p2 still kicks
    expect(sdLead.finished).toBe(false);
    submitPenaltyDuelShot(sdDuel, 'u202', 'RIGHT');
    const sdEnd = submitPenaltyDuelSave(sdDuel, 'u101', 'RIGHT'); // saved -> 6-5 final!
    expect(sdEnd.finished).toBe(true);
    expect(sdEnd.eventText).toContain('wins the 1v1 Shootout');

    // Text 'accept' flow via PenaltyDuelController
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const sent: unknown[] = [];
    const host = {
      matches: new Map(),
      store,
      ownerIds: new Set<string>(),
      enqueue: async (_c: string, w: () => Promise<void>) => { await w(); },
      getSendableChannel: async () => ({ send: async (p: unknown) => { sent.push(p); return { id: 'm99' }; } }) as never,
    };
    const ctrl = new PenaltyDuelController(host);
    let chalReply: unknown = null;
    await ctrl.handleSlashCommand({
      guildId: 'g1',
      channelId: 'ch1',
      user: { id: 'u101', username: 'p1', displayName: 'P1', displayAvatarURL: () => '' },
      options: { getUser: () => ({ id: 'u202', username: 'p2', displayName: 'P2', bot: false, displayAvatarURL: () => '' }) },
      reply: async (p: unknown) => { chalReply = p; },
      fetchReply: async () => ({ id: 'chal1' }),
    } as never);
    expect((chalReply as { embeds: Array<{ toJSON(): { title?: string } }> }).embeds[0]?.toJSON().title).toContain('1v1 Penalty Shootout Challenge');
    expect(ctrl.activeDuels.has('ch1')).toBe(true);

    const handled = await ctrl.handleTextResponse({
      author: { id: 'u202', bot: false },
      guildId: 'g1',
      channelId: 'ch1',
      content: 'accept',
    } as never);
    expect(handled).toBe(true);
    expect(ctrl.activeDuels.get('ch1')?.status).toBe('ACTIVE');
    expect(sent.length).toBeGreaterThanOrEqual(2);
    ctrl.clearAllTimers();

    // Challenge timeout cancels cleanly
    const expDuel = createPenaltyDuel({ id: 'exp', guildId: 'g1', channelId: 'c2', challenger: p1, opponent: p2 });
    expect(forceResolvePenaltyDuelTimeout(expDuel).finished).toBe(true);
    expect(expDuel.status).toBe('CANCELLED');
    await store.close();
  });

  it('builds Match Impact card with Nano Banana banner on raw stats button click, dropdown pick, and reply', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const m = createFullMatch('u1');
    m.teams[1].score = 2;
    m.teams[2].score = 0;
    m.stats.u1!.goals = 1;
    m.stats.u1!.assists = 1;
    m.stats.u1!.shotsTaken = 2;
    m.stats.u1!.successfulDribbles = 1;
    m.stats.u1!.passesCompleted = 2;
    m.stats.u1!.possessionWon = 3;
    m.stats.u1!.possessionLost = 1;
    m.stats.u1!.saves = 3;
    m.status = 'FINISHED';
    await store.recordCompletedMatch(m);

    const rawPayload = buildFulltimeRawStatsPayload(m)!;
    expect(rawPayload.content).toContain('Raw statistics for the match :');
    expect(rawPayload.content).toContain(`Match ID: \`${m.id}\``);
    expect(rawPayload.components).toHaveLength(2);

    const parsed = parseRawStatsBlock(rawPayload.content);
    expect(parsed.matchId).toBe(m.id);
    expect(parsed.statsByUser.get('u1')?.goals).toBe(1);

    const card = buildMatchImpactPayload({
      stats: m.stats.u1!,
      displayName: 'spillelsker',
      matchId: m.id,
    });
    const embedJson = card.embeds[0]!.toJSON();
    expect(embedJson.author?.name).toBe("spillelsker's Impact!");
    expect(embedJson.description).toContain('# Match Performance');
    expect(embedJson.description).toContain('Goals Scored : 1 ✅');
    expect(embedJson.description).toContain('Fouls Committed : 0 ❌');
    expect(embedJson.description).toContain('# Ratings & Fantasy Points');
    expect(embedJson.description).toContain('Fantasy Points : 68.0 🔺');
    expect(embedJson.description).toContain('Rating : +7');
    expect(embedJson.thumbnail?.url).toBe('attachment://impact_u1.png');
    expect(embedJson.image?.url).toBe('attachment://match_impact.jpg');
    expect(card.files.some((f) => f.name === 'match_impact.jpg')).toBe(true);

    // Button click & dropdown select resolve from DB + reply handler parses raw stats
    let btnReply: unknown = null;
    await handleImpactButton({
      customId: `blitz_impact:${m.id}:me`,
      guildId: 'g1',
      user: { id: 'u1', username: 'u1', displayName: 'Player One', displayAvatarURL: () => '' },
      message: { content: rawPayload.content },
      deferReply: async () => {},
      editReply: async (p: unknown) => { btnReply = p; },
    } as never, store);
    expect((btnReply as { embeds: Array<{ toJSON(): { description?: string } }> }).embeds[0]?.toJSON().description).toContain('Fantasy Points : 68.0');

    let selReply: unknown = null;
    await handleImpactSelectMenu({
      customId: `blitz_impact:${m.id}:pick`,
      guildId: 'g1',
      values: ['u1'],
      client: { users: { fetch: async () => ({ username: 'u1', displayName: 'U1', displayAvatarURL: () => '' }) } },
      message: { content: rawPayload.content },
      deferReply: async () => {},
      editReply: async (p: unknown) => { selReply = p; },
    } as never, store);
    expect((selReply as { embeds: Array<{ toJSON(): { author?: { name?: string } } }> }).embeds[0]?.toJSON().author?.name).toContain("Impact!");

    let msgReply: unknown = null;
    const replied = await handleImpactMessageReply({
      author: { id: 'u1', bot: false, username: 'u1', displayAvatarURL: () => '' },
      guildId: 'g1',
      content: 'impact',
      reference: { messageId: 'raw1' },
      mentions: { users: { first: () => undefined } },
      client: { users: { fetch: async () => ({ username: 'u1', displayName: 'Spil', displayAvatarURL: () => '' }) } },
      channel: { messages: { fetch: async () => ({ content: rawPayload.content, components: [] }) } },
      reply: async (p: unknown) => { msgReply = p; },
    } as never, store);
    expect(replied).toBe(true);
    expect((msgReply as { embeds: Array<{ toJSON(): { image?: { url?: string } } }> }).embeds[0]?.toJSON().image?.url).toBe('attachment://match_impact.jpg');
    await store.close();
  });

  it('formats /cd onto separate clean lines and preserves proper spacing in match prompts', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    let cdReply: unknown = null;
    await handleBalanceOrClaimCommand({
      guildId: 'g1',
      commandName: 'cd',
      user: { id: 'u1', username: 'u1', displayName: 'Tester', displayAvatarURL: () => 'https://cdn.example.com/a.png' },
      options: { getUser: () => null },
      reply: async (p: unknown) => { cdReply = p; },
    } as never, store);
    const cdDesc = (cdReply as { embeds: Array<{ toJSON(): { description?: string } }> }).embeds[0]!.toJSON().description!;
    expect(cdDesc).toContain("☀️ **Daily Reward** (`/daily`)\n✅");
    expect(cdDesc).toContain('\n\n📅 **Weekly Reward**');
    expect(cdDesc).toContain('\n\n🤝 **Give Transfer**');
    expect(cdDesc).toContain('\n\n──────────────────────\n🔥 **Daily Streak:**');

    const m = createFullMatch('u1');
    m.status = 'IN_PROGRESS';
    m.turn = 2;
    m.subPhase = 'DUEL';
    m.duel = { kind: 'MID_VS_MID', possessingTeam: 1, possessionRole: 'MID', facingRole: 'MID', keepUpgrade: null, possessionChoice: null, facingChoice: null };
    const duelPrompt = buildActivePhasePayload(m, Math.floor(Date.now() / 1000) + 60)!;
    expect(duelPrompt.embeds[0]?.toJSON().description).toContain('\n\n⏱️ ');

    const outcome = buildTurnOutcomePayload(m, { ok: true, events: ['⚡ **Player_u2** dribbles! *(🛡️ Player_u5 guessed **Pass**)*'] }, null);
    expect(outcome.content).toContain('\n\n🛡️ Player_u5 guessed **Pass**');
    await store.close();
  });
});
