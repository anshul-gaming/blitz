import { PermissionsBitField } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { getSlashCommandJson } from '../src/discord/commands.js';
import { handleLfmCommand } from '../src/discord/lfmCommands.js';
import { buildMatchSlotChoices } from '../src/discord/slotAutocomplete.js';
import { confirmSubstitution, createMatch, joinMatch, requestSubstitution } from '../src/engine/stateMachine.js';
import { LFM_COOLDOWN_MS } from '../src/storage/economyLogic.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { createFullMatch, makeUser } from './helpers.js';

function fakeLfmInteraction(params: {
  cmd: 'lfm' | 'lfmadmin';
  sub?: 'set_role' | 'clear_role' | 'status';
  guildId?: string;
  channelId?: string;
  userId?: string;
  roleId?: string;
  note?: string;
  perms?: bigint[];
}) {
  let replyPayload: unknown = null;
  const guildId = params.guildId ?? '1529222262585299097';
  const bitPerms = params.perms ? new PermissionsBitField(params.perms) : new PermissionsBitField();
  return {
    guildId,
    channelId: params.channelId ?? 'ch1',
    commandName: params.cmd,
    user: { id: params.userId ?? 'u_player' },
    memberPermissions: bitPerms,
    options: {
      getSubcommand: () => params.sub!,
      getRole: () => (params.roleId ? { id: params.roleId } : null),
      getString: (k: string) => (k === 'note' ? (params.note ?? null) : null),
    },
    reply: async (p: unknown) => { replyPayload = p; },
    deferReply: async () => {},
    editReply: async (p: unknown) => { replyPayload = p; },
    getLastReply: () => replyPayload,
  };
}

