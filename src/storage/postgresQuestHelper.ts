import type { Pool, PoolClient } from 'pg';
import { resolvePlayerQuestsForPeriod } from '../engine/matchRewards.js';
import type { DailyQuestDef, QuestStatType, UserQuestView } from '../types/economy.js';
import { isTransientPgError } from './pgRetry.js';
import { GLOBAL_SCOPE_ID, toGlobalScope } from './types.js';

const dailyQuestCache = new Map<string, DailyQuestDef[]>();

export async function withPgTransaction<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const client = await pool.connect();
    let bodyStarted = false;
    let failed = false;
    try {
      await client.query('BEGIN');
      bodyStarted = true;
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      failed = true;
      await client.query('ROLLBACK').catch(() => {});
      const code = (err as { code?: string })?.code ?? '';
      const retryable =
        attempt < 2 &&
        (code === '40001' || code === '40P01' || (!bodyStarted && isTransientPgError(err)));
      if (!retryable) throw err;
    } finally {
      (client.release as (releaseErr?: unknown) => void)(failed ? true : undefined);
    }
    await new Promise<void>((r) => setTimeout(r, 150 * (attempt + 1)));
  }
}

async function getDailyQuestOverridesPg(pool: Pool, guildId: string, questDate: string): Promise<DailyQuestDef[]> {
  const scope = toGlobalScope(guildId);
  const cacheKey = `${scope}:${questDate}`;
  const cached = dailyQuestCache.get(cacheKey);
  if (cached) return cached;

  const res = await pool.query('SELECT * FROM daily_quests WHERE guild_id = $1 AND quest_date = $2 ORDER BY slot_idx ASC', [scope, questDate]);
  const overrides: DailyQuestDef[] = res.rows.map((r) => ({
    guildId: String(r.guild_id), questDate: String(r.quest_date), slotIndex: Number(r.slot_idx) as DailyQuestDef['slotIndex'],
    title: String(r.title), description: String(r.description), statType: r.stat_type as QuestStatType,
    targetValue: Number(r.target_value), rewardBsc: Number(r.reward_bfc),
  }));
  if (dailyQuestCache.size > 200) dailyQuestCache.clear();
  dailyQuestCache.set(cacheKey, overrides);
  return overrides;
}

export async function getOrInitDailyQuestsPg(
  pool: Pool,
  guildId: string,
  questDate: string,
  userId = '__guild__',
): Promise<DailyQuestDef[]> {
  const scope = toGlobalScope(guildId);
  const overrides = await getDailyQuestOverridesPg(pool, scope, questDate);
  return resolvePlayerQuestsForPeriod(overrides, scope, userId, questDate);
}

export async function setDailyQuestsPg(pool: Pool, quests: DailyQuestDef[]): Promise<void> {
  if (quests.length === 0) return;
  await pool.query(
    `INSERT INTO daily_quests (guild_id, quest_date, slot_idx, title, description, stat_type, target_value, reward_bfc)
     SELECT * FROM UNNEST($1::text[], $2::text[], $3::int[], $4::text[], $5::text[], $6::text[], $7::int[], $8::int[])
     ON CONFLICT (guild_id, quest_date, slot_idx) DO UPDATE SET
       title = EXCLUDED.title, description = EXCLUDED.description, stat_type = EXCLUDED.stat_type,
       target_value = EXCLUDED.target_value, reward_bfc = EXCLUDED.reward_bfc`,
    [
      quests.map(() => GLOBAL_SCOPE_ID), quests.map((q) => q.questDate), quests.map((q) => q.slotIndex),
      quests.map((q) => q.title), quests.map((q) => q.description), quests.map((q) => q.statType),
      quests.map((q) => q.targetValue), quests.map((q) => q.rewardBsc),
    ],
  );
  for (const q of quests) dailyQuestCache.delete(`${GLOBAL_SCOPE_ID}:${q.questDate}`);
}

