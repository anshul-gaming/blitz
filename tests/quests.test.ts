import { describe, expect, it } from 'vitest';
import { getSlashCommandJson } from '../src/discord/commands.js';
import { handleQuestTabButton, handleQuestsCommand } from '../src/discord/questCommands.js';
import {
  DAILY_QUEST_POOL,
  WEEKLY_QUEST_POOL,
  getIstDateKey,
  getIstWeekKey,
  getNextIstDailyResetUnix,
  getNextIstWeeklyResetUnix,
} from '../src/engine/matchRewards.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { clearDailyQuestOverridesPg, getOrInitDailyQuestsPg, setDailyQuestsPg } from '../src/storage/postgresQuestHelper.js';

function fakeQuestInteraction(params: {
  cmd: 'quests' | 'questadmin';
  sub?: string;
  userId: string;
  strings?: Record<string, string>;
  integers?: Record<string, number>;
}) {
  let payload: unknown = null;
  return {
    commandName: params.cmd,
    guildId: 'g1',
    user: { id: params.userId },
    options: {
      getSubcommand: () => params.sub ?? null,
      getString: (k: string) => params.strings?.[k] ?? null,
      getInteger: (k: string) => params.integers?.[k] ?? null,
    },
    deferReply: async () => {},
    reply: async (p: unknown) => { payload = p; },
    editReply: async (p: unknown) => { payload = p; },
    getPayload: () => payload,
  };
}