describe('Substitution Confirmation & /lfm Cooldown', () => {
  it('requires incoming player confirmation via /subconfirm before swapping slots', () => {
    const m = createFullMatch('u1');
    m.status = 'IN_PROGRESS';
    m.subPhase = 'DUEL';
    m.turn = 2;
    m.duel = { kind: 'MID_VS_MID', possessingTeam: 1, possessionRole: 'MID', facingRole: 'MID', keepUpgrade: null, possessionChoice: null, facingChoice: null };

    const req = requestSubstitution(m, 'u1', 'MID', makeUser('u7'));
    expect(req.ok).toBe(true);
    expect(req.events[0]).toContain('/subconfirm');
    // Slot must NOT change before confirmation
    expect(m.slots[2]?.userId).toBe('u2');
    expect(m.pendingSubs?.[1]?.incoming.id).toBe('u7');

    // Wrong user cannot confirm
    expect(confirmSubstitution(m, makeUser('u8')).ok).toBe(false);
    expect(m.slots[2]?.userId).toBe('u2');

    // Incoming player confirms -> executes swap cleanly
    const conf = confirmSubstitution(m, makeUser('u7'));
    expect(conf.ok).toBe(true);
    expect(conf.gifEvent).toBe('sub');
    expect(conf.refreshActivePrompt).toBe(true);
    expect(m.slots[2]?.userId).toBe('u7');
    expect(m.subbedOutUserIds).toContain('u2');
    expect(m.pendingSubs?.[1]).toBeUndefined();

    // Repeating confirm rejects once completed
    expect(confirmSubstitution(m, makeUser('u7')).ok).toBe(false);
  });

  it('lets moderators configure /lfm role and enforces 5-minute server cooldown', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    try {
      const guildId = '1529222262585299097';
      const matches = new Map();
      const ownerIds = new Set(['owner1']);

      // Unconfigured initially
      const noRole = fakeLfmInteraction({ cmd: 'lfm', guildId });
      await handleLfmCommand({ matches, store, ownerIds }, noRole as never);
      expect((noRole.getLastReply() as { content: string }).content).toContain('No LFM role');

      // Non-mod denied /lfmadmin
      const nonMod = fakeLfmInteraction({ cmd: 'lfmadmin', sub: 'set_role', guildId, userId: 'u_player', roleId: 'role_lfm' });
      await handleLfmCommand({ matches, store, ownerIds }, nonMod as never);
      expect(String(nonMod.getLastReply())).toContain('Server Moderators');

      // @everyone rejected, Discord ManageGuild mod allowed
      const modEveryone = fakeLfmInteraction({ cmd: 'lfmadmin', sub: 'set_role', guildId, userId: 'mod1', roleId: guildId, perms: [PermissionsBitField.Flags.ManageGuild] });
      await handleLfmCommand({ matches, store, ownerIds }, modEveryone as never);
      expect(String(modEveryone.getLastReply())).toContain('@everyone');

      const modSet = fakeLfmInteraction({ cmd: 'lfmadmin', sub: 'set_role', guildId, userId: 'mod1', roleId: '999888777', perms: [PermissionsBitField.Flags.ManageGuild] });
      await handleLfmCommand({ matches, store, ownerIds }, modSet as never);
      expect((modSet.getLastReply() as { content: string }).content).toContain('<@&999888777>');

      // Open lobby is linked in /lfm embed
      const lobby = createFullMatch('u1');
      lobby.guildId = guildId;
      lobby.channelId = 'ch_lobby';
      lobby.status = 'LOBBY';
      delete lobby.slots[6];
      matches.set('ch_lobby', lobby);

      const okPing = fakeLfmInteraction({ cmd: 'lfm', guildId, channelId: 'ch_chat', note: 'Need 1 DEF' });
      await handleLfmCommand({ matches, store, ownerIds }, okPing as never);
      const reply = okPing.getLastReply() as { content: string; allowedMentions: { roles: string[] }; embeds: Array<{ toJSON: () => { description?: string } }> };
      expect(reply.content).toBe('<@&999888777>');
      expect(reply.allowedMentions).toEqual({ roles: ['999888777'] });
      expect(reply.embeds[0]?.toJSON().description).toContain('Need 1 DEF');
      expect(reply.embeds[0]?.toJSON().description).toContain('<#ch_lobby>');

      // Second call within 5m hits cooldown; after 5m succeeds again
      const cdHit = await store.economy.tryTriggerLfmPing(guildId, Date.now() + 60_000);
      expect(cdHit.ok).toBe(false);
      expect(cdHit.nextAt).toBeDefined();

      const afterCd = await store.economy.tryTriggerLfmPing(guildId, Date.now() + LFM_COOLDOWN_MS + 1000);
      expect(afterCd.ok).toBe(true);
      expect(afterCd.roleId).toBe('999888777');
    } finally {
      await store.close();
    }
  });

  it('auto-detects 3v3 vs 5v5 match in channel for /swap, /kick, and /sub autocomplete', () => {
    const swapDef = getSlashCommandJson().find((c) => c.name === 'swap');
    const swapOpts = swapDef?.options as Array<{ name: string; autocomplete?: boolean; choices?: unknown[] }> | undefined;
    expect(swapOpts?.every((o) => o.autocomplete === true && !o.choices)).toBe(true);

    const m3 = createFullMatch('u1');
    m3.status = 'READY';
    const c3 = buildMatchSlotChoices(m3, 'swap', 'u1', false, 'player1', '');
    expect(c3).toHaveLength(6);
    expect(c3.map((c) => c.name.split(' — ')[0])).toEqual([
      'ATK Team 1', 'MID Team 1', 'DEF Team 1', 'ATK Team 2', 'MID Team 2', 'DEF Team 2',
    ]);

    // Selecting player1=1 hides slot 1 from player2; at Halftime restricts to same team
    m3.status = 'HALFTIME';
    const c3p2 = buildMatchSlotChoices(m3, 'swap', 'u1', false, 'player2', '', 1);
    expect(c3p2.map((c) => c.value)).toEqual([2, 3]);

    // Team 2 Captain (u4) only sees Team 2 slots (4, 5, 6) and excludes chosen player1
    const capOnly = buildMatchSlotChoices(m3, 'swap', 'u4', false, 'player1', '');
    expect(capOnly.map((c) => c.value)).toEqual([4, 5, 6]);
    const capP2 = buildMatchSlotChoices(m3, 'swap', 'u4', false, 'player2', '', 4);
    expect(capP2.map((c) => c.value)).toEqual([5, 6]);

    // 5v5 lobby shows all 10 formation-specific roles
    const m5 = createMatch({ id: 'm5', guildId: 'g1', channelId: 'ch5', hostId: 'p1', mode: 'Classic', teamSize: '5v5' });
    joinMatch(m5, makeUser('p1'));
    joinMatch(m5, makeUser('p2'));
    const c5 = buildMatchSlotChoices(m5, 'swap', 'p1', false, 'player1', '');
    expect(c5).toHaveLength(10);
    expect(c5[0]?.name).toContain('LW (ATK) Team 1 —');
    expect(c5[5]?.name).toContain('LW (ATK) Team 2 (Open)');

    // /kick only lists occupied slots
    const kickChoices = buildMatchSlotChoices(m5, 'kick', 'p1', false, 'slot', '');
    expect(kickChoices.map((c) => c.value)).toEqual([1, 2]);
  });
});
