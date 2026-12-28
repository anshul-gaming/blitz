import type { AutocompleteInteraction, ChatInputCommandInteraction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { handleProfileAutocomplete, handleProfileCommand } from '../src/discord/profileCommands.js';
import { buildProfileDisplayPayload, buildRichProfileEmbed, buildRichProfilePayload } from '../src/discord/profileEmbeds.js';
import { computeBadges, computeSeasonRank } from '../src/discord/profileRanks.js';
import {
  chooseTossOption,
  performToss,
  pickSetPiecePlayer,
  startMatch,
  submitDuelChoice,
  submitKickoff,
  submitSaveAttempt,
  submitShotChoice,
} from '../src/engine/stateMachine.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { createFullMatch } from './helpers.js';

describe('Player Profiles, Presets & Detailed Match Stats', () => {
  it('tracks dribbles, passes, possession won/lost, fouls earned, and penalty stats', async () => {
    const match = createFullMatch('u1');
    performToss(match, 'u1', () => 0.1);
    chooseTossOption(match, 'u1', 'CENTRE');
    startMatch(match, 'u1');

    submitKickoff(match, 'u1', 'PASS_TO_MID'); // Kick-Off does NOT credit free pass or assist
    expect(match.stats['u1']?.passesCompleted).toBe(0);

    submitDuelChoice(match, 'u2', 'POSSESSION', 'DRIBBLE'); // u2 dribble +1
    submitDuelChoice(match, 'u5', 'FACING', 'PASS_TO_ATK');
    expect(match.stats['u2']?.successfulDribbles).toBe(1);

    // MID vs DEF: u2 Keep -> ATK u1, then u1 fouled in attacking zone -> Penalty Won!
    submitDuelChoice(match, 'u2', 'POSSESSION', 'KEEP');
    submitDuelChoice(match, 'u6', 'FACING', 'LONG_SHOT');
    submitDuelChoice(match, 'u1', 'POSSESSION', 'PASS_BACK');
    submitDuelChoice(match, 'u6', 'FACING', 'TACKLE');

    expect(match.stats['u6']?.foulsCommitted).toBe(1);
    expect(match.stats['u1']?.foulsEarned).toBe(1);
    expect(match.stats['u1']?.penaltiesWon).toBe(1);

    // Penalty scored by u1
    pickSetPiecePlayer(match, 'u1', 'ATK');
    submitShotChoice(match, 'u1', 'Panenka');
    submitSaveAttempt(match, 'u6', 'Placement');
    submitSaveAttempt(match, 'u6', 'Power');
    submitSaveAttempt(match, 'u6', 'Rabona');

    expect(match.stats['u1']?.penaltyGoals).toBe(1);

    // Record match and verify MVP & career stats in SQLite
    match.status = 'FINISHED';
    match.finishedAt = Date.now();
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    await store.recordCompletedMatch(match);

    const u1Career = await store.getPlayerStats('g1', 'u1');
    expect(u1Career?.penaltyGoals).toBe(1);
    expect(u1Career?.penaltiesWon).toBe(1);
    expect(u1Career?.mvps).toBe(1);
    await store.close();
  });

  it('stores custom bio/avatar/banner, preset gallery, and renders matching profile embed', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();

    await store.addProfilePreset('g1', 'avatar', 'Ronaldo', 'https://cdn.discordapp.com/ronaldo.jpg', 'owner1');
    await store.addProfilePreset('g1', 'banner', 'Rodri', 'https://cdn.discordapp.com/rodri.png', 'owner1');

    const avatarPreset = await store.getProfilePreset('g1', 'avatar', 'ronaldo');
    expect(avatarPreset?.url).toBe('https://cdn.discordapp.com/ronaldo.jpg');

    await store.setProfileField('g1', 'u1', 'bio', 'Champion mentality');
    await store.setProfileField('g1', 'u1', 'avatar', avatarPreset!.url);
    await store.setProfileField('g1', 'u1', 'banner', 'https://cdn.discordapp.com/rodri.png');

    const profile = await store.getProfile('g1', 'u1');
    const embed = buildRichProfileEmbed({
      guildId: 'g1',
      userId: 'u1',
      username: 'moonlitkelly',
      discordAvatarUrl: 'https://cdn.discordapp.com/default.png',
      stats: null,
      profile,
    });

    const json = embed.toJSON();
    expect(json.title).toBe("moonlitkelly's Profile");
    expect(json.description).toBe('Champion mentality');
    expect(json.color).toBe(0xffffff);
    expect(json.thumbnail?.url).toBe('https://cdn.discordapp.com/ronaldo.jpg');
    expect(json.image?.url).toBe('https://cdn.discordapp.com/rodri.png');
    expect(json.fields?.map((f) => f.name)).toEqual([
      '**Classic Stats**',
      '**Penalty Stats**',
      '**Tournament Stats**',
      '**Season Rank**',
      '**Badges**',
    ]);

    expect(await store.removeProfilePreset('g1', 'banner', 'rodri')).toBe(true);

    // Local asset:// attachment resolution
    await store.setProfileField('g1', 'u2', 'avatar', 'asset://ronaldo_avatar.jpg');
    await store.setProfileField('g1', 'u2', 'banner', 'asset://rodri_banner.png');
    const localProfile = await store.getProfile('g1', 'u2');
    const payload = buildRichProfilePayload({
      guildId: 'g1',
      userId: 'u2',
      username: 'lord__goku',
      discordAvatarUrl: 'https://cdn.discordapp.com/default.png',
      stats: null,
      profile: localProfile,
    });
    expect(payload.files.length).toBe(2);
    expect(payload.embeds[0].toJSON().thumbnail?.url).toBe('attachment://ronaldo_avatar.jpg');
    expect(payload.embeds[0].toJSON().image?.url).toBe('attachment://rodri_banner.png');

    await store.economy.addBadge('g1', 'u2', 'owner', 'owner1');
    await store.economy.addBadge('g1', 'u2', 'admin', 'owner1');
    const earned = await store.economy.getBadges('g1', 'u2');
    const modernWithBadges = await buildProfileDisplayPayload({
      guildId: 'g1',
      userId: 'u2',
      username: 'lord__goku',
      discordAvatarUrl: 'https://cdn.discordapp.com/default.png',
      stats: null,
      profile: { ...localProfile, profileDesign: 'modern' },
      badgeIds: earned,
    });
    const badgesField = modernWithBadges.embeds[0].toJSON().fields?.find((f) => f.name === 'Badges');
    expect(badgesField?.value).toContain('Owner');
    expect(badgesField?.value).toContain('Admin');

    const replyEdits: unknown[] = [];
    const profileCmd = {
      guildId: 'g1',
      user: { id: 'u2', username: 'lord__goku', displayName: 'lord__goku', globalName: null, displayAvatarURL: () => 'https://cdn.discordapp.com/default.png' },
      client: { user: { displayAvatarURL: () => 'https://cdn.discordapp.com/bot.png' } },
      options: { getSubcommand: () => 'view', getUser: () => null, getString: () => null },
      deferReply: vi.fn(async () => {}),
      editReply: vi.fn(async (p: unknown) => { replyEdits.push(p); return { id: 'msg1' }; }),
    } as unknown as ChatInputCommandInteraction;
    await handleProfileCommand(profileCmd, store);
    const cmdEmbed = (replyEdits[0] as { embeds: { toJSON(): { fields?: { name: string; value: string }[] } }[] }).embeds[0]!.toJSON();
    expect(cmdEmbed.fields?.find((f) => f.name === '**Badges**')?.value).toContain('Owner');
    expect(cmdEmbed.fields?.some((f) => JSON.stringify(f).includes('Total Impact'))).toBe(false);

    // /profile badge_limit
    await store.economy.addBadge('g1', 'u2', 's1_winner', 'owner1');
    await store.setProfileField('g1', 'u2', 'badge_limit', '1');
    const limitedProfile = await store.getProfile('g1', 'u2');
    expect(limitedProfile.badgeLimit).toBe(1);

    const limitedPayload = await buildProfileDisplayPayload({
      guildId: 'g1',
      userId: 'u2',
      username: 'lord__goku',
      discordAvatarUrl: 'https://cdn.discordapp.com/default.png',
      stats: null,
      profile: limitedProfile,
      badgeIds: await store.economy.getBadges('g1', 'u2'),
    });
    const limBadges = limitedPayload.embeds[0].toJSON().fields?.find((f) => f.name === '**Badges**')?.value;
    expect(limBadges).toContain('+2 more');

    expect(
      computeBadges({
        userId: 'u0', guildId: 'g1', username: 'u0',
        matchesPlayed: 0, wins: 0, draws: 0, losses: 0,
        goals: 0, assists: 0, shotsTaken: 0, successfulDribbles: 0,
        passesCompleted: 0, possessionWon: 0, possessionLost: 0,
        saves: 0, interceptions: 0, tacklesWon: 0,
        foulsCommitted: 0, foulsEarned: 0, impactPoints: 0,
        mvps: 0, penaltiesWon: 0, penaltiesLost: 0,
        penaltyGoals: 0, penaltySaves: 0,
        tournamentMatches: 0, tournamentGoals: 0, tournamentAssists: 0, tournamentSaves: 0,
      }),
    ).toEqual(['🌱 Debutant']);

    await store.close();
  });

  it('merges set_avatar/set_banner into /profile equip gated by user inventory', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();

    await store.economy.upsertCustomShopItem(
      'g1',
      { kind: 'avatar', key: 'cristiano_ronaldo', name: 'Cristiano Ronaldo', priceBsc: 2000, description: 'CR7', assetPath: 'https://cdn.example.com/cr7.png' },
      'owner1',
    );
    await store.economy.upsertCustomShopItem(
      'g1',
      { kind: 'banner', key: 'bernabeu_night', name: 'Bernabeu Night', priceBsc: 3000, description: 'UCL', assetPath: 'https://cdn.example.com/bn.jpg' },
      'owner1',
    );

    const replies: Array<Record<string, unknown>> = [];
    const makeEquipCmd = (type: string, name: string) =>
      ({
        guildId: 'g1',
        user: { id: 'u1', username: 'player1', displayName: 'player1', globalName: null, displayAvatarURL: () => 'https://cdn.discordapp.com/default.png' },
        options: {
          getSubcommand: () => 'equip',
          getString: (k: string) => (k === 'type' ? type : k === 'name' ? name : null),
        },
        deferReply: vi.fn(async () => {}),
        editReply: vi.fn(async (p: unknown) => {
          replies.push(typeof p === 'string' ? { text: p } : (p as Record<string, unknown>));
          return { id: 'm1' };
        }),
      }) as unknown as ChatInputCommandInteraction;

    // 1. Cannot equip when not in inventory
    await handleProfileCommand(makeEquipCmd('avatar', 'Cristiano Ronaldo'), store);
    expect(String(replies.at(-1)?.text)).toContain("don't own");
    expect((await store.getProfile('g1', 'u1')).avatarUrl).toBeNull();

    // 2. Purchase avatar & banner -> added to inventory -> /profile equip succeeds by display name or key
    expect((await store.economy.purchaseShopItem('g1', 'u1', 'avatar', 'cristiano_ronaldo', 2000)).ok).toBe(true);
    expect((await store.economy.purchaseShopItem('g1', 'u1', 'banner', 'bernabeu_night', 3000)).ok).toBe(true);

    await handleProfileCommand(makeEquipCmd('avatar', 'Cristiano Ronaldo'), store);
    expect((await store.getProfile('g1', 'u1')).avatarUrl).toBe('https://cdn.example.com/cr7.png');

    await handleProfileCommand(makeEquipCmd('banner', 'bernabeu_night'), store);
    expect((await store.getProfile('g1', 'u1')).bannerUrl).toBe('https://cdn.example.com/bn.jpg');

    // 3. Autocomplete returns only owned items matching selected type
    let autoResults: Array<{ name: string; value: string }> = [];
    const makeAuto = (userId: string, type: string, q: string) =>
      ({
        commandName: 'profile',
        guildId: 'g1',
        user: { id: userId },
        options: {
          getFocused: () => ({ name: 'name', value: q }),
          getSubcommand: () => 'equip',
          getString: (k: string) => (k === 'type' ? type : null),
        },
        respond: vi.fn(async (items: Array<{ name: string; value: string }>) => { autoResults = items; }),
      }) as unknown as AutocompleteInteraction;

    await handleProfileAutocomplete(makeAuto('u1', 'avatar', 'ron'), store);
    expect(autoResults.map((r) => r.value)).toEqual(['cristiano_ronaldo']);
    await handleProfileAutocomplete(makeAuto('u99', 'avatar', ''), store);
    expect(autoResults).toEqual([]);

    // 4. Built-in default banner applies automatically when player has no equipped banner
    const defaultProfile = await store.getProfile('g1', 'u_default');
    const legacyDefaultPayload = buildRichProfilePayload({
      guildId: 'g1',
      userId: 'u_default',
      username: 'rookie',
      discordAvatarUrl: 'https://cdn.discordapp.com/default.png',
      stats: null,
      profile: defaultProfile,
    });
    expect(legacyDefaultPayload.embeds[0].toJSON().description).toBe('I love playing Blitz Football!');
    expect(legacyDefaultPayload.embeds[0].toJSON().image?.url).toBe('attachment://profile_banner_default.png');
    expect(legacyDefaultPayload.files.some((f) => f.name === 'profile_banner_default.png')).toBe(true);

    // 5. Updated 8 Season Rank tiers (Bronze -> Silver -> Pro -> Platinum -> Diamond -> Elite -> Champion -> Legend)
    const mkStats = (rankPoints: number, tournamentRankPoints = 0) => ({
      userId: 'u0', guildId: 'g1', username: 'u0',
      matchesPlayed: 1, wins: 1, draws: 0, losses: 0,
      goals: 0, assists: 0, shotsTaken: 0, successfulDribbles: 0,
      passesCompleted: 0, possessionWon: 0, possessionLost: 0,
      saves: 0, interceptions: 0, tacklesWon: 0,
      foulsCommitted: 0, foulsEarned: 0, impactPoints: rankPoints * 10,
      rankPoints, tournamentRankPoints,
      mvps: 0, penaltiesWon: 0, penaltiesLost: 0,
      penaltyGoals: 0, penaltySaves: 0,
      tournamentMatches: 0, tournamentGoals: 0, tournamentAssists: 0, tournamentSaves: 0,
    });
    expect(computeSeasonRank(mkStats(0))).toContain('Bronze');
    expect(computeSeasonRank(mkStats(0))).toContain('<:bf_rank_bronze:');
    expect(computeSeasonRank(mkStats(200))).toContain('Silver');
    expect(computeSeasonRank(mkStats(200))).toContain('<:bf_rank_silver:');
    expect(computeSeasonRank(mkStats(300))).toContain('Pro');
    expect(computeSeasonRank(mkStats(500))).toContain('Platinum');
    expect(computeSeasonRank(mkStats(700))).toContain('Diamond');
    expect(computeSeasonRank(mkStats(1000))).toContain('Elite');
    expect(computeSeasonRank(mkStats(1250))).toContain('Champion');
    expect(computeSeasonRank(mkStats(1500))).toContain('Legend');
    expect(computeSeasonRank(mkStats(1500))).toContain('<:bf_rank_legend:');

    await store.close();
  });
});
