import { describe, expect, it } from 'vitest';
import { runBotAutoStep } from '../src/discord/botAutoPlay.js';
import type { ControllerContext } from '../src/discord/interactionHandlers.js';
import { grantBotAccess } from '../src/discord/permissionHelper.js';
import { applyPostMatchEconomyAndRewards, fillLobbyWithPracticeBots, handleFillBotsCommand } from '../src/discord/matchPostEffects.js';
import { getIstDateKey, getIstWeekKey } from '../src/engine/matchRewards.js';
import {
  createMatch,
  getBotTurnStepKey,
  joinMatch,
  maybeAutoPickBotToss,
  performToss,
  pickSetPiecePlayer,
  prelockBotDuelSidesIfMixed,
  resumeSecondHalf,
  selectFreeKickMode,
  startMatch,
  stepBotTurn,
  submitCornerPass,
  submitDuelChoice,
} from '../src/engine/stateMachine.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';

describe('Practice Bots Auto-Pick Flow', () => {
  it('auto-picks toss for a bot captain and runs mixed Human-vs-Bot duels without stalling', () => {
    const m = createMatch({ id: 'bot-t1', guildId: 'g1', channelId: 'c1', hostId: 'human1' });
    joinMatch(m, { id: 'human1', username: 'human1', displayName: 'Human 1' });
    const added = fillLobbyWithPracticeBots(m);
    expect(added).toBe(5);
    expect(m.status).toBe('READY');

    // Force Team 2 (all bots) to win toss -> maybeAutoPickBotToss resolves Centre/Side immediately
    const toss = performToss(m, 'human1', () => 0.9);
    expect(toss.ok).toBe(true);
    expect(m.toss.winnerTeam).toBe(2);
    const botToss = maybeAutoPickBotToss(m, () => 0.1);
    expect(botToss?.ok).toBe(true);
    expect(m.toss.choice).toBe('CENTRE');
    expect(m.toss.firstHalfKickoffTeam).toBe(2);

    startMatch(m, 'human1');
    // Team 2 ATK is a bot -> getBotTurnStepKey returns key and stepBotTurn kicks off
    expect(getBotTurnStepKey(m)).not.toBeNull();
    const ko = stepBotTurn(m, () => 0.2);
    expect(ko?.ok).toBe(true);
    expect(m.subPhase).toBe('DUEL');

    // Force a Mixed Human (u1 ATK) vs Bot (DEF) duel -> bot side pre-locks cleanly, waiting only for human1
    m.duel = { kind: 'ATK_VS_DEF', possessingTeam: 1, possessionRole: 'ATK', facingRole: 'DEF', keepUpgrade: null, possessionChoice: null, facingChoice: null };
    expect(prelockBotDuelSidesIfMixed(m, () => 0.1)).toBe(true);
    expect(m.duel.facingChoice).not.toBeNull();
    expect(getBotTurnStepKey(m)).toBeNull();

    // Human picks shot/dribble/pass -> resolves immediately
    const resolved = submitDuelChoice(m, 'human1', 'POSSESSION', m.duel.facingChoice === 'DRIBBLE' ? 'PASS_BACK' : 'DRIBBLE');
    expect(resolved.ok).toBe(true);
  });

  it('auto-plays all-bot turns and shootout kicks safely without getting stuck', () => {
    const m = createMatch({ id: 'bot-t2', guildId: 'g1', channelId: 'c1', hostId: 'human1' });
    joinMatch(m, { id: 'human1', username: 'human1', displayName: 'Human 1' });
    fillLobbyWithPracticeBots(m);
    // Replace slot 1 with a bot too so full 3v3 sim runs cleanly end-to-end
    m.slots[1]!.userId = 'bot_00001_0';
    m.stats['bot_00001_0'] = m.stats.human1!;
    delete m.stats.human1;

    performToss(m, 'human1', () => 0.1);
    maybeAutoPickBotToss(m, () => 0.1);
    startMatch(m, 'human1');

    let safety = 0;
    while (m.status !== 'FINISHED' && safety < 160) {
      if (m.status === 'HALFTIME') {
        resumeSecondHalf(m);
        continue;
      }
      const key = getBotTurnStepKey(m);
      expect(key).not.toBeNull();
      const res = stepBotTurn(m, () => ((safety % 7) + 0.5) / 8);
      expect(res?.ok).toBe(true);
      safety += 1;
    }
    expect(m.status).toBe('FINISHED');
  });

  it('sends human interception dropdown immediately when a preceding bot misses in CORNER_INTERCEPT', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const m = createMatch({ id: 'bot-int-handoff', guildId: 'g1', channelId: 'c1', hostId: 'h_t1_atk' });
    // joinMatch fills slots sequentially: Team 1 [1=ATK, 2=MID, 3=DEF], Team 2 [4=ATK, 5=MID, 6=DEF]
    joinMatch(m, { id: 'h_t1_atk', username: 'h1', displayName: 'T1 ATK' });
    joinMatch(m, { id: 'h_t1_mid', username: 'h2', displayName: 'T1 MID' });
    joinMatch(m, { id: 'h_t1_def', username: 'h3', displayName: 'T1 DEF' });
    joinMatch(m, { id: 'bot_111_1', username: 'Bot_ATK', displayName: 'Bot_ATK' });
    joinMatch(m, { id: 'lawless', username: 'lawless', displayName: 'Lawless' });
    joinMatch(m, { id: 'bot_222_2', username: 'Bot_DEF', displayName: 'Bot_DEF' });
    expect(performToss(m, 'h_t1_atk', () => 0.1).ok).toBe(true);
    chooseTossSafe(m);
    expect(startMatch(m, 'h_t1_atk').ok).toBe(true);
    m.captainPick = { kind: 'FREE_KICK', team: 1, reason: 'Foul' };
    m.subPhase = 'SET_PIECE_CAPTAIN_PICK';
    expect(selectFreeKickMode(m, 'h_t1_atk', 'INDIRECT').ok).toBe(true);
    expect(pickSetPiecePlayer(m, 'h_t1_atk', 'ATK').ok).toBe(true);
    // Pick the last option so Bot_ATK (picks one of earlier remaining options) misses cleanly
    const lastOpt = m.cornerPass!.options[m.cornerPass!.options.length - 1]!;
    submitCornerPass(m, 'h_t1_atk', lastOpt);

    // Deterministically force Bot_ATK to pick index 0 ('Ground Pass to MID') and miss -> hands off to Lawless (MID)
    m.cornerIntercept!.options = ['Ground Pass to MID', 'Lofted Ball to MID', 'Through Ball to DEF'];
    m.cornerIntercept!.chosenPass = 'Through Ball to DEF';
    m.cornerIntercept!.triedOptions = ['Lofted Ball to MID'];
    const origRand = Math.random;
    Math.random = () => 0;
    const sent: Array<{ content?: string; components?: unknown[] }> = [];
    const ctx = {
      matches: new Map([[m.channelId, m]]),
      store,
      config: { TURN_TIMEOUT_SECONDS: 60, HALFTIME_SECONDS: 30 } as ControllerContext['config'],
      saveMatchState: async () => {},
      scheduleTimersForMatch: () => {},
      getSendableChannel: async () =>
        ({
          send: async (p: { content?: string; components?: unknown[] }) => {
            sent.push(p);
            return { id: `msg_${sent.length}` };
          },
        }) as never,
    } as unknown as ControllerContext;

    try {
      const stepKey = getBotTurnStepKey(m)!;
      expect(stepKey).not.toBeNull();
      await runBotAutoStep(ctx, m.channelId, m.id, stepKey);
    } finally {
      Math.random = origRand;
    }

    expect(m.cornerIntercept?.currentRole).toBe('MID');
    expect(getBotTurnStepKey(m)).toBeNull();
    expect(sent.length).toBe(2);
    expect(sent[0]?.content).toContain('missed');
    expect(sent[1]?.content).toContain('<@lawless>');
    expect(sent[1]?.components?.length).toBe(1);
    store.close();
  });

  it('restricts /botadmin fillbots to Bot Owner and granted fillbots staff, then defers & edits cleanly', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const m = createMatch({ id: 'fill-test', guildId: 'g1', channelId: 'c1', hostId: 'u1' });
    joinMatch(m, { id: 'u1', username: 'u1', displayName: 'Host' });
    const events: string[] = [];
    let editedDesc = '';
    let deniedMsg = '';
    const mkInteraction = (userId: string) => ({
      guildId: 'g1',
      channelId: 'c1',
      user: { id: userId },
      deferred: false,
      replied: false,
      deferReply: async () => {
        events.push('defer');
      },
      deleteReply: async () => {},
      followUp: async (p: { content?: string }) => {
        deniedMsg = p.content ?? '';
      },
      editReply: async (p: { embeds?: Array<{ toJSON(): { description?: string } }> }) => {
        events.push('editReply');
        editedDesc = p.embeds?.[0]?.toJSON().description ?? '';
      },
    });
    const ctx = {
      matches: new Map([[m.channelId, m]]),
      store,
      ownerIds: new Set(['owner1']),
      enqueue: async (_ch: string, fn: () => Promise<void>) => fn(),
      persistAndReschedule: async () => {
        events.push('persist');
      },
    };

    // Ordinary match host (without grant) cannot fill bots
    await handleFillBotsCommand(ctx, mkInteraction('u1') as never);
    expect(deniedMsg).toContain('Bot Owner');
    expect(Object.keys(m.slots)).toHaveLength(1);

    // Granted fillbots staff succeeds
    await grantBotAccess('g1', 'duos', 'fillbots', 'owner1', store);
    events.length = 0;
    await handleFillBotsCommand(ctx, mkInteraction('duos') as never);
    expect(events).toEqual(['defer', 'persist', 'editReply']);
    expect(editedDesc).toContain('Added **5** practice bot(s)');
    expect(m.status).toBe('READY');

    // Casual bot match adds NO career stats, NO rank points, and NO quest progress/completion
    m.stats.u1!.goals = 10;
    m.stats.u1!.assists = 10;
    m.teams[1].score = 5;
    m.status = 'FINISHED';
    await store.recordCompletedMatch(m);
    expect(await store.getPlayerStats('g1', 'u1')).toBeNull();

    const sentNotes: string[] = [];
    await applyPostMatchEconomyAndRewards(
      store,
      { send: async (p: { content?: string }) => { if (p.content) sentNotes.push(p.content); } } as never,
      m,
    );
    expect(sentNotes.some((n) => n.includes('quests were not credited'))).toBe(true);
    const dailyQuests = await store.economy.getUserQuests('g1', 'u1', getIstDateKey());
    const weeklyQuests = await store.economy.getUserQuests('g1', 'u1', getIstWeekKey());
    expect([...dailyQuests, ...weeklyQuests].every((q) => q.progress === 0 && !q.claimed)).toBe(true);
    store.close();
  });
});

function chooseTossSafe(m: ReturnType<typeof createMatch>) {
  m.toss.winnerTeam = 1;
  m.toss.choice = 'CENTRE';
  m.toss.firstHalfKickoffTeam = 1;
}
