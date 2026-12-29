import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { listGlobalGifs, resolveGifFromStore, saveGlobalGif } from '../src/discord/gifHelper.js';
import { getOptionalImage } from '../src/discord/imageHelper.js';
import { ECONOMY_TABLES_DDL } from '../src/storage/economySchema.js';
import { migratePostgresToGlobal } from '../src/storage/globalMigration.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { GLOBAL_SCOPE_ID } from '../src/storage/types.js';
import { createFullMatch } from './helpers.js';

const GUILD_A = '1529222262585299097';
const GUILD_B = '1198143026380410940';

describe('Global Multi-Server Scope & Legacy Migration', () => {
  it('shares player accounts, assets, quests, shop, governance, predictions & fantasy across servers while keeping LFM/HoF/active matches server-local', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    try {
      // 1. Career stats, leaderboard, rank points & cross-server match history lookup
      const m = createFullMatch('u1');
      m.guildId = GUILD_A;
      m.teams[1].score = 2;
      m.stats.u1!.goals = 2;
      m.stats.u1!.assists = 1;
      m.status = 'FINISHED';
      m.finishedAt = 1_700_000_000_000;
      await store.recordCompletedMatch(m);

      const u1InB = await store.getPlayerStats(GUILD_B, 'u1');
      expect(u1InB?.goals).toBe(2);
      expect(u1InB?.wins).toBe(1);
      expect((u1InB?.rankPoints ?? 0) > 0).toBe(true);
      expect((await store.getLeaderboard(GUILD_B, 'goals', 5))[0]?.userId).toBe('u1');
      expect((await store.getMatchHistoryById(GUILD_B, m.id))?.guildId).toBe(GUILD_A);

      // 2. Economy, custom shop, inventory, badges, rank claims & stadiums
      await store.economy.addCash(GUILD_A, 'u1', 15000, 3);
      expect((await store.economy.getEconomy(GUILD_B, 'u1')).cash).toBe(20000);
      expect((await store.economy.getEconomy(GUILD_B, 'u1')).tokens).toBe(3);

      await store.economy.upsertCustomShopItem(
        GUILD_A,
        { kind: 'avatar', key: 'ronaldo', name: 'CR7', priceBsc: 5000, description: 'Global icon', assetPath: 'https://cdn.example.com/cr7.png' },
        'owner1',
      );
      expect((await store.economy.listCustomShopItems(GUILD_B)).map((i) => i.key)).toEqual(['ronaldo']);

      const buyRes = await store.economy.purchaseShopItem(GUILD_B, 'u1', 'avatar', 'ronaldo', 5000);
      expect(buyRes).toEqual({ ok: true, cash: 15000 });
      expect(await store.economy.hasInventoryItem(GUILD_A, 'u1', 'avatar', 'ronaldo')).toBe(true);

      await store.economy.addBadge(GUILD_A, 'u1', 'hattrick_king', 'system');
      expect(await store.economy.getBadges(GUILD_B, 'u1')).toEqual(['hattrick_king']);

      await store.economy.recordVisitedStadium(GUILD_A, 'u1', 'Camp Nou');
      await store.economy.recordVisitedStadium(GUILD_B, 'u1', 'Anfield');
      expect(await store.economy.getVisitedStadiums(GUILD_B, 'u1')).toEqual(['Anfield', 'Camp Nou']);

      const claim = await store.economy.claimRankRewards(GUILD_B, 'u1', [{ track: 'global', tierId: 'silver', rewardBsc: 2000 }]);
      expect(claim.totalBsc).toBe(2000);
      expect((await store.economy.getClaimedRankRewards(GUILD_A, 'u1')).map((c) => c.tierId)).toEqual(['silver']);

      // 3. Profiles, presets, GIFs (saveGlobalGif bug regression check!) & images
      await store.setProfileField(GUILD_A, 'u1', 'banner', 'https://cdn.example.com/rodri.png');
      expect((await store.getProfile(GUILD_B, 'u1')).bannerUrl).toBe('https://cdn.example.com/rodri.png');
      await store.addProfilePreset(GUILD_A, 'avatar', 'messi', 'https://cdn.example.com/messi.png', 'owner1');
      expect((await store.getProfilePreset(GUILD_B, 'avatar', 'messi'))?.url).toBe('https://cdn.example.com/messi.png');

      await saveGlobalGif(store, GUILD_A, 'goal', 'https://media.tenor.com/goal-global.gif', 'lawless');
      expect(await resolveGifFromStore(store, GUILD_B, 'goal')).toBe('https://media.tenor.com/goal-global.gif');
      expect((await listGlobalGifs(store, GUILD_B)).goal).toBe('https://media.tenor.com/goal-global.gif');

      await store.setImage(GUILD_A, 'match_impact_cover', 'https://cdn.example.com/impact.jpg', 'owner1');
      expect(await getOptionalImage(store, GUILD_B, 'match_impact_cover')).toBe('https://cdn.example.com/impact.jpg');

      // 4. Permissions, blacklist, tournaments, quests, Top.gg, predictions & fantasy
      await store.setUserPermissions(GUILD_A, 'duos', ['coins', 'blacklist'], 'owner1');
      expect(await store.getUserPermissions(GUILD_B, 'duos')).toEqual(['coins', 'blacklist']);

      await store.economy.addBlacklist(GUILD_A, 'troll1', 'grief', 'duos');
      expect(await store.economy.isBlacklisted(GUILD_B, 'troll1')).toBe(true);

      await store.addTournament(GUILD_A, 'Blitz Champions League', 'owner1');
      expect(await store.listTournaments(GUILD_B)).toEqual(['Blitz Champions League']);

      await store.economy.setDailyQuests([{
        guildId: GUILD_A, questDate: 'D:2026-12-29', slotIndex: 1,
        title: 'Global Scorer', description: 'Score 1 goal', statType: 'goals', targetValue: 1, rewardBsc: 5000,
      }]);
      const completed = await store.economy.applyQuestIncrements(GUILD_B, 'u1', 'D:2026-12-29', { goals: 1 });
      expect(completed.map((q) => q.title)).toEqual(['Global Scorer']);

      await store.economy.updateTopggSettings(GUILD_A, { unlocked: true, rewardBsc: 4000, weekendBonus: false });
      const vote = await store.economy.claimTopggVoteReward(GUILD_B, 'u2', 1_700_000_000_000);
      expect(vote.ok).toBe(true);
      expect((await store.economy.getTopggVote(GUILD_A, 'u2')).totalVotes).toBe(1);

      const pred = await store.economy.createPrediction(GUILD_A, 'UCL Final', [{ prompt: 'Winner?', options: ['A', 'B'] }], 'owner1');
      expect((await store.economy.submitPrediction(GUILD_B, pred.id, 'u2', ['A'])).ok).toBe(true);
      expect((await store.economy.resolvePrediction(GUILD_A, pred.id, ['A'])).participants).toBe(1);

      await store.economy.setFantasyEnabled(GUILD_A, true);
      await store.economy.saveFantasyTeam(GUILD_B, 'u2', 'Global FC', ['u1', 'u2', 'u3']);
      expect((await store.economy.getFantasyLeaderboard(GUILD_A))[0]?.teamName).toBe('Global FC');

      // 5. Hybrid guild_feature_settings: 5v5/giveLimit are global, LFM & Hall of Fame stay server-local!
      await store.economy.updateGuildSettings(GUILD_A, { fiveVFiveEnabled: true, giveLimitEnabled: false, lfmRoleId: 'role_a', hallOfFameChannelId: 'hof_a' });
      await store.economy.updateGuildSettings(GUILD_B, { lfmRoleId: 'role_b', hallOfFameChannelId: 'hof_b' });

      const sA = await store.economy.getGuildSettings(GUILD_A);
      const sB = await store.economy.getGuildSettings(GUILD_B);
      expect(sA.fiveVFiveEnabled).toBe(true);
      expect(sB.fiveVFiveEnabled).toBe(true);
      expect(sB.giveLimitEnabled).toBe(false);
      expect(sA.lfmRoleId).toBe('role_a');
      expect(sB.lfmRoleId).toBe('role_b');
      expect(sA.hallOfFameChannelId).toBe('hof_a');
      expect(sB.hallOfFameChannelId).toBe('hof_b');

      const pA = await store.economy.tryTriggerLfmPing(GUILD_A, 1_000_000);
      const pB = await store.economy.tryTriggerLfmPing(GUILD_B, 1_000_000);
      expect(pA.ok && pB.ok).toBe(true);
    } finally {
      await store.close();
    }
  });

  it('idempotently migrates existing multi-guild SQLite rows into __global__ on startup without data loss or duplication', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blitz-global-mig-'));
    const dbPath = path.join(tmpDir, 'legacy.db');
    try {
      const legacyDb = new DatabaseSync(dbPath);
      legacyDb.exec(`
        CREATE TABLE player_career_stats (
          user_id TEXT NOT NULL, guild_id TEXT NOT NULL, username TEXT NOT NULL,
          matches_played INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0,
          draws INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0,
          goals INTEGER NOT NULL DEFAULT 0, assists INTEGER NOT NULL DEFAULT 0,
          shots_taken INTEGER NOT NULL DEFAULT 0, successful_dribbles INTEGER NOT NULL DEFAULT 0,
          passes_completed INTEGER NOT NULL DEFAULT 0, possession_won INTEGER NOT NULL DEFAULT 0,
          possession_lost INTEGER NOT NULL DEFAULT 0, saves INTEGER NOT NULL DEFAULT 0,
          interceptions INTEGER NOT NULL DEFAULT 0, tackles_won INTEGER NOT NULL DEFAULT 0,
          fouls_committed INTEGER NOT NULL DEFAULT 0, fouls_earned INTEGER NOT NULL DEFAULT 0,
          impact_points REAL NOT NULL DEFAULT 0, rank_points INTEGER NOT NULL DEFAULT 0,
          tournament_rank_points INTEGER NOT NULL DEFAULT 0, mvps INTEGER NOT NULL DEFAULT 0,
          penalties_won INTEGER NOT NULL DEFAULT 0, penalties_lost INTEGER NOT NULL DEFAULT 0,
          penalty_goals INTEGER NOT NULL DEFAULT 0, penalty_saves INTEGER NOT NULL DEFAULT 0,
          tournament_matches INTEGER NOT NULL DEFAULT 0, tournament_goals INTEGER NOT NULL DEFAULT 0,
          tournament_assists INTEGER NOT NULL DEFAULT 0, tournament_saves INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (user_id, guild_id)
        );
        CREATE TABLE bot_gifs (guild_id TEXT NOT NULL, event_key TEXT NOT NULL, url TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (guild_id, event_key));
        CREATE TABLE bot_admins (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, added_by TEXT NOT NULL, added_at INTEGER NOT NULL, PRIMARY KEY (guild_id, user_id));
        CREATE TABLE bot_permissions (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, permissions_json TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (guild_id, user_id));
        CREATE TABLE server_tournaments (guild_id TEXT NOT NULL, name_key TEXT NOT NULL, name TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (guild_id, name_key));
        CREATE TABLE player_profiles (user_id TEXT NOT NULL, guild_id TEXT NOT NULL, bio TEXT, avatar_url TEXT, banner_url TEXT, profile_design TEXT NOT NULL DEFAULT 'legacy', match_design TEXT NOT NULL DEFAULT 'legacy', view_mode TEXT NOT NULL DEFAULT 'pc', badge_limit INTEGER NOT NULL DEFAULT 5, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, guild_id));
        CREATE TABLE profile_presets (guild_id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, url TEXT NOT NULL, added_by TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (guild_id, kind, name));
        ${ECONOMY_TABLES_DDL}
      `);

      legacyDb.prepare('INSERT INTO player_career_stats (user_id, guild_id, username, matches_played, wins, goals, rank_points) VALUES (?, ?, ?, ?, ?, ?, ?)').run('u1', GUILD_A, 'Goku', 5, 3, 10, 40);
      legacyDb.prepare('INSERT INTO player_career_stats (user_id, guild_id, username, matches_played, wins, goals, rank_points) VALUES (?, ?, ?, ?, ?, ?, ?)').run('u1', GUILD_B, 'GokuAlt', 2, 2, 4, 15);
      // u1 has 12k in Guild A and untouched 5k starter in Guild B -> should become 12k (no 5k exploit)
      legacyDb.prepare('INSERT INTO user_economy (guild_id, user_id, cash, tokens) VALUES (?, ?, ?, ?)').run(GUILD_A, 'u1', 12000, 1);
      legacyDb.prepare('INSERT INTO user_economy (guild_id, user_id, cash, tokens) VALUES (?, ?, ?, ?)').run(GUILD_B, 'u1', 5000, 0);
      // u2 is active in both -> 12k + (8k - 5k) = 15k, tokens = 2
      legacyDb.prepare('INSERT INTO user_economy (guild_id, user_id, cash, tokens) VALUES (?, ?, ?, ?)').run(GUILD_A, 'u2', 12000, 1);
      legacyDb.prepare('INSERT INTO user_economy (guild_id, user_id, cash, tokens) VALUES (?, ?, ?, ?)').run(GUILD_B, 'u2', 8000, 1);
      legacyDb.prepare('INSERT INTO player_profiles (user_id, guild_id, avatar_url, updated_at) VALUES (?, ?, ?, ?)').run('u1', GUILD_A, 'https://cdn.example.com/ronaldo.png', 100);
      legacyDb.prepare('INSERT INTO player_profiles (user_id, guild_id, banner_url, updated_at) VALUES (?, ?, ?, ?)').run('u1', GUILD_B, 'https://cdn.example.com/rodri.png', 50);
      legacyDb.prepare('INSERT INTO bot_permissions (guild_id, user_id, permissions_json, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)').run(GUILD_A, 'duos', '["coins"]', 'owner1', 10);
      legacyDb.prepare('INSERT INTO bot_permissions (guild_id, user_id, permissions_json, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)').run(GUILD_B, 'duos', '["blacklist"]', 'owner1', 20);
      legacyDb.prepare('INSERT INTO predictions (id, guild_id, title, status, questions_json, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(1, GUILD_A, 'Pred A', 'OPEN', '[{"prompt":"W?","options":["1","2"]}]', 'owner1', 10);
      legacyDb.prepare('INSERT INTO predictions (id, guild_id, title, status, questions_json, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(1, GUILD_B, 'Pred B', 'OPEN', '[{"prompt":"W?","options":["1","2"]}]', 'owner1', 20);
      legacyDb.prepare('INSERT INTO prediction_entries (prediction_id, guild_id, user_id, answers_json, points_awarded, submitted_at) VALUES (?, ?, ?, ?, ?, ?)').run(1, GUILD_B, 'u2', '["1"]', 0, 21);
      legacyDb.prepare('INSERT INTO guild_feature_settings (guild_id, five_v_five_enabled, lfm_role_id, hall_of_fame_channel_id) VALUES (?, 1, ?, ?)').run(GUILD_A, 'roleA', 'hofA');
      legacyDb.prepare('INSERT INTO guild_feature_settings (guild_id, five_v_five_enabled, lfm_role_id, hall_of_fame_channel_id) VALUES (?, 0, ?, ?)').run(GUILD_B, 'roleB', 'hofB');
      legacyDb.close();

      const store = new SqliteMatchStore(dbPath);
      await store.init();
      await store.init(); // Verify idempotency on second run!

      const stats = await store.getPlayerStats(GUILD_B, 'u1');
      expect(stats?.goals).toBe(14);
      expect(stats?.wins).toBe(5);
      expect(stats?.rankPoints).toBe(55);
      expect((await store.economy.getEconomy(GUILD_B, 'u1')).cash).toBe(12000);
      expect((await store.economy.getEconomy(GUILD_B, 'u2')).cash).toBe(15000);
      expect((await store.economy.getEconomy(GUILD_A, 'u2')).tokens).toBe(2);

      const prof = await store.getProfile(GUILD_B, 'u1');
      expect(prof.avatarUrl).toBe('https://cdn.example.com/ronaldo.png');
      expect(prof.bannerUrl).toBe('https://cdn.example.com/rodri.png');
      expect(await store.getUserPermissions(GUILD_B, 'duos')).toEqual(['coins', 'blacklist']);

      const preds = await store.economy.listPredictions(GUILD_A);
      expect(preds).toHaveLength(2);
      expect((await store.economy.resolvePrediction(GUILD_A, preds.find((p) => p.title === 'Pred B')!.id, ['1'])).participants).toBe(1);

      expect((await store.economy.getGuildSettings(GUILD_B)).fiveVFiveEnabled).toBe(true);
      expect((await store.economy.getGuildSettings(GUILD_A)).lfmRoleId).toBe('roleA');
      expect((await store.economy.getGuildSettings(GUILD_B)).hallOfFameChannelId).toBe('hofB');

      await store.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('executes clean PG migration transactions and skips when already global', async () => {
    const sqlLog: string[] = [];
    const mockPool = {
      connect: async () => ({
        query: async (sql: string, params?: unknown[]) => {
          sqlLog.push(sql);
          if (sql.includes("UNION ALL") && params?.includes(GLOBAL_SCOPE_ID)) {
            return { rows: [{ t: 'user_daily_earn' }] };
          }
          return { rows: [] };
        },
        release: () => {},
      }),
    };
    await migratePostgresToGlobal(mockPool as never);
    expect(sqlLog[0]).toBe('BEGIN');
    expect(sqlLog.some((s) => s.includes('INSERT INTO user_daily_earn') && s.includes('$1'))).toBe(true);
    expect(sqlLog[sqlLog.length - 1]).toBe('COMMIT');
  });
});
