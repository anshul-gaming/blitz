import { PermissionsBitField } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { handleLfmCommand } from '../src/discord/lfmCommands.js';
import { confirmSubstitution, requestSubstitution } from '../src/engine/stateMachine.js';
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
});