export async function clearDailyQuestOverridesPg(
  pool: Pool,
  guildId: string,
  questDate: string,
  slotIndex?: number,
): Promise<void> {
  const scope = toGlobalScope(guildId);
  if (slotIndex !== undefined) {
    await pool.query('DELETE FROM daily_quests WHERE guild_id = $1 AND quest_date = $2 AND slot_idx = $3', [scope, questDate, slotIndex]);
  } else {
    await pool.query('DELETE FROM daily_quests WHERE guild_id = $1 AND quest_date = $2', [scope, questDate]);
  }
  dailyQuestCache.delete(`${scope}:${questDate}`);
}

export async function getUserQuestsPg(pool: Pool, guildId: string, userId: string, questDate: string): Promise<UserQuestView[]> {
  const scope = toGlobalScope(guildId);
  const defs = await getOrInitDailyQuestsPg(pool, scope, questDate, userId);
  const res = await pool.query('SELECT slot_idx, progress, claimed FROM user_quest_progress WHERE guild_id = $1 AND user_id = $2 AND quest_date = $3', [scope, userId, questDate]);
  const bySlot = new Map(res.rows.map((r) => [Number(r.slot_idx), r]));
  return defs.map((d) => {
    const p = bySlot.get(d.slotIndex);
    return { ...d, progress: Number(p?.progress ?? 0), claimed: Boolean(p?.claimed) };
  });
}

export async function applyQuestIncrementsPg(
  pool: Pool,
  guildId: string,
  userId: string,
  questDate: string,
  incs: Partial<Record<QuestStatType, number>>,
): Promise<DailyQuestDef[]> {
  const scope = toGlobalScope(guildId);
  const defs = await getOrInitDailyQuestsPg(pool, scope, questDate, userId);
  if (!defs.some((q) => (incs[q.statType] ?? 0) > 0)) return [];

  return withPgTransaction(pool, async (client) => {
    const progRes = await client.query(
      'SELECT slot_idx, progress, claimed FROM user_quest_progress WHERE guild_id = $1 AND user_id = $2 AND quest_date = $3 FOR UPDATE',
      [scope, userId, questDate],
    );
    const bySlot = new Map(progRes.rows.map((r) => [Number(r.slot_idx), r]));
    const completedNow: DailyQuestDef[] = [];
    const slots: number[] = [];
    const progs: number[] = [];
    const claimedFlags: number[] = [];
    let totalReward = 0;

    for (const q of defs) {
      const delta = incs[q.statType] ?? 0;
      const cur = bySlot.get(q.slotIndex);
      const alreadyClaimed = Boolean(cur?.claimed);
      if (delta <= 0 || alreadyClaimed) continue;
      const nextProg = Math.min(q.targetValue, Number(cur?.progress ?? 0) + delta);
      const justDone = nextProg >= q.targetValue;
      slots.push(q.slotIndex);
      progs.push(nextProg);
      claimedFlags.push(justDone ? 1 : 0);
      if (justDone) {
        totalReward += q.rewardBsc;
        completedNow.push(q);
      }
    }

    if (slots.length > 0) {
      await client.query(
        `INSERT INTO user_quest_progress (guild_id, user_id, quest_date, slot_idx, progress, claimed)
         SELECT $1, $2, $3, v.slot_idx, v.progress, v.claimed
         FROM (SELECT unnest($4::int[]) AS slot_idx, unnest($5::int[]) AS progress, unnest($6::int[]) AS claimed) AS v
         ON CONFLICT (guild_id, user_id, quest_date, slot_idx) DO UPDATE SET progress = EXCLUDED.progress, claimed = EXCLUDED.claimed`,
        [scope, userId, questDate, slots, progs, claimedFlags],
      );
    }

    if (totalReward > 0) {
      await client.query(
        `INSERT INTO user_economy (guild_id, user_id, cash, tokens, stamina, stamina_updated_at)
         VALUES ($1, $2, 5000::bigint + $3::bigint, 0, 5, $4::bigint)
         ON CONFLICT (guild_id, user_id) DO UPDATE SET cash = user_economy.cash + $3::bigint`,
        [scope, userId, totalReward, Date.now()],
      );
    }
    return completedNow;
  });
}