describe('50+ Daily & 50+ Weekly Quests with IST Reset & Per-Player Random 5', () => {
  it('provides at least 50 distinct Daily Quests and 50 distinct Weekly Quests', () => {
    expect(DAILY_QUEST_POOL.length).toBeGreaterThanOrEqual(50);
    expect(WEEKLY_QUEST_POOL.length).toBeGreaterThanOrEqual(50);
    expect(new Set(DAILY_QUEST_POOL.map((q) => q.title)).size).toBe(DAILY_QUEST_POOL.length);
    expect(new Set(WEEKLY_QUEST_POOL.map((q) => q.title)).size).toBe(WEEKLY_QUEST_POOL.length);

    const questCmd = getSlashCommandJson().find((c) => c.name === 'quests');
    expect(questCmd).toBeDefined();
    const qaCmd = getSlashCommandJson().find((c) => c.name === 'questadmin');
    expect((qaCmd?.options ?? []).map((o: { name: string }) => o.name)).toEqual(['set', 'clear']);
  });

  it('resets daily quests at 00:00 AM IST and weekly quests Sun 00:00 AM – Sat 23:59 PM IST', () => {
    // 2026-12-26 is Saturday; 23:59:59 IST = 18:29:59 UTC
    const satBeforeMidnightIst = Date.UTC(2026, 11, 26, 18, 29, 59);
    const sunMidnightIst = Date.UTC(2026, 11, 26, 18, 30, 0);
    const monEveningIst = Date.UTC(2026, 11, 28, 12, 0, 0);
    const nextSatEndIst = Date.UTC(2027, 0, 2, 18, 29, 59); // 2027-01-02 23:59:59 IST
    const nextSunStartIst = Date.UTC(2027, 0, 2, 18, 30, 0); // 2027-01-03 00:00:00 IST

    expect(getIstDateKey(satBeforeMidnightIst)).toBe('D:2026-12-26');
    expect(getIstDateKey(sunMidnightIst)).toBe('D:2026-12-27');

    expect(getIstWeekKey(satBeforeMidnightIst)).toBe('W:2026-12-20');
    expect(getIstWeekKey(sunMidnightIst)).toBe('W:2026-12-27');
    expect(getIstWeekKey(monEveningIst)).toBe('W:2026-12-27');
    expect(getIstWeekKey(nextSatEndIst)).toBe('W:2026-12-27');
    expect(getIstWeekKey(nextSunStartIst)).toBe('W:2027-01-03');

    expect(getNextIstDailyResetUnix(satBeforeMidnightIst) * 1000).toBe(sunMidnightIst);
    expect(getNextIstWeeklyResetUnix(sunMidnightIst) * 1000).toBe(nextSunStartIst);
    expect(getNextIstWeeklyResetUnix(nextSatEndIst) * 1000).toBe(nextSunStartIst);
  });

  it('gives each player random 5 daily & 5 weekly quests, allows /questadmin overrides, and tracks both in SQLite & Postgres helper', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const dailyKey = getIstDateKey();
    const weeklyKey = getIstWeekKey();

    const u1Daily = await store.economy.getUserQuests('g1', 'u1', dailyKey);
    const u2Daily = await store.economy.getUserQuests('g1', 'u2', dailyKey);
    const u1Weekly = await store.economy.getUserQuests('g1', 'u1', weeklyKey);
    const u2Weekly = await store.economy.getUserQuests('g1', 'u2', weeklyKey);

    expect(u1Daily).toHaveLength(5);
    expect(u2Daily).toHaveLength(5);
    expect(u1Weekly).toHaveLength(5);
    expect(u2Weekly).toHaveLength(5);
    expect(new Set(u1Daily.map((q) => q.statType)).size).toBe(5);
    expect(new Set(u1Weekly.map((q) => q.statType)).size).toBe(5);
    expect(u1Daily.map((q) => q.title)).not.toEqual(u2Daily.map((q) => q.title));
    expect(u1Weekly.map((q) => q.title)).not.toEqual(u2Weekly.map((q) => q.title));

    // /quests defaults to Daily Quests with Daily/Weekly swap buttons
    const qReq = fakeQuestInteraction({ cmd: 'quests', userId: 'u1' });
    await handleQuestsCommand(qReq as never, store, new Set(['owner1']));
    const resPayload = qReq.getPayload() as {
      embeds: Array<{ toJSON(): { title?: string; description?: string } }>;
      components: Array<{ toJSON(): { components: Array<{ custom_id: string; disabled?: boolean }> } }>;
    };
    expect(resPayload.embeds).toHaveLength(1);
    expect(resPayload.embeds[0]!.toJSON().title).toContain('Daily Quests');
    const tabBtns = resPayload.components[0]!.toJSON().components;
    expect(tabBtns.map((b) => b.custom_id)).toEqual(['blitz_quest:u1:daily', 'blitz_quest:u1:weekly']);
    expect(tabBtns[0]!.disabled).toBe(true);
    expect(tabBtns[1]!.disabled).toBe(false);

    // Clicking the Weekly button swaps in-place to Weekly Quests
    let swapped: unknown = null;
    await handleQuestTabButton(
      {
        customId: 'blitz_quest:u1:weekly',
        guildId: 'g1',
        user: { id: 'u1' },
        deferUpdate: async () => {},
        editReply: async (p: unknown) => { swapped = p; },
        reply: async () => {},
      } as never,
      store,
    );
    const swappedRes = swapped as typeof resPayload;
    expect(swappedRes.embeds).toHaveLength(1);
    expect(swappedRes.embeds[0]!.toJSON().title).toContain('Weekly Quests');
    expect(swappedRes.components[0]!.toJSON().components[1]!.disabled).toBe(true);

    // /questadmin set overrides ONLY slot 2 for everyone, keeping other 4 slots per-player random!
    const setReq = fakeQuestInteraction({
      cmd: 'questadmin',
      sub: 'set',
      userId: 'owner1',
      strings: { period: 'daily', title: 'Special Derby', description: 'Score 2 goals', stat: 'goals' },
      integers: { slot: 2, target: 2, reward: 9999 },
    });
    await handleQuestsCommand(setReq as never, store, new Set(['owner1']));

    const u1AfterSet = await store.economy.getUserQuests('g1', 'u1', dailyKey);
    const u2AfterSet = await store.economy.getUserQuests('g1', 'u2', dailyKey);
    expect(u1AfterSet[1]!.title).toBe('Special Derby');
    expect(u2AfterSet[1]!.title).toBe('Special Derby');
    expect(u1AfterSet[0]!.title).toBe(u1Daily[0]!.title);
    expect(u2AfterSet[0]!.title).toBe(u2Daily[0]!.title);

    // Completing slot 2 grants 9999 BSC (plus any matching random goal quest if present)
    const done = await store.economy.applyQuestIncrements('g1', 'u1', dailyKey, { goals: 2 });
    expect(done.some((d) => d.title === 'Special Derby')).toBe(true);
    const totalDoneBsc = done.reduce((sum, d) => sum + d.rewardBsc, 0);
    expect((await store.economy.getEconomy('g1', 'u1')).cash).toBe(5000 + totalDoneBsc);

    // Weekly quests also track progress & pay out independently
    const weeklyTarget = u1Weekly[0]!;
    const weeklyDone = await store.economy.applyQuestIncrements('g1', 'u1', weeklyKey, { [weeklyTarget.statType]: weeklyTarget.targetValue });
    expect(weeklyDone.some((d) => d.title === weeklyTarget.title)).toBe(true);

    // /questadmin clear restores per-player random quest
    const clearReq = fakeQuestInteraction({
      cmd: 'questadmin',
      sub: 'clear',
      userId: 'owner1',
      strings: { period: 'daily' },
      integers: { slot: 2 },
    });
    await handleQuestsCommand(clearReq as never, store, new Set(['owner1']));
    const u1Restored = await store.economy.getUserQuests('g1', 'u1', dailyKey);
    expect(u1Restored[1]!.title).toBe(u1Daily[1]!.title);

    // Postgres helper merge & cache invalidation
    const overrides = new Map<string, Array<{ guild_id: string; quest_date: string; slot_idx: number; title: string; description: string; stat_type: string; target_value: number; reward_bfc: number }>>();
    const mockPool = {
      query: async (sql: string, params: unknown[]) => {
        if (sql.startsWith('SELECT * FROM daily_quests')) {
          return { rows: overrides.get(`${params[0]}:${params[1]}`) ?? [] };
        }
        if (sql.startsWith('INSERT INTO daily_quests')) {
          const g = String((params[0] as string[])[0]);
          const d = String((params[1] as string[])[0]);
          overrides.set(`${g}:${d}`, [{
            guild_id: g, quest_date: d, slot_idx: Number((params[2] as number[])[0]),
            title: String((params[3] as string[])[0]), description: String((params[4] as string[])[0]),
            stat_type: String((params[5] as string[])[0]), target_value: Number((params[6] as number[])[0]),
            reward_bfc: Number((params[7] as number[])[0]),
          }]);
          return { rows: [] };
        }
        if (sql.startsWith('DELETE FROM daily_quests')) {
          overrides.delete(`${params[0]}:${params[1]}`);
          return { rows: [] };
        }
        return { rows: [] };
      },
    };
    const pgU1Before = await getOrInitDailyQuestsPg(mockPool as never, 'pg1', 'D:2026-12-28', 'u1');
    expect(pgU1Before).toHaveLength(5);
    await setDailyQuestsPg(mockPool as never, [{
      guildId: 'pg1', questDate: 'D:2026-12-28', slotIndex: 1,
      title: 'PG Custom', description: 'Win 1 match', statType: 'wins', targetValue: 1, rewardBsc: 8000,
    }]);
    const pgU1Custom = await getOrInitDailyQuestsPg(mockPool as never, 'pg1', 'D:2026-12-28', 'u1');
    expect(pgU1Custom[0]!.title).toBe('PG Custom');
    expect(pgU1Custom[1]!.title).toBe(pgU1Before[1]!.title);
    await clearDailyQuestOverridesPg(mockPool as never, 'pg1', 'D:2026-12-28');
    const pgU1Reset = await getOrInitDailyQuestsPg(mockPool as never, 'pg1', 'D:2026-12-28', 'u1');
    expect(pgU1Reset[0]!.title).toBe(pgU1Before[0]!.title);

    await store.close();
  });
});
