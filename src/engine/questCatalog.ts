import type { DailyQuestDef, QuestCadence, QuestStatType } from '../types/economy.js';

export type QuestTemplate = Omit<DailyQuestDef, 'guildId' | 'questDate' | 'slotIndex'>;

export const QUEST_SLOTS_COUNT = 5;

const t = (
  title: string,
  description: string,
  statType: QuestStatType,
  targetValue: number,
  rewardBsc: number,
): QuestTemplate => ({ title, description, statType, targetValue, rewardBsc });

/** 55 distinct Daily Quests across all 10 match stats. */
export const DAILY_QUEST_POOL: readonly QuestTemplate[] = [
  t('Off the Mark', 'Score 1 goal in any match today.', 'goals', 1, 4000),
  t('Brace Yourself', 'Score 2 goals across your matches today.', 'goals', 2, 5000),
  t('Matchday Hat-Trick', 'Score 3 goals across your matches today.', 'goals', 3, 6000),
  t('Clinical Finisher', 'Score 5 goals across your matches today.', 'goals', 5, 7500),
  t('Net Buster', 'Score 7 goals across your matches today.', 'goals', 7, 9000),
  t('Goal Machine', 'Score 9 goals across your matches today.', 'goals', 9, 10500),

  t('Helping Boot', 'Record 1 assist in any match today.', 'assists', 1, 4000),
  t('Vision Pass', 'Record 2 assists across your matches today.', 'assists', 2, 5000),
  t('The Playmaker', 'Record 4 assists across your matches today.', 'assists', 4, 6500),
  t('Chance Architect', 'Record 6 assists across your matches today.', 'assists', 6, 8000),
  t('Assist Kingpin', 'Record 8 assists across your matches today.', 'assists', 8, 9500),

  t('Quick Reflexes', 'Make 2 saves across your matches today.', 'saves', 2, 4500),
  t('Safe Pair of Gloves', 'Make 4 saves across your matches today.', 'saves', 4, 5500),
  t('Shot Stopper', 'Make 6 saves across your matches today.', 'saves', 6, 6500),
  t('Keeper Heroics', 'Make 8 saves across your matches today.', 'saves', 8, 8000),
  t('Brick Wall Keeper', 'Make 10 saves across your matches today.', 'saves', 10, 9500),
  t('Impossible to Beat', 'Make 12 saves across your matches today.', 'saves', 12, 11000),

  t('Stepover Spark', 'Complete 3 successful dribbles today.', 'dribbles', 3, 4500),
  t('Silk on the Ball', 'Complete 6 successful dribbles today.', 'dribbles', 6, 5500),
  t('Dribble Wizard', 'Complete 10 successful dribbles today.', 'dribbles', 10, 7000),
  t('Ankle Breaker', 'Complete 14 successful dribbles today.', 'dribbles', 14, 8500),
  t('Touchline Magician', 'Complete 18 successful dribbles today.', 'dribbles', 18, 10000),

  t('Keep It Moving', 'Complete 4 passes across your matches today.', 'passes', 4, 4000),
  t('Tidy Distributor', 'Complete 8 passes across your matches today.', 'passes', 8, 5500),
  t('Visionary', 'Complete 12 passes across your matches today.', 'passes', 12, 6500),
  t('Metronome', 'Complete 16 passes across your matches today.', 'passes', 16, 8000),
  t('Pass Master', 'Complete 20 passes across your matches today.', 'passes', 20, 9000),
  t('Tiki-Taka General', 'Complete 25 passes across your matches today.', 'passes', 25, 10500),

  t('Have a Crack', 'Take 3 shots on goal today.', 'shots', 3, 4500),
  t('Target Practice', 'Take 5 shots on goal today.', 'shots', 5, 5500),
  t('Trigger Happy', 'Take 8 shots on goal today.', 'shots', 8, 7000),
  t('Relentless Striker', 'Take 11 shots on goal today.', 'shots', 11, 8500),
  t('Shot Barrage', 'Take 15 shots on goal today.', 'shots', 15, 10000),

  t('Ball Winner', 'Win possession 4 times across your matches today.', 'possession_won', 4, 4500),
  t('Pressing Trap', 'Win possession 8 times across your matches today.', 'possession_won', 8, 5500),
  t('The Controller', 'Win possession 12 times across your matches today.', 'possession_won', 12, 7000),
  t('Midfield Enforcer', 'Win possession 16 times across your matches today.', 'possession_won', 16, 8500),
  t('Turnover Hunter', 'Win possession 20 times across your matches today.', 'possession_won', 20, 9500),
  t('Pitch Vacuum', 'Win possession 25 times across your matches today.', 'possession_won', 25, 11000),

  t('Warm Up Whistle', 'Complete 1 full match today.', 'matches', 1, 4000),
  t('Double Shift', 'Complete 2 full matches today.', 'matches', 2, 5000),
  t('Gameday Grind', 'Complete 3 full matches today.', 'matches', 3, 6000),
  t('Pitch Regular', 'Complete 4 full matches today.', 'matches', 4, 7500),
  t('Matchday Marathon', 'Complete 5 full matches today.', 'matches', 5, 9000),
  t('Pitch Marathon', 'Complete 7 full matches today.', 'matches', 7, 11000),

  t('Taste of Victory', 'Win 1 match today.', 'wins', 1, 4500),
  t('Victory Lap', 'Win 2 matches today.', 'wins', 2, 6000),
  t('Winning Habit', 'Win 3 matches today.', 'wins', 3, 7500),
  t('Unstoppable Form', 'Win 4 matches today.', 'wins', 4, 9000),
  t('Daily Champion', 'Win 5 matches today.', 'wins', 5, 11000),

  t('Clean Sheet Wall', 'Finish 1 match without conceding a goal today.', 'clean_sheets', 1, 6000),
  t('Lock the Box', 'Finish 2 matches without conceding today.', 'clean_sheets', 2, 8000),
  t('Fortress Defense', 'Finish 3 matches without conceding today.', 'clean_sheets', 3, 10000),
  t('Steel Curtain', 'Finish 4 matches without conceding today.', 'clean_sheets', 4, 12000),
  t('Shutout Royalty', 'Finish 5 matches without conceding today.', 'clean_sheets', 5, 14000),
];

