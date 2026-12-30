import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChatInputCommandInteraction, Client, StringSelectMenuInteraction } from 'discord.js';
import pino from 'pino';
import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { MatchController } from '../src/discord/matchController.js';
import { acquireProcessLock, releaseProcessLock } from '../src/processLock.js';
import {
  chooseTossOption,
  performToss,
  pickSetPiecePlayer,
  startMatch,
  submitCornerPass,
} from '../src/engine/stateMachine.js';
import { createFullMatch } from './helpers.js';

import { SqliteMatchStore } from '../src/storage/matchStore.js';

const TEST_CONFIG: AppConfig = {
  DISCORD_TOKEN: 'test-token',
  DISCORD_CLIENT_ID: 'app1',
  DISCORD_GUILD_ID: 'g1',
  DATABASE_URL: '',
  PG_SSL_REJECT_UNAUTHORIZED: false,
  SQLITE_PATH: ':memory:',
  BOT_OWNER_ID: 'host1',
  TURN_TIMEOUT_SECONDS: 60,
  HALFTIME_SECONDS: 120,
  LOG_LEVEL: 'silent',
};

function makeFakeController(store: SqliteMatchStore) {
  const sentByChannel = new Map<string, unknown[]>();
  const fakeClient = {
    channels: {
      cache: new Map(),
      fetch: async (channelId: string) => ({
        isTextBased: () => true,
        send: async (payload: unknown) => {
          const list = sentByChannel.get(channelId) ?? [];
          list.push(payload);
          sentByChannel.set(channelId, list);
          return { id: `msg-${channelId}-${list.length}` };
        },
      }),
    },
    application: null,
  } as unknown as Client;

  return {
    controller: new MatchController(fakeClient, store, TEST_CONFIG, pino({ level: 'silent' })),
    sentByChannel,
  };
}

function makeFakeSlashInteraction(params: {
  channelId: string;
  userId: string;
  commandName: string;
  failDefer?: boolean;
}) {
  const followUps: Array<{ content?: string; flags?: number }> = [];
  const edits: unknown[] = [];
  let deleted = false;

  const interaction = {
    guildId: 'g1',
    channelId: params.channelId,
    commandName: params.commandName,
    deferred: false,
    replied: false,
    user: {
      id: params.userId,
      username: `user_${params.userId}`,
      displayName: `Player ${params.userId}`,
      globalName: null,
      displayAvatarURL: () => 'https://cdn.discordapp.com/avatar.png',
    },
    options: {
      getString: () => 'Classic',
      getInteger: () => 1,
      getUser: () => null,
    },
    deferReply: vi.fn(async () => {
      if (params.failDefer) throw new Error('Unknown interaction');
      interaction.deferred = true;
    }),
    editReply: vi.fn(async (payload: unknown) => {
      edits.push(payload);
      return { id: `edit-${params.channelId}-${params.userId}` };
    }),
    deleteReply: vi.fn(async () => {
      deleted = true;
    }),
    followUp: vi.fn(async (payload: { content?: string; flags?: number }) => {
      followUps.push(payload);
      return { id: 'fu-1' };
    }),
    reply: vi.fn(async () => ({ id: 'rep-1' })),
  } as unknown as ChatInputCommandInteraction;

  return { interaction, followUps, edits, wasDeleted: () => deleted };
}

