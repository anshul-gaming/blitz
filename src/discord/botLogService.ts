import fs from 'node:fs';
import { ChannelType, PermissionFlagsBits, type Client, type Guild, type TextBasedChannel } from 'discord.js';
import type { Logger } from 'pino';
import type { AppConfig } from '../config.js';
import type { IMatchStore } from '../storage/types.js';
import {
  BOT_LOG_CHANNEL_DEFS,
  DEFAULT_LOG_GUILD_ID,
  LOG_CATEGORY_NAME,
  LOG_SETTING_KEY,
  normalizeChannelSlug,
  type BotLogChannelKey,
} from './botLogChannels.js';
import { emitBotLog, logGuildEvent, logShardEvent, setBotLogSink, type BotLogPayload } from './botLogBus.js';
import { formatLogTimestamp } from './botLogFormatters.js';

const BACKUP_HEARTBEAT_MS = 2 * 60 * 60 * 1000;
const GUILD_SETTING_TTL_MS = 30_000;
const CHANNEL_FETCH_COOLDOWN_MS = 30_000;
const MAX_QUEUE_SIZE = 250;

export class BotLogService {
  private readonly channelCache = new Map<string, string>();
  private readonly queue: Array<{ channelKey: BotLogChannelKey; payload: BotLogPayload }> = [];
  private cachedLogGuildId: string | null | undefined = undefined;
  private cachedGuildAt = 0;
  private lastChannelFetchAt = 0;
  private draining = false;
  private backupTimer: NodeJS.Timeout | null = null;
  private startupTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly client: Client,
    private readonly store: IMatchStore,
    private readonly config: AppConfig,
    private readonly logger: Logger,
  ) {}

  start(): void {
    setBotLogSink((channelKey, payload) => this.enqueue(channelKey, payload));
    this.backupTimer = setInterval(() => void this.emitBackupHeartbeat(), BACKUP_HEARTBEAT_MS);
    this.backupTimer.unref();
  }

  stop(): void {
    setBotLogSink(null);
    if (this.backupTimer) { clearInterval(this.backupTimer); this.backupTimer = null; }
    if (this.startupTimer) { clearTimeout(this.startupTimer); this.startupTimer = null; }
  }

  invalidateCache(): void {
    this.cachedLogGuildId = undefined;
    this.cachedGuildAt = 0;
    this.lastChannelFetchAt = 0;
    this.channelCache.clear();
  }

  attachLifecycleListeners(): void {
    this.client.on('guildCreate', (guild) => logGuildEvent('join', guild, this.collectBotTotals()));
    this.client.on('guildDelete', (guild) => logGuildEvent('leave', guild, this.collectBotTotals()));
    this.client.once('clientReady', () => {
      logShardEvent(0, 'Online', 0x22c55e, `Connected across **${this.client.guilds.cache.size}** servers`);
      void this.drainQueue();
      if (!this.startupTimer) {
        this.startupTimer = setTimeout(() => void this.emitBackupHeartbeat(), 15_000);
        this.startupTimer.unref();
      }
    });
    this.client.on('shardDisconnect', (ev, id) => logShardEvent(id, 'Disconnected', 0xef4444, `Code \`${ev.code}\`${ev.reason ? `: ${ev.reason}` : ''}`));
    this.client.on('shardResume', (id, replayed) => logShardEvent(id, 'Resumed', 0x3b82f6, `Replayed **${replayed}** events`));
    this.client.on('shardReconnecting', (id) => logShardEvent(id, 'Reconnecting', 0xf59e0b));
    this.client.on('shardError', (err, id) => logShardEvent(id, 'Error', 0xdc2626, err.message));
  }

  private collectBotTotals(): { servers: number; users: number; channels: number } {
    let users = 0;
    let channels = 0;
    for (const g of this.client.guilds.cache.values()) {
      users += g.memberCount ?? 0;
      channels += g.channels.cache.size;
    }
    return { servers: this.client.guilds.cache.size, users, channels };
  }

  async resolveTargetGuild(): Promise<Guild | null> {
    if (!this.client.isReady()) return null;
    const now = Date.now();
    if (this.cachedLogGuildId === undefined || now - this.cachedGuildAt > GUILD_SETTING_TTL_MS) {
      const dbSetting = await this.store.getBotSetting?.(LOG_SETTING_KEY).catch(() => null);
      if (dbSetting === 'off') this.cachedLogGuildId = null;
      else if (dbSetting) this.cachedLogGuildId = dbSetting;
      else if (this.config.LOG_GUILD_ID.trim()) this.cachedLogGuildId = this.config.LOG_GUILD_ID.trim();
      else this.cachedLogGuildId = DEFAULT_LOG_GUILD_ID;
      this.cachedGuildAt = now;
    }
    if (!this.cachedLogGuildId) return null;
    return (
      this.client.guilds.cache.get(this.cachedLogGuildId) ??
      (await this.client.guilds.fetch(this.cachedLogGuildId).catch(() => null))
    );
  }

  private findChannelInCache(guild: Guild, key: BotLogChannelKey): (TextBasedChannel & { send: Function }) | null {
    const cachedId = this.channelCache.get(key);
    if (cachedId) {
      const ch = guild.channels.cache.get(cachedId);
      if (ch && ch.isTextBased() && !ch.isThread() && 'send' in ch) return ch as TextBasedChannel & { send: Function };
      this.channelCache.delete(key);
    }
    const match = guild.channels.cache.find(
      (c) => c.isTextBased() && !c.isThread() && !c.isVoiceBased() && normalizeChannelSlug(c.name) === key,
    );
    if (match && match.isTextBased() && 'send' in match) {
      this.channelCache.set(key, match.id);
      return match as TextBasedChannel & { send: Function };
    }
    return null;
  }

  private async resolveLogChannel(guild: Guild, key: BotLogChannelKey): Promise<(TextBasedChannel & { send: Function }) | null> {
    const def = BOT_LOG_CHANNEL_DEFS.find((d) => d.key === key);
    const tryKeys: BotLogChannelKey[] = def?.fallback ? [key, def.fallback] : [key];

    if (guild.channels.cache.size === 0) {
      this.lastChannelFetchAt = Date.now();
      await guild.channels.fetch().catch(() => null);
    }
    for (const k of tryKeys) {
      const ch = this.findChannelInCache(guild, k);
      if (ch) return ch;
    }
    if (Date.now() - this.lastChannelFetchAt > CHANNEL_FETCH_COOLDOWN_MS) {
      this.lastChannelFetchAt = Date.now();
      await guild.channels.fetch().catch(() => null);
      for (const k of tryKeys) {
        const ch = this.findChannelInCache(guild, k);
        if (ch) return ch;
      }
    }
    return null;
  }

  private enqueue(channelKey: BotLogChannelKey, payload: BotLogPayload): void {
    if (this.queue.length >= MAX_QUEUE_SIZE) this.queue.shift();
    this.queue.push({ channelKey, payload });
    if (!this.draining) void this.drainQueue();
  }

  private async drainQueue(): Promise<void> {
    if (this.draining || !this.client.isReady()) return;
    this.draining = true;
    try {
      while (this.queue.length > 0) {
        const item = this.queue.shift()!;
        const guild = await this.resolveTargetGuild();
        if (!guild) continue;
        const ch = await this.resolveLogChannel(guild, item.channelKey);
        if (!ch) continue;
        await ch.send({ content: item.payload.content, embeds: item.payload.embeds }).catch((err: unknown) => {
          this.logger.debug({ err, key: item.channelKey }, 'Failed sending bot log message');
        });
      }
    } finally {
      this.draining = false;
    }
  }

  async setupChannelsInGuild(guild: Guild): Promise<{ created: string[]; existing: string[]; failed: string[] }> {
    await guild.channels.fetch().catch(() => null);
    let category = guild.channels.cache.find(
      (c) => c.type === ChannelType.GuildCategory && normalizeChannelSlug(c.name) === normalizeChannelSlug(LOG_CATEGORY_NAME),
    );
    if (!category) {
      category = await guild.channels.create({
        name: LOG_CATEGORY_NAME,
        type: ChannelType.GuildCategory,
        permissionOverwrites: [
          { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
          ...(this.client.user ? [{ id: this.client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks] }] : []),
        ],
      }).catch(() => undefined);
    }

    const created: string[] = [];
    const existing: string[] = [];
    const failed: string[] = [];
    for (const def of BOT_LOG_CHANNEL_DEFS) {
      const found = guild.channels.cache.find((c) => c.type === ChannelType.GuildText && normalizeChannelSlug(c.name) === def.key);
      if (found) {
        this.channelCache.set(def.key, found.id);
        existing.push(def.key);
        continue;
      }
      const ch = await guild.channels.create({
        name: def.key,
        type: ChannelType.GuildText,
        topic: def.topic,
        parent: category?.id,
      }).catch(() => null);
      if (ch) {
        this.channelCache.set(def.key, ch.id);
        created.push(def.key);
      } else {
        failed.push(def.key);
      }
    }
    return { created, existing, failed };
  }

  async emitBackupHeartbeat(): Promise<void> {
    const s = await this.store.getStorageSummary?.().catch(() => null);
    if (!s) return;
    let sizePart = '';
    if (s.backend === 'sqlite') {
      try {
        const bytes = fs.statSync(this.config.DATABASE_PATH).size;
        sizePart = `\nSize: \`${(bytes / (1024 * 1024)).toFixed(2)} MB\``;
      } catch { /* ignore */ }
    }
    emitBotLog('database-backup', {
      content:
        `✅ **Storage Health & Snapshot (${s.backend.toUpperCase()})**\n` +
        `Time: \`${formatLogTimestamp()}\`\n` +
        `Players: \`${s.players.toLocaleString()}\` • Economy Accounts: \`${s.economyAccounts.toLocaleString()}\`\n` +
        `Matches Recorded: \`${s.matchesRecorded.toLocaleString()}\` • Active Matches: \`${s.activeMatches}\` • Tournaments: \`${s.tournaments}\`` +
        sizePart,
    });
  }
}