/** 55 distinct Weekly Quests running Sunday 00:00 AM IST to Saturday 23:59 PM IST. */
export const WEEKLY_QUEST_POOL: readonly QuestTemplate[] = [
  t('Weekly Marksman', 'Score 10 goals across your matches this week.', 'goals', 10, 16000),
  t('Weekend Poacher', 'Score 15 goals across your matches this week.', 'goals', 15, 19000),
  t('Golden Boot Contender', 'Score 20 goals across your matches this week.', 'goals', 20, 22000),
  t('Ruthless Forward', 'Score 25 goals across your matches this week.', 'goals', 25, 25000),
  t('Thirty-Goal Club', 'Score 30 goals across your matches this week.', 'goals', 30, 28000),
  t('Weekly Legend Scorer', 'Score 40 goals across your matches this week.', 'goals', 40, 34000),

  t('Key Pass Specialist', 'Record 8 assists across your matches this week.', 'assists', 8, 16000),
  t('Creative Spark', 'Record 12 assists across your matches this week.', 'assists', 12, 19000),
  t('Master Creator', 'Record 18 assists across your matches this week.', 'assists', 18, 23000),
  t('Assist Maestro', 'Record 24 assists across your matches this week.', 'assists', 24, 27000),
  t('Thirty Assists Club', 'Record 30 assists across your matches this week.', 'assists', 30, 32000),

  t('Reliable Hands', 'Make 12 saves across your matches this week.', 'saves', 12, 16000),
  t('Box Commander', 'Make 18 saves across your matches this week.', 'saves', 18, 19500),
  t('Golden Glove Week', 'Make 24 saves across your matches this week.', 'saves', 24, 23000),
  t('Catlike Keeper', 'Make 30 saves across your matches this week.', 'saves', 30, 26500),
  t('Final Barrier', 'Make 38 saves across your matches this week.', 'saves', 38, 30000),
  t('Immortal Between Sticks', 'Make 45 saves across your matches this week.', 'saves', 45, 35000),

  t('Weekly Trickster', 'Complete 15 dribbles across your matches this week.', 'dribbles', 15, 16000),
  t('Smooth Operator', 'Complete 25 dribbles across your matches this week.', 'dribbles', 25, 19500),
  t('Skiller of the Week', 'Complete 35 dribbles across your matches this week.', 'dribbles', 35, 23000),
  t('Defender Nightmare', 'Complete 45 dribbles across your matches this week.', 'dribbles', 45, 27000),
  t('Joga Bonito Weekly', 'Complete 60 dribbles across your matches this week.', 'dribbles', 60, 32000),

  t('Short Pass Tempo', 'Complete 20 passes across your matches this week.', 'passes', 20, 15000),
  t('Engine Room Weekly', 'Complete 30 passes across your matches this week.', 'passes', 30, 18500),
  t('Possession Architect', 'Complete 45 passes across your matches this week.', 'passes', 45, 22000),
  t('Midfield Conductor', 'Complete 60 passes across your matches this week.', 'passes', 60, 26000),
  t('Seventy-Five Passes', 'Complete 75 passes across your matches this week.', 'passes', 75, 30000),
  t('Total Football Boss', 'Complete 90 passes across your matches this week.', 'passes', 90, 35000),

  t('Weekly Finisher', 'Take 15 shots on goal this week.', 'shots', 15, 16000),
  t('Cannon Foot', 'Take 25 shots on goal this week.', 'shots', 25, 19500),
  t('Attacking Threat', 'Take 35 shots on goal this week.', 'shots', 35, 23000),
  t('Box Bombardier', 'Take 45 shots on goal this week.', 'shots', 45, 27000),
  t('Sixty-Shot Siege', 'Take 60 shots on goal this week.', 'shots', 60, 32000),

  t('High Press Captain', 'Win possession 20 times this week.', 'possession_won', 20, 16000),
  t('Tackle Specialist', 'Win possession 30 times this week.', 'possession_won', 30, 19500),
  t('Destroyer in Middle', 'Win possession 45 times this week.', 'possession_won', 45, 23000),
  t('Ball Magnet', 'Win possession 60 times this week.', 'possession_won', 60, 27000),
  t('Seventy-Five Steals', 'Win possession 75 times this week.', 'possession_won', 75, 31000),
  t('Ninety Turnovers', 'Win possession 90 times this week.', 'possession_won', 90, 35000),

  t('Five-Match Start', 'Complete 5 full matches this week.', 'matches', 5, 15000),
  t('Dedicated Baller', 'Complete 8 full matches this week.', 'matches', 8, 18500),
  t('Twelve Match Week', 'Complete 12 full matches this week.', 'matches', 12, 22000),
  t('Stadium Veteran', 'Complete 16 full matches this week.', 'matches', 16, 26000),
  t('Twenty Match Grind', 'Complete 20 full matches this week.', 'matches', 20, 30000),
  t('Ironman Season', 'Complete 25 full matches this week.', 'matches', 25, 35000),

  t('Three-Win Start', 'Win 3 matches this week.', 'wins', 3, 16000),
  t('Five-Win Streak', 'Win 5 matches this week.', 'wins', 5, 19500),
  t('Dominant Week', 'Win 8 matches this week.', 'wins', 8, 23500),
  t('Twelve Victories', 'Win 12 matches this week.', 'wins', 12, 28000),
  t('Weekly Title Winner', 'Win 16 matches this week.', 'wins', 16, 34000),

  t('Twin Clean Sheets', 'Finish 2 matches without conceding this week.', 'clean_sheets', 2, 17000),
  t('Trio of Shutouts', 'Finish 3 matches without conceding this week.', 'clean_sheets', 3, 21000),
  t('Five Clean Sheets', 'Finish 5 matches without conceding this week.', 'clean_sheets', 5, 25000),
  t('Backline Fortress', 'Finish 7 matches without conceding this week.', 'clean_sheets', 7, 29000),
  t('Ten Shutouts Club', 'Finish 10 matches without conceding this week.', 'clean_sheets', 10, 35000),
];

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createRng(seedStr: string): () => number {
  let state = hashSeed(seedStr) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let x = Math.imul(state ^ (state >>> 15), 1 | state);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pick `count` random quests deterministically for a user and period, preferring unique stats. */
export function pickPlayerRandomQuests(
  guildId: string,
  userId: string,
  periodKey: string,
  cadence: QuestCadence,
  count = QUEST_SLOTS_COUNT,
): DailyQuestDef[] {
  const pool = cadence === 'weekly' ? WEEKLY_QUEST_POOL : DAILY_QUEST_POOL;
  const rng = createRng(`${guildId}:${userId}:${periodKey}:${cadence}`);
  const indices = pool.map((_, i) => i);
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [indices[i], indices[j]] = [indices[j]!, indices[i]!];
  }

  const picked: QuestTemplate[] = [];
  const usedStats = new Set<QuestStatType>();
  for (const idx of indices) {
    const q = pool[idx]!;
    if (!usedStats.has(q.statType)) {
      usedStats.add(q.statType);
      picked.push(q);
      if (picked.length === count) break;
    }
  }
  if (picked.length < count) {
    for (const idx of indices) {
      const q = pool[idx]!;
      if (!picked.includes(q)) {
        picked.push(q);
        if (picked.length === count) break;
      }
    }
  }

  return picked.map((q, i) => ({
    guildId,
    questDate: periodKey,
    slotIndex: (i + 1) as DailyQuestDef['slotIndex'],
    ...q,
  }));
}

/** Merge admin slot overrides over deterministic per-player random quests for a period. */
export function resolvePlayerQuestsForPeriod(
  adminOverrides: readonly DailyQuestDef[],
  guildId: string,
  userId: string,
  periodKey: string,
): DailyQuestDef[] {
  const cadence: QuestCadence = periodKey.startsWith('W:') ? 'weekly' : 'daily';
  const base = pickPlayerRandomQuests(guildId, userId, periodKey, cadence);
  if (adminOverrides.length === 0) return base;
  const bySlot = new Map(adminOverrides.map((o) => [o.slotIndex, o]));
  return base.map((q) => bySlot.get(q.slotIndex) ?? q);
}
