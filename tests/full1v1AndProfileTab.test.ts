import type { Client, StringSelectMenuInteraction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { getSlashCommandJson } from '../src/discord/commands.js';
import { buildActivePhasePayload } from '../src/discord/turnEmbeds.js';
import { buildMinigameProfilePayload, handleProfileTabSelect } from '../src/discord/minigameProfileEmbeds.js';
import { buildProfileDisplayPayload } from '../src/discord/profileEmbeds.js';
import { applyPostMatchEconomyAndRewards } from '../src/discord/matchPostEffects.js';
import { formatMatchTypeBadge } from '../src/engine/matchVisibility.js';
import {
  chooseTossOption, createSolo1v1Match, joinMatch, leaveMatch, performToss,
  startMatch, submitDuelChoice, submitKickoff, submitSaveAttempt, submitShotChoice, swapPlayers,
} from '../src/engine/stateMachine.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { makeUser } from './helpers.js';

describe('1v1 Full Match (Solo 3-Pos) & Profile Main/Minigame Dropdown', () => {
  it('registers /minigame and /penalty wagers cleanly', () => {
    const cmds = getSlashCommandJson();
    const mini = cmds.find((c) => c.name === 'minigame');
    expect(mini?.options?.map((o) => o.name)).toEqual(['penalty', 'arcade', 'full1v1']);
    const pen = cmds.find((c) => c.name === 'penalty');
    expect(pen?.options?.some((o) => o.name === 'bet')).toBe(true);
  });

  it('plays 1v1 Full Match (1 user controls ATK/MID/DEF), skips Ranked RP, and pays 80% wager pot', async () => {
    const p1 = makeUser('u1');
    const p2 = makeUser('u2');
    const m = createSolo1v1Match({
      id: 's1v1', guildId: 'g1', channelId: 'c1', player1: p1, player2: p2, mode: 'Classic', betPerPlayer: 50_000,
    });
    expect(m.status).toBe('READY');
    expect(formatMatchTypeBadge(m)).toBe('Classic 1v1 • Casual');
    expect(m.slots[1]?.userId).toBe('u1');
    expect(m.slots[2]?.userId).toBe('u1');
    expect(m.slots[3]?.userId).toBe('u1');
    expect(m.slots[4]?.userId).toBe('u2');
    expect(m.slots[5]?.userId).toBe('u2');
    expect(m.slots[6]?.userId).toBe('u2');
    expect(joinMatch(m, makeUser('u3')).ok).toBe(false);
    expect(leaveMatch(m, 'u1').ok).toBe(true); // note: slash command guards block leave cleanly

    const m2 = createSolo1v1Match({ id: 's1v2', guildId: 'g1', channelId: 'c1', player1: p1, player2: p2, mode: 'Classic', betPerPlayer: 50_000 });
    performToss(m2, 'u1', () => 0.1);
    chooseTossOption(m2, 'u1', 'CENTRE');
    startMatch(m2, 'u1');

    submitKickoff(m2, 'u1', 'PASS_TO_MID');
    const midPrompt = buildActivePhasePayload(m2, 99999)!;
    expect(midPrompt.embeds[0]?.toJSON().description).toContain('`MID`');
    submitDuelChoice(m2, 'u1', 'POSSESSION', 'PASS_TO_ATK');
    submitDuelChoice(m2, 'u2', 'FACING', 'DRIBBLE');
    submitDuelChoice(m2, 'u1', 'POSSESSION', 'DRIBBLE');
    submitDuelChoice(m2, 'u2', 'FACING', 'LONG_SHOT');
    const shootPrompt = buildActivePhasePayload(m2, 99999)!;
    expect(shootPrompt.embeds[0]?.toJSON().author?.name).toContain('(ATK)');

    submitShotChoice(m2, 'u1', 'Finesse');
    expect(buildActivePhasePayload(m2, 99999)?.embeds[0]?.toJSON().author?.name).toContain('(DEF)');
    submitSaveAttempt(m2, 'u2', 'Top Left');
    submitSaveAttempt(m2, 'u2', 'Top Right');
    const goal = submitSaveAttempt(m2, 'u2', 'Chip');
    expect(goal.triggeredGoal?.scoringTeam).toBe(1);
    // Self-pass before goal does NOT award free self-assist!
    expect(m2.stats.u1?.assists).toBe(0);
    expect(m2.stats.u1?.goals).toBe(1);

    m2.status = 'FINISHED';
    m2.finishedAt = Date.now();
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    await store.economy.setEconomyBalance('g1', 'u1', { cash: 50_000 });
    await store.economy.setEconomyBalance('g1', 'u2', { cash: 50_000 });
    expect((await store.economy.escrowMinigameWager('g1', 'u1', 'u2', 50_000)).ok).toBe(true);

    const sent: Array<{ content?: string }> = [];
    await store.recordCompletedMatch(m2);
    await applyPostMatchEconomyAndRewards(store, { send: async (p: unknown) => { sent.push(p as { content?: string }); return { id: 'x' }; } } as never, m2);

    // 80k awarded to u1; 20k sunk; zero career RP/stats written!
    expect((await store.economy.getEconomy('g1', 'u1')).cash).toBe(80_000);
    expect((await store.economy.getEconomy('g1', 'u2')).cash).toBe(0);
    expect(await store.getPlayerStats('g1', 'u1')).toBeNull();
    const ms1 = await store.economy.getMinigameStats('g1', 'u1');
    expect(ms1?.full1v1Wins).toBe(1);
    expect(ms1?.full1v1Goals).toBe(1);
    expect(ms1?.wagerNetBfc).toBe(30_000);
    expect(sent[0]?.content).toContain('80,000');

    // Profile Main vs Minigame dropdown toggle
    const prof = await store.getProfile('g1', 'u1');
    const mainDisp = await buildProfileDisplayPayload({
      guildId: 'g1', userId: 'u1', username: 'p1', discordAvatarUrl: 'https://cdn.example.com/a.png',
      stats: null, profile: prof,
    });
    const menu = mainDisp.components[0]!.toJSON().components[0] as { custom_id: string; options: Array<{ value: string; default?: boolean }> };
    expect(menu.custom_id).toBe('blitz_profile:tab:u1');
    expect(menu.options.find((o) => o.value === 'main')?.default).toBe(true);

    let updated: Record<string, unknown> | null = null;
    await handleProfileTabSelect(
      {
        customId: 'blitz_profile:tab:u1', guildId: 'g1', values: ['minigame'],
        deferUpdate: async () => {},
        editReply: async (p: unknown) => { updated = p as Record<string, unknown>; },
      } as unknown as StringSelectMenuInteraction,
      store,
      { user: { displayAvatarURL: () => '' }, users: { fetch: async () => ({ username: 'p1', displayName: 'Player_u1', displayAvatarURL: () => '' }) } } as unknown as Client,
    );
    const minEmbed = (updated!.embeds as Array<{ toJSON(): { fields?: Array<{ name: string; value: string }> } }>)[0]!.toJSON();
    expect(minEmbed.fields?.some((f) => f.name.includes('1v1 Full Match') && f.value.includes('**1**/**0**/**0**'))).toBe(true);
    expect(buildMinigameProfilePayload({
      guildId: 'g1', userId: 'u1', username: 'p1', discordAvatarUrl: '', profile: prof, minigameStats: ms1,
    }).components[0]!.toJSON().components[0]).toBeTruthy();
    void swapPlayers;
    await store.close();
  });
});
