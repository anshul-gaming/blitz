import { describe, expect, it } from 'vitest';
import { handleGifCommand } from '../src/discord/adminCommands.js';
import { handleBotAdminCommand } from '../src/discord/botAdminCommands.js';
import { sendCustomCelebrationMessage } from '../src/discord/celebrationHelper.js';
import { getSlashCommandJson } from '../src/discord/commands.js';
import { handleGiftAvatarAutocomplete, handleGiftCommand } from '../src/discord/giftCommands.js';
import { GLOBAL_ASSET_GUILD_ID } from '../src/discord/gifHelper.js';
import { buildGifListMessageBatches } from '../src/discord/gifListHelper.js';
import { sendTurnOutcomeToChannel } from '../src/discord/matchPostEffects.js';
import { GIF_EVENT_GROUPS } from '../src/engine/constants.js';
import { getRatingTierColors } from '../src/renderers/broadcastTheme.js';
import { renderImpactCardV2, renderTeamRatingsCard } from '../src/renderers/broadcastPlayerCanvas.js';
import { renderLegacyRatingBox } from '../src/renderers/profileCardCanvas.js';
import { buildRatingsBreakdownPayloads } from '../src/discord/matchPreGameEmbeds.js';
import { hasBotPermission } from '../src/discord/permissionHelper.js';
import { calculateMatchRating } from '../src/engine/matchStats.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { createFullMatch } from './helpers.js';

function fakeGiftCmd(params: {
  cmd: string;
  userId: string;
  sub?: string;
  strings?: Record<string, string>;
  integers?: Record<string, number>;
  booleans?: Record<string, boolean>;
  users?: Record<string, { id: string; username?: string; bot?: boolean; displayAvatarURL?: () => string }>;
  attachment?: { url: string } | null;
}) {
  let reply: unknown = null;
  const assign = (p: unknown) => { reply = p; };
  return {
    commandName: params.cmd,
    guildId: 'g1',
    user: { id: params.userId, username: params.userId },
    options: {
      getSubcommand: () => params.sub ?? '',
      getString: (k: string) => params.strings?.[k] ?? null,
      getInteger: (k: string) => params.integers?.[k] ?? null,
      getBoolean: (k: string) => params.booleans?.[k] ?? null,
      getUser: (k: string) => params.users?.[k] ?? null,
      getAttachment: () => params.attachment ?? null,
    },
    deferReply: async () => {},
    editReply: async (p: unknown) => assign(p),
    reply: async (p: unknown) => assign(p),
    getLastReply: () => reply,
  };
}

