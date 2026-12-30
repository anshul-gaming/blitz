import { describe, expect, it } from 'vitest';
import { getSlashCommandJson } from '../src/discord/commands.js';
import { executeMatchCommand } from '../src/discord/matchCommands.js';
import { PenaltyDuelController } from '../src/discord/penaltyDuelController.js';
import {
  buildFinalShootoutResultEmbed,
  buildTossOrderPayload,
  buildTurnPromptPayload,
} from '../src/discord/penaltyDuelEmbeds.js';
import { getPenaltyComboGifUrl } from '../src/engine/defaultGifs.js';
import {
  choosePenaltyDuelOrder,
  createPenaltyDuel,
  forceResolvePenaltyDuelTimeout,
  respondPenaltyDuelChallenge,
  submitPenaltyDuelSave,
  submitPenaltyDuelShot,
} from '../src/engine/penaltyDuelEngine.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { makeUser } from './helpers.js';

describe('1v1 /penalty Shootout (Toss, Order, Dropdowns, 9 Combo GIFs, Result UI)', () => {
  it('handles challenge, Coin Toss -> Start First/Second, Best-of-5 clinch, Sudden Death, and Final Result formatting', async () => {
    const cmds = getSlashCommandJson();
    expect(cmds.find((c) => c.name === 'penalty')).toBeDefined();

    const p1 = makeUser('u101');
    const p2 = makeUser('u202');
    const rejectDuel = createPenaltyDuel({ id: 'pen1', guildId: 'g1', channelId: 'c1', challenger: p1, opponent: p2 });
    expect(respondPenaltyDuelChallenge(rejectDuel, 'u101', true).ok).toBe(false);
    expect(respondPenaltyDuelChallenge(rejectDuel, 'u202', false).ok).toBe(true);
    expect(rejectDuel.status).toBe('CANCELLED');

    // Accept -> Coin Toss -> P2 wins toss and picks Second -> P1 kicks 1st
    const duel = createPenaltyDuel({ id: 'pen2', guildId: 'g1', channelId: 'c1', challenger: p1, opponent: p2 });
    const accRes = respondPenaltyDuelChallenge(duel, 'u202', true, () => 0.9);
    expect(accRes.ok).toBe(true);
    expect(duel.status).toBe('ACTIVE');
    expect(duel.stage).toBe('TOSS_ORDER');
    expect(duel.tossWinnerSlot).toBe(2);
    expect(choosePenaltyDuelOrder(duel, 'u101', 'FIRST').ok).toBe(false);
    expect(choosePenaltyDuelOrder(duel, 'u202', 'SECOND').ok).toBe(true);
    expect(duel.firstKickerSlot).toBe(1);
    expect(duel.stage).toBe('STRIKER_PICK');

    for (let r = 1; r <= 3; r++) {
      expect(submitPenaltyDuelShot(duel, 'u202', 'LEFT').ok).toBe(false);
      expect(submitPenaltyDuelShot(duel, 'u101', 'LEFT').ok).toBe(true);
      expect(submitPenaltyDuelSave(duel, 'u101', 'RIGHT').ok).toBe(false);
      expect(submitPenaltyDuelSave(duel, 'u202', 'RIGHT').finished).toBe(false);
      expect(submitPenaltyDuelShot(duel, 'u202', 'CENTRE').ok).toBe(true);
      const s2 = submitPenaltyDuelSave(duel, 'u101', 'CENTRE');
      expect(s2.kickResult?.scored).toBe(false);
      expect(s2.finished).toBe(r === 3);
    }
    expect(duel.winnerSlot).toBe(1);

    const finalJson = buildFinalShootoutResultEmbed(duel).toJSON();
    expect(finalJson.title).toBe('🏁 Penalty Shootout Over!');
    expect(finalJson.description).toContain('`1st` ✅');
    expect(finalJson.description).toContain('**1st Pen**');
    expect(finalJson.description).toContain('**3rd Pen**');
    expect(finalJson.description).toContain('❌');

    // Sudden Death after 5-5 tie (slot 2 kicks first)
    const sd = createPenaltyDuel({ id: 'pen3', guildId: 'g1', channelId: 'c1', challenger: p1, opponent: p2 });
    respondPenaltyDuelChallenge(sd, 'u202', true, () => 0.1);
    choosePenaltyDuelOrder(sd, 'u101', 'SECOND'); // P2 kicks 1st
    expect(sd.turnSlot).toBe(2);
    for (let r = 1; r <= 5; r++) {
      submitPenaltyDuelShot(sd, 'u202', 'LEFT');
      submitPenaltyDuelSave(sd, 'u101', 'RIGHT');
      submitPenaltyDuelShot(sd, 'u101', 'LEFT');
      expect(submitPenaltyDuelSave(sd, 'u202', 'RIGHT').finished).toBe(false);
    }
    expect(sd.round).toBe(6);
    submitPenaltyDuelShot(sd, 'u202', 'RIGHT');
    expect(submitPenaltyDuelSave(sd, 'u101', 'LEFT').finished).toBe(false);
    submitPenaltyDuelShot(sd, 'u101', 'RIGHT');
    const sdEnd = submitPenaltyDuelSave(sd, 'u202', 'RIGHT');
    expect(sdEnd.finished).toBe(true);
    expect(sd.winnerSlot).toBe(2);

    // Timeout on TOSS_ORDER defaults cleanly to Start First
    const to = createPenaltyDuel({ id: 'pen4', guildId: 'g1', channelId: 'c1', challenger: p1, opponent: p2 });
    respondPenaltyDuelChallenge(to, 'u202', true, () => 0.8);
    expect(forceResolvePenaltyDuelTimeout(to).ok).toBe(true);
    expect(to.stage).toBe('STRIKER_PICK');
    expect(to.firstKickerSlot).toBe(2);
  });

  it('verifies all 9 shot->dive GIF combinations and drives select menus cleanly through Controller', async () => {
    expect(getPenaltyComboGifUrl('LEFT', 'LEFT')).toBe('https://cdn.imgchest.com/files/eed90cc4cf4d.gif');
    expect(getPenaltyComboGifUrl('LEFT', 'CENTRE')).toBe('https://cdn.imgchest.com/files/80851f1cb5e4.gif');
    expect(getPenaltyComboGifUrl('LEFT', 'RIGHT')).toBe('https://cdn.imgchest.com/files/80851f1cb5e4.gif');
    expect(getPenaltyComboGifUrl('CENTRE', 'LEFT')).toBe('https://cdn.imgchest.com/files/80851f1cb5e4.gif');
    expect(getPenaltyComboGifUrl('CENTRE', 'CENTRE')).toBe('https://cdn.imgchest.com/files/a534902ae81c.gif');
    expect(getPenaltyComboGifUrl('CENTRE', 'RIGHT')).toBe('https://cdn.imgchest.com/files/80851f1cb5e4.gif');
    expect(getPenaltyComboGifUrl('RIGHT', 'LEFT')).toBe('https://cdn.imgchest.com/files/9d7ef1c2f661.gif');
    expect(getPenaltyComboGifUrl('RIGHT', 'CENTRE')).toBe('https://cdn.imgchest.com/files/6a4ec60a90a0.gif');
    expect(getPenaltyComboGifUrl('RIGHT', 'RIGHT')).toBe('https://cdn.imgchest.com/files/e5f98a53daf4.gif');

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

    expect(
      await ctrl.handleTextResponse({
        author: { id: 'u202', bot: false },
        guildId: 'g1',
        channelId: 'ch1',
        content: 'accept',
      } as never),
    ).toBe(true);

    const live = ctrl.activeDuels.get('ch1')!;
    expect(live.stage).toBe('TOSS_ORDER');
    expect(buildTossOrderPayload(live, 99999).components[0]!.toJSON().components).toHaveLength(2);
    const tossWinnerId = live.tossWinnerSlot === 1 ? 'u101' : 'u202';
    await ctrl.handleButton({
      customId: `pen1v1:${live.id}:order:FIRST`,
      channelId: 'ch1',
      user: { id: tossWinnerId },
      deferred: false,
      replied: false,
      deferUpdate: async () => {},
      editReply: async () => {},
      followUp: async () => {},
    } as never);
    expect(live.stage).toBe('STRIKER_PICK');

    const strikerSelect = buildTurnPromptPayload(live, 99999).components[0]!.toJSON().components[0] as { type: number; options: unknown[] };
    expect(strikerSelect.type).toBe(3);
    expect(strikerSelect.options).toHaveLength(3);

    await ctrl.handleSelectMenu({
      customId: `pen1v1:${live.id}:shot`,
      channelId: 'ch1',
      user: { id: tossWinnerId },
      values: ['RIGHT'],
      deferred: false,
      replied: false,
      deferUpdate: async () => {},
      editReply: async () => {},
      followUp: async () => {},
    } as never);
    expect(live.stage).toBe('DEF_PICK');

    const keeperId = tossWinnerId === 'u101' ? 'u202' : 'u101';
    await ctrl.handleSelectMenu({
      customId: `pen1v1:${live.id}:save`,
      channelId: 'ch1',
      user: { id: keeperId },
      values: ['CENTRE'],
      deferred: false,
      replied: false,
      deferUpdate: async () => {},
      editReply: async () => {},
      followUp: async () => {},
    } as never);

    expect(live.history).toHaveLength(1);
    const lastOutcome = sent[sent.length - 2] as { embeds: Array<{ toJSON(): { image?: { url?: string }; description?: string } }> };
    expect(lastOutcome.embeds[0]?.toJSON().image?.url).toBe('https://cdn.imgchest.com/files/6a4ec60a90a0.gif');
    expect(lastOutcome.embeds[0]?.toJSON().description).toContain('`1st` ✅');

    ctrl.clearAllTimers();
    const expDuel = createPenaltyDuel({ id: 'exp', guildId: 'g1', channelId: 'c2', challenger: makeUser('u101'), opponent: makeUser('u202') });
    expect(forceResolvePenaltyDuelTimeout(expDuel).finished).toBe(true);
    expect(expDuel.status).toBe('CANCELLED');

    // /yeet cancels an active 1v1 penalty shootout when opponent goes AFK, blocks outsider
    await ctrl.handleSlashCommand({
      guildId: 'g1',
      channelId: 'ch_yeet',
      user: { id: 'u101', username: 'p1', displayName: 'P1', displayAvatarURL: () => '' },
      options: { getUser: () => ({ id: 'u202', username: 'p2', displayName: 'P2', bot: false, displayAvatarURL: () => '' }) },
      reply: async () => {},
      fetchReply: async () => ({ id: 'chal2' }),
    } as never);
    expect(ctrl.activeDuels.has('ch_yeet')).toBe(true);

    let outsiderMsg = '';
    await ctrl.handleYeetCommand({
      guildId: 'g1',
      channelId: 'ch_yeet',
      user: { id: 'u999' },
      deferred: false,
      replied: false,
      reply: async (p: { content?: string }) => { outsiderMsg = p.content ?? ''; },
    } as never);
    expect(outsiderMsg).toContain('Only the 1v1 penalty participants');
    expect(ctrl.activeDuels.has('ch_yeet')).toBe(true);

    let yeetedPayload: { content?: string; embeds?: Array<{ toJSON(): { title?: string; description?: string } }> } | null = null;
    await executeMatchCommand({ matches: new Map(), penaltyDuels: ctrl, store, ownerIds: new Set() } as never, {
      commandName: 'yeet',
      guildId: 'g1',
      channelId: 'ch_yeet',
      user: { id: 'u202' },
      deferred: true,
      replied: false,
      editReply: async (p: NonNullable<typeof yeetedPayload>) => { yeetedPayload = p; },
      deleteReply: async () => {},
      followUp: async () => {},
    } as never);
    expect(ctrl.activeDuels.has('ch_yeet')).toBe(false);
    expect(yeetedPayload?.content).toBe('');
    const embJson = yeetedPayload?.embeds?.[0]?.toJSON();
    expect(`${embJson?.title ?? ''} ${embJson?.description ?? ''}`).toContain('1v1 Penalty Shootout yeeted');

    await store.close();
  });
});
