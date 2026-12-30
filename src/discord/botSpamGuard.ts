import type { IMatchStore } from '../storage/types.js';
import { logAutoSpam } from './botLogBus.js';

interface BurstState {
  hits: number[];
  strikes: number[];
  cooldownUntil: number;
}

const SLASH_WINDOW_MS = 6_000;
const SLASH_MAX_HITS = 7;
const COMP_WINDOW_MS = 6_000;
const COMP_MAX_HITS = 15;
const STRIKE_WINDOW_MS = 5 * 60_000;
const AUTO_BLACKLIST_STRIKES = 3;
const GUILD_ALERT_WINDOW_MS = 60_000;
const GUILD_ALERT_THRESHOLD = 25;

export class BotSpamGuard {
  private readonly users = new Map<string, BurstState>();
  private readonly guildStrikes = new Map<string, { hits: number[]; lastAlertAt: number }>();

  async checkRateLimit(params: {
    userId: string;
    username: string;
    guildId: string | null;
    guildName: string | null;
    isComponent: boolean;
    ownerIds: Set<string>;
    store: IMatchStore;
  }): Promise<{ blocked: boolean; autoBlacklisted: boolean; message?: string }> {
    if (params.ownerIds.has(params.userId)) return { blocked: false, autoBlacklisted: false };
    const now = Date.now();
    if (this.users.size > 4000) this.users.clear();

    const state = this.users.get(params.userId) ?? { hits: [], strikes: [], cooldownUntil: 0 };
    if (state.cooldownUntil > now) {
      return { blocked: true, autoBlacklisted: false, message: '⏳ Slow down — you are temporarily rate-limited.' };
    }

    const winMs = params.isComponent ? COMP_WINDOW_MS : SLASH_WINDOW_MS;
    const maxHits = params.isComponent ? COMP_MAX_HITS : SLASH_MAX_HITS;
    state.hits = state.hits.filter((t) => now - t < winMs);
    state.hits.push(now);
    this.users.set(params.userId, state);

    if (state.hits.length <= maxHits) return { blocked: false, autoBlacklisted: false };

    state.hits = [];
    state.cooldownUntil = now + 8_000;
    state.strikes = state.strikes.filter((t) => now - t < STRIKE_WINDOW_MS);
    state.strikes.push(now);

    if (params.guildId) {
      const g = this.guildStrikes.get(params.guildId) ?? { hits: [], lastAlertAt: 0 };
      g.hits = g.hits.filter((t) => now - t < GUILD_ALERT_WINDOW_MS);
      g.hits.push(now);
      if (g.hits.length >= GUILD_ALERT_THRESHOLD && now - g.lastAlertAt > 10 * 60_000) {
        g.lastAlertAt = now;
        logAutoSpam({
          scope: 'guild',
          name: params.guildName ?? params.guildId,
          id: params.guildId,
          reason: `Triggered ${GUILD_ALERT_THRESHOLD}+ burst rate-limit blocks within 60s`,
        });
      }
      this.guildStrikes.set(params.guildId, g);
    }

    if (state.strikes.length >= AUTO_BLACKLIST_STRIKES && params.guildId) {
      state.strikes = [];
      const staff = await params.store.getUserPermissions(params.guildId, params.userId).catch(() => []);
      if (staff.length === 0) {
        const reason = 'Triggered rate limit 3 times (Silent Block)';
        await params.store.economy.addBlacklist(params.guildId, params.userId, reason, 'auto_spam_guard').catch(() => {});
        logAutoSpam({ scope: 'user', name: params.username, id: params.userId, reason });
        return { blocked: true, autoBlacklisted: true, message: '🚫 Auto-blacklisted for repeated command spam.' };
      }
    }

    return { blocked: true, autoBlacklisted: false, message: '⏳ Slow down! Excessive spam triggers an automatic blacklist.' };
  }
}
