import { describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { PostgresMatchStore, SqliteMatchStore } from '../src/storage/matchStore.js';
import { MATCH_CASH_PAYOUTS_ENABLED, computeMatchRewards, getIstDateKey, getIstWeekKey, getUtcDateKey } from '../src/engine/matchRewards.js';
import { BADGE_DEFS, BSC_EMOJI, normalizeShopItemKey, SHOP_CATALOG, computePlayerCardRatings, computeUnlockedMilestoneBadgeIds } from '../src/engine/shopCatalog.js';
import { formatMinutesSeconds, pickRandomVenue } from '../src/engine/venueHelper.js';
import { upgradeStockTenorGifs } from '../src/engine/defaultGifs.js';
import { applyPostMatchEconomyAndRewards, resolvePersonalizedCelebrationGif } from '../src/discord/matchPostEffects.js';
import { getSlashCommandJson } from '../src/discord/commands.js';
import { hasEconAdminPower } from '../src/discord/econAdminCommands.js';
import { grantBotAccess, hasBotPermission } from '../src/discord/permissionHelper.js';
import { handleShopAdminCommand } from '../src/discord/shopAdminCommands.js';
import { handleShopAutocomplete, handleShopAndInventoryCommand } from '../src/discord/shopCommands.js';
import { renderBadgesVaultCard } from '../src/renderers/badgesCardCanvas.js';
import { renderFutPlayerCard } from '../src/renderers/playerCardCanvas.js';
import { createFullMatch } from './helpers.js';

describe('Spectra Economy, Shop, Quests, Badges, Cards, Predictions & Fantasy', () => {
  it('handles economy balance, daily streaks, shop celebrations, and personalized goal/save GIFs', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();

    const econ0 = await store.economy.getEconomy('g1', 'u1', 1000);
    expect(econ0.cash).toBe(5000);

    const daily = await store.economy.claimPeriodReward('g1', 'u1', 'daily', 1000);
    expect(daily.ok).toBe(true);
    expect(daily.amount).toBe(1500);
    const dailyDup = await store.economy.claimPeriodReward('g1', 'u1', 'daily', 2000);
    expect(dailyDup.ok).toBe(false);
    expect(dailyDup.nextAt).toBeGreaterThan(2000);

    // Atomic purchase check (insufficient cash, success, already owned)
    const tooPoor = await store.economy.purchaseShopItem('g1', 'u1', 'avatar', 'olise', 30000, 2500);
    expect(tooPoor.ok).toBe(false);
    await store.economy.addCash('g1', 'u1', 30000);
    const bought = await store.economy.purchaseShopItem('g1', 'u1', 'avatar', 'olise', 30000, 2600);
    expect(bought.ok).toBe(true);
    const ownedAgain = await store.economy.purchaseShopItem('g1', 'u1', 'avatar', 'olise', 30000, 2700);
    expect(ownedAgain.alreadyOwned).toBe(true);

    // Personal celebrations override goal / hattrick / save fallback
    await store.economy.addCash('g1', 'u1', 500000);
    await store.economy.grantInventoryItem('g1', 'u1', 'celeb', 'goal_celeb');
    await store.economy.setCelebUrl('g1', 'u1', 'goal_celeb_url', 'https://cdn.imgchest.com/files/customgoal.gif');
    await store.economy.setCelebUrl('g1', 'u1', 'hattrick_celeb_url', 'https://cdn.imgchest.com/files/customhat.gif');
    await store.economy.setCelebUrl('g1', 'u1', 'save_celeb_url', 'https://cdn.imgchest.com/files/customsave.gif');

    const m = createFullMatch('u1');
    m.stats.u1!.goals = 1;
    expect(
      await resolvePersonalizedCelebrationGif(
        store,
        m,
        { ok: true, events: [], triggeredGoal: { scoringTeam: 1, scorerId: 'u1', assistId: null, shotName: 'Top Right' } },
        'https://fallback.gif',
      ),
    ).toBe('https://cdn.imgchest.com/files/customgoal.gif');

    m.stats.u1!.goals = 3;
    expect(
      await resolvePersonalizedCelebrationGif(
        store,
        m,
        { ok: true, events: [], triggeredGoal: { scoringTeam: 1, scorerId: 'u1', assistId: null, shotName: 'Top Right' } },
        'https://fallback.gif',
      ),
    ).toBe('https://cdn.imgchest.com/files/customhat.gif');

    expect(
      await resolvePersonalizedCelebrationGif(
        store,
        m,
        { ok: true, events: [], gifEvent: 'save', actorUserId: 'u1' },
        'https://fallback_save.gif',
      ),
    ).toBe('https://cdn.imgchest.com/files/customsave.gif');

    // Quests auto-progress & payout (5 random quests per player)
    const dateKey = getIstDateKey();
    const quests = await store.economy.getOrInitDailyQuests('g1', dateKey, 'u1');
    expect(quests.length).toBe(5);
    const done = await store.economy.applyQuestIncrements('g1', 'u1', dateKey, {
      goals: 20, assists: 20, saves: 20, dribbles: 20, passes: 30, shots: 20, possession_won: 30, matches: 20, wins: 20, clean_sheets: 20,
    });
    expect(done.length).toBe(5);

    // Badges & PlayerCard PNG
    await store.economy.addBadge('g1', 'u1', 'developer', 'u1');
    expect(await store.economy.getBadges('g1', 'u1')).toContain('developer');
    const cardRatings = computePlayerCardRatings({
      userId: 'u1', guildId: 'g1', username: 'Goku', matchesPlayed: 120, wins: 95, draws: 10, losses: 15,
      goals: 310, assists: 120, shotsTaken: 450, successfulDribbles: 380, passesCompleted: 500,
      possessionWon: 820, possessionLost: 200, saves: 40, interceptions: 190, tacklesWon: 140,
      foulsCommitted: 12, foulsEarned: 45, impactPoints: 1080, mvps: 50,
      penaltiesWon: 8, penaltiesLost: 1, penaltyGoals: 9, penaltySaves: 2,
      tournamentMatches: 10, tournamentGoals: 12, tournamentAssists: 5, tournamentSaves: 1,
    });
    expect(['ICON', 'TOTY', 'HERO']).toContain(cardRatings.tier);
    expect(computeUnlockedMilestoneBadgeIds({
      userId: 'u1', guildId: 'g1', username: 'Goku', matchesPlayed: 100, wins: 50, draws: 0, losses: 0,
      goals: 600, assists: 100, shotsTaken: 0, successfulDribbles: 0, passesCompleted: 0,
      possessionWon: 800, possessionLost: 0, saves: 0, interceptions: 0, tacklesWon: 0,
      foulsCommitted: 0, foulsEarned: 0, impactPoints: 0, mvps: 0,
      penaltiesWon: 0, penaltiesLost: 0, penaltyGoals: 0, penaltySaves: 0,
      tournamentMatches: 0, tournamentGoals: 0, tournamentAssists: 0, tournamentSaves: 0,
    })).toEqual(expect.arrayContaining(['goals_600', 'poss_800', 'veteran_100']));

    const png = await renderFutPlayerCard({
      username: 'Goku', avatarSrc: null, ratings: cardRatings, stats: null, badgeIds: ['owner', 'goals_600', 'poss_800'],
    });
    expect(png.subarray(1, 4).toString('ascii')).toBe('PNG');

    expect(BSC_EMOJI).toBe('<:bsc_coin:1586781491692830943>');
    expect(BADGE_DEFS.every((b) => b.emoji.startsWith('<:bs_'))).toBe(true);
    const vaultPng = await renderBadgesVaultCard({ username: 'Goku', unlockedIds: new Set(['owner', 'goals_600']) });
    expect(vaultPng.subarray(1, 4).toString('ascii')).toBe('PNG');

    // Predictions & Fantasy & Venue & Stock Tenor Upgrade
    const pred = await store.economy.createPrediction('g1', 'Brazil vs Norway', [{ prompt: 'Score', options: [] }, { prompt: 'ET?', options: [] }], 'u1');
    expect((await store.economy.submitPrediction('g1', pred.id, 'u2', ['2-1', 'No'])).ok).toBe(true);
    const resolved = await store.economy.resolvePrediction('g1', pred.id, ['2-1', 'No']);
    expect(resolved.ok).toBe(true);
    expect((await store.economy.getPredictionLeaderboard('g1'))[0]?.points).toBe(12);

    await store.economy.setFantasyEnabled('g1', true);
    await store.economy.saveFantasyTeam('g1', 'u1', 'Galacticos', ['u1', 'u2', 'u3']);
    const payouts = computeMatchRewards(m, 'u1');
    expect(payouts.length).toBe(6);
    await store.economy.applyFantasyMatchPoints('g1', { u1: 15, u2: 10, u3: 5 });
    expect((await store.economy.getFantasyLeaderboard('g1'))[0]?.totalPoints).toBe(30);

    expect(pickRandomVenue(() => 0.1).stadium.length).toBeGreaterThan(3);
    expect(formatMinutesSeconds(65000)).toBe('1m 05s');

    await store.setGif('g1', 'dribble', 'https://media1.tenor.com/m/old.gif', 'u1');
    expect(await upgradeStockTenorGifs(store, 'g1', 'u1')).toBeGreaterThanOrEqual(30);
    expect(await store.getGif('g1', 'dribble')).toContain('cdn.imgchest.com');

    // Per-match cash payout system is locked in codebase while quest/fantasy tracking still runs
    expect(MATCH_CASH_PAYOUTS_ENABLED).toBe(false);
    const balBeforeMatch = (await store.economy.getEconomy('g1', 'u4')).cash;
    const sentMessages: string[] = [];
    await applyPostMatchEconomyAndRewards(
      store,
      { send: async (payload: { content?: string }) => { if (payload.content) sentMessages.push(payload.content); } } as never,
      m,
    );
    const [dAfter, wAfter] = await Promise.all([
      store.economy.getUserQuests('g1', 'u4', getIstDateKey()),
      store.economy.getUserQuests('g1', 'u4', getIstWeekKey()),
    ]);
    const questRewardTotal = [...dAfter, ...wAfter].filter((q) => q.claimed).reduce((s, q) => s + q.rewardBsc, 0);
    expect((await store.economy.getEconomy('g1', 'u4')).cash).toBe(balBeforeMatch + questRewardTotal);
    expect(sentMessages.some((msg) => msg.includes('Match Payouts'))).toBe(false);
    void getUtcDateKey();

    // Top.gg voting starts locked, unlocks cleanly, enforces 12h cooldown, and can re-lock
    const lockedSet = await store.economy.getTopggSettings('g1');
    expect(lockedSet.unlocked).toBe(false);
    expect((await store.economy.claimTopggVoteReward('g1', 'u1', 10_000)).ok).toBe(false);
    await store.economy.updateTopggSettings('g1', { unlocked: true, rewardBsc: 2500, weekendBonus: false });
    const v1 = await store.economy.claimTopggVoteReward('g1', 'u1', 10_000);
    expect(v1.ok).toBe(true);
    expect(v1.amount).toBe(2500);
    const vDup = await store.economy.claimTopggVoteReward('g1', 'u1', 20_000);
    expect(vDup.ok).toBe(false);
    await store.economy.updateTopggSettings('g1', { unlocked: false });
    expect((await store.economy.getTopggSettings('g1')).unlocked).toBe(false);

    // Small-sample rating fix: 1-match player cannot spike straight to 99 OVR
    const rookie = computePlayerCardRatings({
      userId: 'u9', guildId: 'g1', username: 'Rookie', matchesPlayed: 1, wins: 1, draws: 0, losses: 0,
      goals: 2, assists: 1, shotsTaken: 3, successfulDribbles: 3, passesCompleted: 4,
      possessionWon: 4, possessionLost: 0, saves: 0, interceptions: 2, tacklesWon: 2,
      foulsCommitted: 0, foulsEarned: 0, impactPoints: 20, mvps: 1,
      penaltiesWon: 0, penaltiesLost: 0, penaltyGoals: 0, penaltySaves: 0,
      tournamentMatches: 0, tournamentGoals: 0, tournamentAssists: 0, tournamentSaves: 0,
    });
    expect(rookie.ovr).toBeLessThan(80);

    // Scoped Permissions, Blacklist, Earn Limit, 5v5 Gate, Balance Set, Reminders & Reset
    await store.addBotAdmin('g1', 'u3', 'u1');
    expect(await hasEconAdminPower('g1', 'u3', store, new Set(['u1']))).toBe(true);
    expect(await hasEconAdminPower('g1', 'u99', store, new Set(['u1']))).toBe(false);
    await grantBotAccess('g1', 'u2', 'econ_shop', 'u1', store);
    expect(await hasEconAdminPower('g1', 'u2', store, new Set(['u1']))).toBe(true);
    expect(await hasBotPermission('g1', 'u2', 'shop', store, new Set(['u1']))).toBe(true);
    expect(await hasBotPermission('g1', 'u2', 'gifs', store, new Set(['u1']))).toBe(false);
    await store.economy.addBlacklist('g1', 'u5', 'Abuse', 'u1');
    expect(await store.economy.isBlacklisted('g1', 'u5')).toBe(true);
    expect((await store.economy.listBlacklist('g1')).length).toBe(1);
    await store.economy.removeBlacklist('g1', 'u5');
    expect(await store.economy.isBlacklisted('g1', 'u5')).toBe(false);

    expect((await store.economy.getGuildSettings('g1')).fiveVFiveEnabled).toBe(false);
    await store.economy.updateGuildSettings('g1', { fiveVFiveEnabled: true, earnLimitEnabled: true, dailyEarnCapBsc: 5000 });
    expect((await store.economy.getGuildSettings('g1')).fiveVFiveEnabled).toBe(true);
    expect(await store.economy.applyCappedDailyMatchBsc('g1', 'u1', dateKey, 4000, 5000)).toBe(4000);
    expect(await store.economy.applyCappedDailyMatchBsc('g1', 'u1', dateKey, 4000, 5000)).toBe(1000);

    await store.economy.setReminderEnabled('g1', 'u1', true);
    await store.economy.scheduleReminder('g1', 'u1', 'daily', 5000);
    const due = await store.economy.claimDueReminders(6000, 10);
    expect(due.some((d) => d.userId === 'u1' && d.kind === 'daily')).toBe(true);
    expect((await store.economy.claimDueReminders(6000, 10)).length).toBe(0);

    await store.economy.setEconomyBalance('g1', 'u1', { cash: 12345, tokens: 9 });
    expect((await store.economy.getEconomy('g1', 'u1')).cash).toBe(12345);
    await store.economy.resetGuildData('g1', 'economy');
    expect((await store.economy.getEconomy('g1', 'u1')).cash).toBe(5000);

    await store.close();
  });

  it('initializes Postgres economy schema tables cleanly', async () => {
    const queries: string[] = [];
    const mockPool = {
      query: async (sql: string) => {
        queries.push(sql);
        return { rows: [], rowCount: 0 };
      },
      connect: async () => ({ query: async () => ({ rows: [] }), release: () => {} }),
      end: async () => {},
    } as unknown as Pool;
    const pg = new PostgresMatchStore(mockPool);
    await pg.init();
    expect(queries.some((q) => q.includes('user_economy') && q.includes('fantasy_teams') && q.includes('daily_quests') && q.includes('custom_shop_items'))).toBe(true);
    await pg.close();
  });

  it('clears hardcoded avatar/banner shop items and supports /shopadmin + /buy', async () => {
    expect(SHOP_CATALOG.some((i) => i.kind === 'avatar' || i.kind === 'banner')).toBe(false);
    expect(normalizeShopItemKey('Cristiano Ronaldo!')).toBe('cristiano_ronaldo');

    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const replies: Array<Record<string, unknown>> = [];
    const makeInteraction = (cmd: string, sub: string, userId: string, opts: Record<string, unknown>, file?: { url: string; width: number; height: number }) =>
      ({
        commandName: cmd,
        guildId: 'g1',
        user: { id: userId },
        options: {
          getSubcommand: () => sub,
          getString: (k: string) => (opts[k] as string | undefined) ?? null,
          getInteger: (k: string) => (opts[k] as number | undefined) ?? null,
          getAttachment: () => file ?? null,
        },
        deferReply: async () => {},
        editReply: async (p: unknown) => replies.push({ kind: 'edit', p }),
        reply: async (p: unknown) => replies.push({ kind: 'reply', p }),
      }) as never;

    await handleShopAdminCommand(
      makeInteraction('shopadmin', 'add', 'u99', { type: 'avatar', name: 'R9', price: 1000 }, { url: 'https://cdn.example.com/r9.png', width: 512, height: 512 }),
      store,
      new Set(['owner1']),
    );
    expect(String(replies.at(-1)?.p)).toContain('Shop Managers');

    await handleShopAdminCommand(
      makeInteraction('shopadmin', 'add', 'owner1', { type: 'avatar', name: 'Custom Ronaldo', price: 4000 }, { url: 'https://cdn.example.com/cr7.png', width: 512, height: 512 }),
      store,
      new Set(['owner1']),
    );
    await store.economy.upsertCustomShopItem('g1', { kind: 'banner', key: 'ucl_night', name: 'UCL Night', priceBsc: 9000, description: 'Banner', assetPath: 'https://cdn.example.com/ucl.jpg' }, 'owner1');
    expect((await store.economy.listCustomShopItems('g1')).map((i) => i.key)).toEqual(['custom_ronaldo', 'ucl_night']);

    await handleShopAndInventoryCommand(makeInteraction('shop', '', 'u1', {}), store);
    await handleShopAndInventoryCommand(makeInteraction('buy', '', 'u1', { item: 'custom_ronaldo' }), store);
    expect((await store.getProfile('g1', 'u1')).avatarUrl).toBe('https://cdn.example.com/cr7.png');

    expect(await store.economy.deleteCustomShopItem('g1', 'custom_ronaldo')).toBe(true);
    expect(await store.economy.clearCustomShopItems('g1', 'all')).toBe(1);

    // Stamina removed from /shop autocomplete, /buy, and /econadmin balance
    let ac: Array<{ value: string }> = [];
    await handleShopAutocomplete({ guildId: 'g1', options: { getFocused: () => ({ value: 'stamina' }) }, respond: async (v: Array<{ value: string }>) => { ac = v; } } as never, store);
    expect(ac.some((c) => c.value === 'stamina')).toBe(false);
    await handleShopAndInventoryCommand(makeInteraction('buy', '', 'u1', { item: 'stamina' }), store);
    expect(String((replies.at(-1)?.p as { content?: string })?.content)).toContain('Unknown shop item');
    const econAdmin = getSlashCommandJson().find((c) => c.name === 'econadmin');
    const balSub = (econAdmin?.options as Array<{ name: string; options?: Array<{ name: string }> }> | undefined)?.find((s) => s.name === 'balance');
    expect(balSub?.options?.some((o) => o.name === 'stamina')).toBe(false);
    await store.close();
  });
});
