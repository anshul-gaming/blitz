import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMatch, joinMatch } from '../src/engine/stateMachine.js';
import { buildHelpEmbed, SUPPORT_SERVER_URL } from '../src/discord/lobbyEmbeds.js';
import { BOT_LOG_CHANNEL_DEFS, normalizeChannelSlug } from '../src/discord/botLogChannels.js';
import { emitBotLog, setBotLogSink, type BotLogPayload } from '../src/discord/botLogBus.js';
import {
  buildAdminRoleLogEmbed,
  buildBlacklistLogEmbed,
  buildCommandLogEmbed,
  buildCurrencyLogEmbed,
  buildMatchLogEmbed,
} from '../src/discord/botLogFormatters.js';
import { BotSpamGuard } from '../src/discord/botSpamGuard.js';
import { SqliteMatchStore } from '../src/storage/sqliteMatchStore.js';

describe('Privacy Policy, Intents & Reference Log Architecture', () => {
  it('ships static HTML & markdown policies, avoids MessageContent intent, and configures /help policy links', () => {
    const root = process.cwd();
    const privacy = fs.readFileSync(path.join(root, 'PRIVACY.md'), 'utf8');
    const terms = fs.readFileSync(path.join(root, 'TERMS.md'), 'utf8');
    const privacyHtml = fs.readFileSync(path.join(root, 'docs', 'privacy.html'), 'utf8');
    const termsHtml = fs.readFileSync(path.join(root, 'docs', 'terms.html'), 'utf8');
    const indexSrc = fs.readFileSync(path.join(root, 'src', 'index.ts'), 'utf8');

    expect(privacy).toContain('No Passive Message Tracking');
    expect(privacy).toContain('No AI / ML Training');
    expect(terms).toContain('strictly virtual');
    expect(privacyHtml).toContain('Blitz Football Bot');
    expect(termsHtml).toContain('Blitz Football Bot');
    expect(indexSrc).not.toContain('GatewayIntentBits.MessageContent');

    const helpDefault = buildHelpEmbed().toJSON();
    const defaultField = helpDefault.fields?.find((f) => f.name.includes('Policies'));
    expect(defaultField?.value).toContain(SUPPORT_SERVER_URL);
    expect(defaultField?.value).not.toContain('github.com');

    const helpCustom = buildHelpEmbed({ privacyUrl: 'https://blitz.example.com/privacy.html', termsUrl: 'https://blitz.example.com/terms.html' }).toJSON();
    const customField = helpCustom.fields?.find((f) => f.name.includes('Policies'));
    expect(customField?.value).toContain('https://blitz.example.com/privacy.html');
    expect(customField?.value).toContain('https://blitz.example.com/terms.html');
  });

  it('stores bot settings and storage summary in SQLite and formats reference log embeds accurately', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    await store.setBotSetting?.('log_guild_id', '1455554159263612950', 'owner1');
    expect(await store.getBotSetting?.('log_guild_id')).toBe('1455554159263612950');
    expect(await store.listGifs('g1')).toEqual({});

    const summary = await store.getStorageSummary?.();
    expect(summary?.backend).toBe('sqlite');
    expect(summary?.players).toBe(0);

    const cur = buildCurrencyLogEmbed({
      username: 'goku', userId: 'u1', action: 'Add', amountText: '💵 2,500', reason: 'Daily Reward',
    }).toJSON();
    expect(cur.title).toBe('Currency Update');
    expect(cur.description).toContain('**Reason:** Daily Reward');

    const cmd = buildCommandLogEmbed({
      guildName: 'Blitz Football', guildId: 'g1', cmdName: 'rank',
      authorName: 'goku', authorId: 'u1', executedText: '/rank',
      channelName: 'bot-commands', channelId: 'c1', ok: true,
    }).toJSON();
    expect(cmd.title).toBe('Command runned in Blitz Football');
    expect(cmd.description).toContain('Command runned without error: **True**');

    const m = createMatch({ id: 'm1', guildId: 'g1', channelId: 'c1', hostId: 'u1', mode: 'Classic' });
    joinMatch(m, { id: 'u1', username: 'u1', displayName: 'U1' });
    joinMatch(m, { id: 'u2', username: 'u2', displayName: 'U2' });
    const matchLog = buildMatchLogEmbed(m, 'ENDED', 'Blitz Football').toJSON();
    expect(matchLog.title).toContain('Match Ended');
    expect(matchLog.description).toContain('Final Score:');

    const bl = buildBlacklistLogEmbed({ action: 'Add', moderatorName: 'owner', moderatorId: 'o1', targetId: 'u9', reason: 'Spam' }).toJSON();
    expect(bl.title).toBe('Blacklist Updated (Add)');

    const adm = buildAdminRoleLogEmbed({ action: 'Add', ownerName: 'owner', ownerId: 'o1', targetName: 'adib', targetId: 'u2', details: 'Gift' }).toJSON();
    expect(adm.title).toBe('Admin Add');

    expect(BOT_LOG_CHANNEL_DEFS.map((d) => d.key)).toEqual(
      expect.arrayContaining(['guild-join-logs', 'guild-leave-logs', 'currency-logs', 'command-logs', 'command-error-logs', 'match-logs', 'gift-logs', 'tournament-logs', 'penalty-duel-logs', 'config-logs', 'database-backup']),
    );
    expect(normalizeChannelSlug('┃guild-join-logs')).toBe('guild-join-logs');
    await store.close();
  });

  it('auto-blacklists repeated burst spammers after 3 strikes while exempting bot owners', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const logs: Array<{ key: string; payload: BotLogPayload }> = [];
    setBotLogSink((key, payload) => logs.push({ key, payload }));
    const guard = new BotSpamGuard();
    const owners = new Set(['owner1']);

    for (let i = 0; i < 15; i++) {
      const ownerRes = await guard.checkRateLimit({
        userId: 'owner1', username: 'owner', guildId: 'g1', guildName: 'G1', isComponent: false, ownerIds: owners, store,
      });
      expect(ownerRes.blocked).toBe(false);
    }

    let autoBlacklisted = false;
    for (let strike = 0; strike < 3; strike++) {
      for (let hit = 0; hit < 8; hit++) {
        const res = await guard.checkRateLimit({
          userId: 'spam1', username: 'spammer', guildId: 'g1', guildName: 'G1', isComponent: false, ownerIds: owners, store,
        });
        if (res.autoBlacklisted) autoBlacklisted = true;
      }
      // Clear cooldown timestamp between strikes via unique strike burst check helper by accessing private map only in test isn't needed — force window expiry mock not needed if we use different channel? Let's call emitBotLog smoke check too.
      (guard as unknown as { users: Map<string, { cooldownUntil: number }> }).users.get('spam1')!.cooldownUntil = 0;
    }

    expect(autoBlacklisted).toBe(true);
    expect(await store.economy.isBlacklisted('g1', 'spam1')).toBe(true);
    expect(logs.some((l) => l.key === 'autospammer-blacklist-logs')).toBe(true);

    emitBotLog('config-logs', { content: 'ok' });
    setBotLogSink(null);
    await store.close();
  });
});