describe('/giftcoins, /giftavatar, Manual Power Toggle & 2-Embed Team /ratings', () => {
  it('registers /giftcoins and /giftavatar, restricts to Owner + manually granted Gift staff, and allows power changes anytime', async () => {
    const names = getSlashCommandJson().map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining(['giftcoins', 'giftavatar']));

    const store = new SqliteMatchStore(':memory:');
    await store.init();
    await store.economy.upsertCustomShopItem('g1', {
      kind: 'avatar', key: 'messi_goat', name: 'Messi GOAT', priceBsc: 5000, description: 'Avatar', assetPath: 'https://cdn.example.com/messi.png',
    }, 'owner1');
    const owners = new Set(['owner1']);
    const targetUser = { id: 'p1', username: 'p1', bot: false, displayAvatarURL: () => 'https://cdn.example.com/p1.png' };

    // Initially unauthorized user (and un-granted duos) cannot gift
    const denied = fakeGiftCmd({ cmd: 'giftcoins', userId: 'duos', integers: { amount: 5000 }, users: { player: targetUser } });
    await handleGiftCommand(denied as never, store, owners);
    expect(JSON.stringify(denied.getLastReply())).toContain('Bot Owner');

    // Owner can gift coins & avatar directly
    const ownerGift = fakeGiftCmd({
      cmd: 'giftcoins', userId: 'owner1', integers: { amount: 100000, tokens: 10 }, strings: { note: 'Tourney winner' }, users: { player: targetUser },
    });
    await handleGiftCommand(ownerGift as never, store, owners);
    const econ = await store.economy.getEconomy('g1', 'p1');
    expect(econ.cash).toBe(105000);
    expect(econ.tokens).toBe(10);

    // Owner grants Gift access manually to Duos via /botadmin grant
    const grant = fakeGiftCmd({
      cmd: 'botadmin', sub: 'grant', userId: 'owner1', strings: { access: 'gift' }, users: { user: { id: 'duos', bot: false } },
    });
    await handleBotAdminCommand(grant as never, store, owners);
    expect(await hasBotPermission('g1', 'duos', 'gift', store, owners)).toBe(true);

    // Autocomplete lists shop avatars and Duos gifts & equips Messi GOAT
    let ac: Array<{ value: string }> = [];
    await handleGiftAvatarAutocomplete({
      guildId: 'g1', options: { getFocused: () => ({ value: 'messi' }) }, respond: async (v: Array<{ value: string }>) => { ac = v; },
    } as never, store);
    expect(ac.some((c) => c.value === 'messi_goat')).toBe(true);

    const duosGiftAv = fakeGiftCmd({ cmd: 'giftavatar', userId: 'duos', strings: { avatar: 'messi_goat' }, users: { player: targetUser } });
    await handleGiftCommand(duosGiftAv as never, store, owners);
    expect((await store.getProfile('g1', 'p1')).avatarUrl).toBe('https://cdn.example.com/messi.png');
    expect(await store.economy.hasInventoryItem('g1', 'p1', 'avatar', 'messi_goat')).toBe(true);

    // Owner revokes Duos's gift power manually later
    const revoke = fakeGiftCmd({
      cmd: 'botadmin', sub: 'revoke', userId: 'owner1', strings: { access: 'gift' }, users: { user: { id: 'duos', bot: false } },
    });
    await handleBotAdminCommand(revoke as never, store, owners);
    expect(await hasBotPermission('g1', 'duos', 'gift', store, owners)).toBe(false);

    const deniedAfter = fakeGiftCmd({ cmd: 'giftavatar', userId: 'duos', strings: { avatar: 'https://cdn.example.com/x.png' }, users: { player: targetUser } });
    await handleGiftCommand(deniedAfter as never, store, owners);
    expect(JSON.stringify(deniedAfter.getLastReply())).toContain('Bot Owner');
    await store.close();
  });

  it('builds exactly 2 Team embeds (Team 1 and Team 2) for /ratings with crisp rating PNGs', async () => {
    const m = createFullMatch('u1');
    m.stats.u1!.goals = 2;
    m.stats.u2!.assists = 1;
    m.stats.u5!.saves = 2;

    const payload = (await buildRatingsBreakdownPayloads(m))!;
    expect(payload.embeds).toHaveLength(2);
    expect(payload.embeds[0]!.toJSON().title).toContain(m.teams[1].name);
    expect(payload.embeds[1]!.toJSON().title).toContain(m.teams[2].name);
    expect(payload.embeds[0]!.toJSON().image?.url).toBe('attachment://ratings_team1.png');
    expect(payload.embeds[1]!.toJSON().image?.url).toBe('attachment://ratings_team2.png');
    expect(payload.files.map((f) => f.name)).toEqual(['ratings_team1.png', 'ratings_team2.png']);

    const single = (await buildRatingsBreakdownPayloads(m, 'u1'))!;
    expect(single.embeds).toHaveLength(1);
    expect(single.embeds[0]!.toJSON().image?.url).toBe('attachment://match_impact.jpg');

    const png = renderTeamRatingsCard({
      players: [
        { roleLabel: 'Team 1 Attacker', displayName: 'og_vishnu', rating: 5.8 },
        { roleLabel: 'Team 1 Midfielder', displayName: '_hisam_aemeath_', rating: 5.8 },
        { roleLabel: 'Team 1 Defender', displayName: 'VeryLongDiscordUsernameExceedingLimit1234', rating: 7.4 },
        { roleLabel: 'Team 1 Winger', displayName: 'cyan_star', rating: 8.5 },
        { roleLabel: 'Team 1 Striker', displayName: 'perfect_ten', rating: 10.0 },
      ],
    });
    expect(png.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    expect(getRatingTierColors(5.5).accent).toBe('#dc2626');
    expect(getRatingTierColors(6.5).accent).toBe('#d97706');
    expect(getRatingTierColors(7.5).accent).toBe('#16a34a');
    expect(getRatingTierColors(8.5).accent).toBe('#06b6d4');
    expect(getRatingTierColors(9.4).accent).toBe('#3b82f6');
    expect(getRatingTierColors(10.0).accent).toBe('#3b82f6');
    expect(renderLegacyRatingBox(10.0).subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect((await renderImpactCardV2({ stats: m.stats.u1!, displayName: 'Ten', teamName: 'T1' })).subarray(0, 4)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    );
  });

  it('splits /gif list safely under Discord 6000-char cap and sends custom celebrations separately', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();

    const longGifs: Record<string, string> = {};
    for (const grp of GIF_EVENT_GROUPS) {
      for (const k of grp.keys) {
        longGifs[k] = `https://cdn.example.com/very-long-path-segment/for-blitz-football/${k}/animation-asset-v2.gif`;
        await store.setGif(GLOBAL_ASSET_GUILD_ID, k, longGifs[k]!, 'owner1');
      }
    }

    const batches = buildGifListMessageBatches(longGifs);
    expect(batches.length).toBeGreaterThan(1);
    for (const batch of batches) {
      const totalChars = batch.reduce((sum, emb) => {
        const j = emb.toJSON();
        const fieldsChars = (j.fields ?? []).reduce((s, f) => s + f.name.length + f.value.length, 0);
        return sum + (j.title?.length ?? 0) + (j.description?.length ?? 0) + fieldsChars;
      }, 0);
      expect(totalChars).toBeLessThan(6000);
      for (const emb of batch) {
        for (const f of emb.toJSON().fields ?? []) expect(f.value.length).toBeLessThanOrEqual(1024);
      }
    }

    const gifReplies: unknown[] = [];
    await handleGifCommand(
      {
        guildId: 'g1',
        user: { id: 'owner1' },
        options: { getSubcommand: () => 'list', getString: () => null, getAttachment: () => null },
        deferReply: async () => {},
        editReply: async (p: unknown) => gifReplies.push(p),
        followUp: async (p: unknown) => gifReplies.push(p),
      } as never,
      store,
      new Set(['owner1']),
    );
    expect(gifReplies.length).toBe(batches.length);

    await store.economy.setCelebUrl('g1', 'u1', 'goal_celeb_url', 'https://cdn.imgchest.com/files/customgoal.gif');
    await store.economy.setCelebUrl('g1', 'u1', 'hattrick_celeb_url', 'https://cdn.imgchest.com/files/customhat.gif');
    await store.economy.setCelebUrl('g1', 'u1', 'save_celeb_url', 'https://cdn.imgchest.com/files/customsave.gif');

    const sent: Array<{ content?: string; embeds?: Array<{ image?: { url?: string } }> }> = [];
    const channel = { send: async (p: unknown) => { sent.push(p as typeof sent[number]); return { id: 'm1' }; } };
    const m = createFullMatch('u1');
    m.status = 'IN_PROGRESS';
    m.turn = 10;
    m.slots[1]!.displayName = 'lynx02506';
    m.stats.u1!.goals = 1;
    m.timeline = [{ minute: 35, minuteLabel: "35'", kind: 'GOAL', team: 1, userId: 'u1', displayName: 'lynx02506' }];

    const goalRes = { ok: true, events: ['⚽ GOAL!!'], gifEvent: 'goal' as const, triggeredGoal: { scoringTeam: 1 as const, scorerId: 'u1', assistId: null, shotName: 'Top Right' } };
    await sendTurnOutcomeToChannel(store, channel as never, m, goalRes);
    await sendCustomCelebrationMessage(store, channel, m, goalRes);
    expect(sent[0]?.embeds?.[0]?.image?.url ?? JSON.stringify(sent[0])).toContain(longGifs.goal);
    expect(sent[1]?.content).toBe("# 35' ⚽ [lynx02506 Goal Celebration](https://cdn.imgchest.com/files/customgoal.gif)");

    m.stats.u1!.goals = 3;
    expect(await sendCustomCelebrationMessage(store, channel, m, goalRes)).toBe(true);
    expect(sent[2]?.content).toBe("# 35' 🎩 [lynx02506 Hat-Trick Celebration](https://cdn.imgchest.com/files/customhat.gif)");

    const saveRes = { ok: true, events: ['🧤 Saved!'], gifEvent: 'save' as const, actorUserId: 'u1' };
    expect(await sendCustomCelebrationMessage(store, channel, m, saveRes)).toBe(true);
    expect(sent[3]?.content).toContain('🧤 [lynx02506 Save Celebration](https://cdn.imgchest.com/files/customsave.gif)');
    await store.close();
  });
});