describe('Multi-Channel Lobbies, Concurrent Joins & Process Lock', () => {
  it('runs independent lobbies concurrently in multiple channels of the same server', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const { controller, sentByChannel } = makeFakeController(store);

    // Start /create in two different channels of guild g1 (hosts u1 and u7 auto-join Slot #1)
    const ng1 = makeFakeSlashInteraction({ channelId: 'ch1', userId: 'u1', commandName: 'create' });
    const ng2 = makeFakeSlashInteraction({ channelId: 'ch2', userId: 'u7', commandName: 'create' });
    await Promise.all([controller.handleSlashCommand(ng1.interaction), controller.handleSlashCommand(ng2.interaction)]);

    expect(controller.matches.has('ch1')).toBe(true);
    expect(controller.matches.has('ch2')).toBe(true);
    expect(controller.matches.get('ch1')!.slots[1]?.userId).toBe('u1');
    expect(controller.matches.get('ch2')!.slots[1]?.userId).toBe('u7');
    expect(controller.matches.get('ch1')!.id).not.toBe(controller.matches.get('ch2')!.id);
    const ng1Json = (ng1.edits[0] as { embeds?: Array<{ toJSON: () => { author?: { name?: string }; description?: string } }> })?.embeds?.[0]?.toJSON();
    expect(ng1Json?.author?.name).toContain('Classic');
    expect(ng1Json?.description).toContain('Host <@u1>');

    // Second /create in ch1 is rejected ephemerally without harming ch1 or ch2
    const dup = makeFakeSlashInteraction({ channelId: 'ch1', userId: 'u2', commandName: 'create' });
    await controller.handleSlashCommand(dup.interaction);
    expect(dup.wasDeleted()).toBe(true);
    expect(dup.followUps[0]?.content).toContain('<#ch1>');

    // 6 concurrent /join commands in ch1 AND 6 concurrent /join commands in ch2 simultaneously
    const ch1Joins = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'].map((u) =>
      makeFakeSlashInteraction({ channelId: 'ch1', userId: u, commandName: 'join' }),
    );
    const ch2Joins = ['u7', 'u8', 'u9', 'u10', 'u11', 'u12'].map((u) =>
      makeFakeSlashInteraction({ channelId: 'ch2', userId: u, commandName: 'join' }),
    );
    await Promise.all([...ch1Joins, ...ch2Joins].map((x) => controller.handleSlashCommand(x.interaction)));

    expect(Object.keys(controller.matches.get('ch1')!.slots)).toHaveLength(6);
    expect(Object.keys(controller.matches.get('ch2')!.slots)).toHaveLength(6);
    expect(controller.matches.get('ch1')!.status).toBe('READY');
    expect(controller.matches.get('ch2')!.status).toBe('READY');
    expect(sentByChannel.get('ch1')?.length).toBe(1);
    expect(sentByChannel.get('ch2')?.length).toBe(1);

    // Verify both channels restore cleanly from DB into a fresh controller
    const { controller: restarted } = makeFakeController(store);
    await restarted.restoreMatches();
    expect(restarted.matches.size).toBe(2);
    await store.close();
  });

  it('never mutates lobby state when deferReply fails (expired interaction)', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const { controller } = makeFakeController(store);

    const ng = makeFakeSlashInteraction({ channelId: 'ch1', userId: 'u1', commandName: 'create' });
    await controller.handleSlashCommand(ng.interaction);

    const expiredJoin = makeFakeSlashInteraction({
      channelId: 'ch1',
      userId: 'u99',
      commandName: 'join',
      failDefer: true,
    });
    await controller.handleSlashCommand(expiredJoin.interaction);

    // Host u1 auto-joined on /create (1 slot); failed deferReply from u99 must NOT add u99
    expect(Object.keys(controller.matches.get('ch1')!.slots)).toHaveLength(1);
    expect(controller.matches.get('ch1')!.slots[1]?.userId).toBe('u1');
    await store.close();
  });

  it('posts a separate new channel message for each defender during sequential corner interception', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const { controller, sentByChannel } = makeFakeController(store);

    const match = createFullMatch('u1');
    match.channelId = 'ch-corner';
    performToss(match, 'u1', () => 0.1);
    chooseTossOption(match, 'u1', 'CENTRE');
    startMatch(match, 'u1');
    match.status = 'IN_PROGRESS';
    match.subPhase = 'SET_PIECE_CAPTAIN_PICK';
    match.captainPick = { kind: 'CORNER_KICK', team: 1, reason: 'Corner' };
    pickSetPiecePlayer(match, 'u1', 'ATK');
    submitCornerPass(match, 'u1', 'Ground Pass to MID');
    controller.matches.set('ch-corner', match);
    await store.saveActiveMatch(match);

    const atkEdits: unknown[] = [];
    const atkSelect = {
      channelId: 'ch-corner',
      customId: `blitz:${match.id}:corner_intercept`,
      values: ['Lob Pass to MID'],
      user: { id: 'u4' },
      deferred: false,
      replied: false,
      deferUpdate: vi.fn(async () => { atkSelect.deferred = true; }),
      editReply: vi.fn(async (p: unknown) => { atkEdits.push(p); }),
      followUp: vi.fn(async () => ({})),
    } as unknown as StringSelectMenuInteraction;

    await controller.handleSelectMenu(atkSelect);

    // ATK's prompt is closed out (no components) and a brand new channel message pings MID (u5)
    expect((atkEdits[0] as { components?: unknown[] })?.components).toEqual([]);
    const sent = sentByChannel.get('ch-corner') as Array<{ content?: string; components?: unknown[] }>;
    expect(sent?.length).toBe(1);
    expect(sent[0]?.content).toContain('<@u5>');
    expect(sent[0]?.components?.length).toBeGreaterThan(0);

    await store.close();
  });

  it('recovers stale PID locks cleanly', () => {
    const lockFile = path.join(os.tmpdir(), `blitz-lock-${Date.now()}.lock`);
    fs.writeFileSync(lockFile, '99999999', 'utf8');
    expect(() => acquireProcessLock(lockFile)).not.toThrow();
    expect(fs.readFileSync(lockFile, 'utf8')).toBe(String(process.pid));
    releaseProcessLock(lockFile);
    expect(fs.existsSync(lockFile)).toBe(false);
  });
});
