import type { ChatInputCommandInteraction, StringSelectMenuInteraction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { getSlashCommandJson } from '../src/discord/commands.js';
import {
  LEADERBOARD_CATEGORIES,
  buildLeaderboardPayload,
  handleLeaderboardCommand,
  handleLeaderboardSelect,
} from '../src/discord/leaderboardCommands.js';
import { renderLeaderboardCard } from '../src/renderers/leaderboardCanvas.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { createFullMatch, makeUser } from './helpers.js';

describe('Neon Blitz Visual Leaderboard, Matches Played & Interactive Dropdown (plus /playercard removal)', () => {
  it('removes /playercard slash command and registers all 14 /leaderboard categories including matches_played', () => {
    const cmds = getSlashCommandJson();
    expect(cmds.some((c) => c.name === 'playercard')).toBe(false);

    const lb = cmds.find((c) => c.name === 'leaderboard');
    expect(lb).toBeDefined();
    const metricOpt = (lb?.options?.[0] as { choices?: Array<{ name: string; value: string }> })?.choices ?? [];
    expect(metricOpt.some((c) => c.value === 'matches_played' && c.name === 'Matches Played')).toBe(true);
    expect(metricOpt.some((c) => c.value === 'impact')).toBe(false);
    expect(LEADERBOARD_CATEGORIES.length).toBe(13);
    expect(LEADERBOARD_CATEGORIES.some((c) => c.key === 'matches_played')).toBe(true);
    expect(LEADERBOARD_CATEGORIES.some((c) => c.key === 'impact')).toBe(false);
  });

  it('sorts matches_played, renders Neon Blitz leaderboard WebP cards, and swaps cleanly via dropdown', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();

    // Player u2 plays 3 matches, u1 plays 2 matches with high goals
    for (let i = 1; i <= 3; i++) {
      const m = createFullMatch('u2');
      m.id = `lb-m-${i}`;
      if (i > 2) {
        m.slots[1] = { slot: 1, team: 1, position: 'ATK', userId: 'u99', username: 'u99', displayName: 'u99', warningCard: false, wasSubbedIn: false };
        delete m.stats.u1;
      } else {
        m.stats.u1!.goals = 4;
      }
      await store.recordCompletedMatch(m);
    }

    const byMatches = await store.getLeaderboard('g1', 'matches_played', 10);
    expect(byMatches[0]?.matchesPlayed).toBe(3);

    const replies: unknown[] = [];
    const cmd = {
      guildId: 'g1',
      guild: { name: 'Blitz Elite Server' },
      user: makeUser('u1'),
      client: {
        users: { cache: new Map(), fetch: vi.fn(async () => null) },
        user: { displayAvatarURL: () => 'https://cdn.discordapp.com/bot.png' },
      },
      options: { getString: () => null },
      deferReply: vi.fn(async () => {}),
      editReply: vi.fn(async (p: unknown) => { replies.push(p); }),
    } as unknown as ChatInputCommandInteraction;

    await handleLeaderboardCommand(cmd, store);
    const first = replies[0] as Awaited<ReturnType<typeof buildLeaderboardPayload>>;
    expect(first.embeds[0]!.toJSON().title).toContain('Global Rank Points');
    expect(first.embeds[0]!.toJSON().image?.url).toContain('leaderboard_rank_points.webp');
    expect(first.files[0]!.name).toBe('leaderboard_rank_points.webp');
    expect((first.files[0]!.attachment as Buffer).subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(first.components).toHaveLength(1);

    // Dropdown switch to Matches Played updates the card & active menu option in-place
    const selectEdits: unknown[] = [];
    const sel = {
      guildId: 'g1',
      guild: { name: 'Blitz Elite Server' },
      customId: 'blitz_lb:metric',
      values: ['matches_played'],
      client: {
        users: { cache: new Map(), fetch: vi.fn(async () => null) },
        user: { displayAvatarURL: () => 'https://cdn.discordapp.com/bot.png' },
      },
      deferUpdate: vi.fn(async () => {}),
      editReply: vi.fn(async (p: unknown) => { selectEdits.push(p); }),
    } as unknown as StringSelectMenuInteraction;

    await handleLeaderboardSelect(sel, store);
    const second = selectEdits[0] as Awaited<ReturnType<typeof buildLeaderboardPayload>>;
    expect(second.embeds[0]!.toJSON().title).toContain('Matches Played');
    expect(second.embeds[0]!.toJSON().author?.name).toContain('Most Matches Completed');
    expect(second.embeds[0]!.toJSON().image?.url).toContain('leaderboard_matches_played.webp');

    // Empty state card also renders valid WebP
    const emptyBuf = await renderLeaderboardCard({
      title: 'Matches Played',
      subtitle: 'Most Matches Completed',
      guildName: 'Empty Guild',
      metric: 'matches_played',
      rows: [],
    });
    expect(emptyBuf.subarray(0, 4).toString('ascii')).toBe('RIFF');

    await store.close();
  });
});
