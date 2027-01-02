import { describe, expect, it } from 'vitest';
import { handleGifCommand, handleGifPickerSelect } from '../src/discord/adminCommands.js';
import { handleBadgesCommand, handlePredictCommand } from '../src/discord/badgeAndPredictCommands.js';
import { handleBotAdminCommand } from '../src/discord/botAdminCommands.js';
import { getSlashCommandJson } from '../src/discord/commands.js';
import { handleEconAdminCommand } from '../src/discord/econAdminCommands.js';
import { handleQuestsCommand } from '../src/discord/economyCommands.js';
import { handleImageCommand } from '../src/discord/imageCommands.js';
import { handleLockCommand } from '../src/discord/lockCommands.js';
import { hasMatchAdminPower } from '../src/discord/matchPostEffects.js';
import { grantBotAccess, hasBotPermission, revokeBotAccess } from '../src/discord/permissionHelper.js';
import { handleProfileAdminCommand } from '../src/discord/profileCommands.js';
import { handleShopAdminCommand } from '../src/discord/shopAdminCommands.js';
import { handleVoteAdminCommand } from '../src/discord/topggCommands.js';
import { DEFAULT_GIF_URLS } from '../src/engine/defaultGifs.js';
import { SqliteMatchStore } from '../src/storage/matchStore.js';
import { PostgresAdminStore } from '../src/storage/postgresAdminStore.js';

function fakeCmd(params: {
  cmd: string;
  sub?: string;
  userId: string;
  strings?: Record<string, string>;
  integers?: Record<string, number>;
  booleans?: Record<string, boolean>;
  users?: Record<string, { id: string; username?: string; bot?: boolean }>;
  attachment?: { url: string; width: number; height: number } | null;
}) {
  let replyPayload: unknown = null;
  const assign = (p: unknown) => {
    replyPayload = p;
  };
  return {
    commandName: params.cmd,
    guildId: 'g1',
    user: { id: params.userId, username: params.userId },
    options: {
      getSubcommand: () => params.sub ?? '',
      getString: (k: string) => params.strings?.[k] ?? null,
      getInteger: (k: string) => params.integers?.[k] ?? null,
      getBoolean: (k: string) => params.booleans?.[k] ?? null,
      getUser: (k: string) => params.users?.[k] ?? null,
      getAttachment: () => params.attachment ?? null,
    },
    deferReply: async () => {},
    editReply: async (p: unknown) => assign(p),
    reply: async (p: unknown) => assign(p),
    getLastReply: () => replyPayload,
  };
}

function asText(p: unknown): string {
  if (typeof p === 'string') return p;
  if (!p || typeof p !== 'object') return '';
  const obj = p as { content?: string; embeds?: Array<{ toJSON(): { title?: string; description?: string; fields?: Array<{ name: string; value: string }> } }> };
  const e = obj.embeds?.map((x) => {
    const j = x.toJSON();
    return [j.title, j.description, ...(j.fields?.map((f) => `${f.name} ${f.value}`) ?? [])].join(' ');
  }).join(' ') ?? '';
  return `${obj.content ?? ''} ${e}`.trim();
}

describe('Hierarchy & Scoped Manual Permission System', () => {
  it('enforces Owner-only hierarchy management and strict Duos (coins+shop) & Lawless/Adib (gifs) scopes', async () => {
    const store = new SqliteMatchStore(':memory:');
    await store.init();
    const owners = new Set(['owner1']);

    // Check slash command registration for manual hierarchy controls
    const botadminDef = getSlashCommandJson().find((c) => c.name === 'botadmin');
    const subs = (botadminDef?.options ?? []).map((o: { name: string }) => o.name);
    expect(subs).toEqual(['grant', 'revoke', 'list', 'clear', 'fillbots']);

    // Neutralize any stale legacy rows in bot_admins / economy_admins
    await store.economy.addEconomyAdmin('g1', 'legacy_user', 'owner1');
    expect(await hasBotPermission('g1', 'legacy_user', 'coins', store, owners)).toBe(false);
    expect(await hasBotPermission('g1', 'legacy_user', 'gifs', store, owners)).toBe(false);

    // Owner manually grants Duos = econ_shop, Lawless & Adib = gif_manager
    const grantDuos = fakeCmd({
      cmd: 'botadmin', sub: 'grant', userId: 'owner1',
      strings: { access: 'econ_shop' },
      users: { user: { id: 'duos' } },
    });
    await handleBotAdminCommand(grantDuos as never, store, owners);
    expect(asText(grantDuos.getLastReply())).toContain('Economy & Shop Manager');

    for (const id of ['lawless', 'adib']) {
      const g = fakeCmd({
        cmd: 'botadmin', sub: 'grant', userId: 'owner1',
        strings: { access: 'gif_manager' },
        users: { user: { id } },
      });
      await handleBotAdminCommand(g as never, store, owners);
      expect(asText(g.getLastReply())).toContain('GIF Manager');
    }

    // Duos CAN mint coins & add/remove avatars/banners in coin shop
    const duosBal = fakeCmd({
      cmd: 'econadmin', sub: 'balance', userId: 'duos',
      strings: { action: 'add' }, integers: { cash: 2500 },
      users: { player: { id: 'player1' } },
    });
    await handleEconAdminCommand(duosBal as never, store, owners);
    expect(asText(duosBal.getLastReply())).toContain('Updated <@player1>');
    expect((await store.economy.getEconomy('g1', 'player1')).cash).toBe(7500);

    const duosShop = fakeCmd({
      cmd: 'shopadmin', sub: 'add', userId: 'duos',
      strings: { type: 'avatar', name: 'Messi Classic' }, integers: { price: 3000 },
      attachment: { url: 'https://cdn.example.com/messi.png', width: 512, height: 512 },
    });
    await handleShopAdminCommand(duosShop as never, store, owners);
    expect(asText(duosShop.getLastReply())).toContain('Shop Avatar Saved');

    // Duos CANNOT touch GIFs, Images, Blacklist (until granted), Limits, 5v5, Reset, Community, or Grant Admins
    const duosGif = fakeCmd({ cmd: 'gif', sub: 'defaults', userId: 'duos' });
    await handleGifCommand(duosGif as never, store, owners);
    expect(asText(duosGif.getLastReply())).toContain('GIF Managers');

    const duosReset = fakeCmd({ cmd: 'econadmin', sub: 'reset', userId: 'duos', strings: { scope: 'economy', confirm: 'CONFIRM' } });
    await handleEconAdminCommand(duosReset as never, store, owners);
    expect(asText(duosReset.getLastReply())).toContain('Bot Owners');

    const duosBlacklistDenied = fakeCmd({ cmd: 'econadmin', sub: 'blacklist', userId: 'duos', strings: { action: 'add' }, users: { player: { id: 'player1' } } });
    await handleEconAdminCommand(duosBlacklistDenied as never, store, owners);
    expect(asText(duosBlacklistDenied.getLastReply())).toContain('Blacklist Managers');

    const duosLimit = fakeCmd({ cmd: 'lock', sub: 'feature', userId: 'duos', strings: { feature: 'give_limit', state: 'unlock' } });
    await handleLockCommand(duosLimit as never, store, owners);
    expect(asText(duosLimit.getLastReply())).toContain('Moderators');

    // Grant Blacklist Manager to Duos, Adib, Lawless, Harsh, Sanji & Windy
    for (const id of ['duos', 'adib', 'lawless', 'harsh', 'sanji', 'windy']) {
      const gb = fakeCmd({
        cmd: 'botadmin', sub: 'grant', userId: 'owner1',
        strings: { access: 'blacklist' },
        users: { user: { id } },
      });
      await handleBotAdminCommand(gb as never, store, owners);
    }

    // Harsh / Sanji / Windy CAN blacklist & unblacklist players, CANNOT touch coins, shop, gifs, limits, reset
    const harshBl = fakeCmd({
      cmd: 'econadmin', sub: 'blacklist', userId: 'harsh',
      strings: { action: 'add', reason: 'Rule break' }, users: { player: { id: 'troll1' } },
    });
    await handleEconAdminCommand(harshBl as never, store, owners);
    expect(asText(harshBl.getLastReply())).toContain('Blacklisted <@troll1>');
    expect(await store.economy.isBlacklisted('g1', 'troll1')).toBe(true);

    const sanjiUnbl = fakeCmd({
      cmd: 'econadmin', sub: 'blacklist', userId: 'sanji',
      strings: { action: 'remove' }, users: { player: { id: 'troll1' } },
    });
    await handleEconAdminCommand(sanjiUnbl as never, store, owners);
    expect(await store.economy.isBlacklisted('g1', 'troll1')).toBe(false);

    const windyBal = fakeCmd({
      cmd: 'econadmin', sub: 'balance', userId: 'windy',
      strings: { action: 'add' }, integers: { cash: 1000 }, users: { player: { id: 'windy' } },
    });
    await handleEconAdminCommand(windyBal as never, store, owners);
    expect(asText(windyBal.getLastReply())).toContain('Coin Managers');

    const duosGrant = fakeCmd({ cmd: 'botadmin', sub: 'grant', userId: 'duos', strings: { access: 'full_admin' }, users: { user: { id: 'duos' } } });
    await handleBotAdminCommand(duosGrant as never, store, owners);
    expect(asText(duosGrant.getLastReply())).toContain('Bot Owner');

    // Lawless & Adib CAN manage GIFs (/gif defaults, /gif set, picker)
    const lawlessGifs = fakeCmd({ cmd: 'gif', sub: 'defaults', userId: 'lawless' });
    await handleGifCommand(lawlessGifs as never, store, owners);
    expect(asText(lawlessGifs.getLastReply())).toContain('Populated/upgraded');

    let pickerReply = '';
    await handleGifPickerSelect({
      customId: 'blitz_gif:evt:set',
      values: ['goal'],
      guildId: 'g1',
      user: { id: 'adib' },
      message: { embeds: [{ description: DEFAULT_GIF_URLS.goal }] },
      deferUpdate: async () => {},
      editReply: async (p: unknown) => { pickerReply = asText(p); },
      followUp: async (p: unknown) => { pickerReply = asText(p); },
    } as never, store, owners);
    expect(pickerReply).toContain('Saved GIF for');

    // Lawless & Adib CANNOT mint coins, edit shop, images, badges, quests, predictions, fantasy, voteadmin, profileadmin, or match mod
    const invokeAndExpectDenied = async (
      run: (i: never) => Promise<void>,
      req: ReturnType<typeof fakeCmd>,
      substr: string,
    ) => {
      await run(req as never);
      expect(asText(req.getLastReply())).toContain(substr);
    };
    await invokeAndExpectDenied((i) => handleEconAdminCommand(i, store, owners), fakeCmd({ cmd: 'econadmin', sub: 'balance', userId: 'lawless', strings: { action: 'add' }, integers: { cash: 999 }, users: { player: { id: 'lawless' } } }), 'Coin Managers');
    await invokeAndExpectDenied((i) => handleShopAdminCommand(i, store, owners), fakeCmd({ cmd: 'shopadmin', sub: 'add', userId: 'adib', strings: { type: 'banner', name: 'X' }, integers: { price: 500 }, attachment: { url: 'https://cdn.example.com/x.png', width: 512, height: 256 } }), 'Shop Managers');
    await invokeAndExpectDenied((i) => handleImageCommand(i, store, owners), fakeCmd({ cmd: 'image', sub: 'set', userId: 'lawless', strings: { slot: 'forfeit', url: 'https://cdn.example.com/x.png' } }), 'Image Managers');
    await invokeAndExpectDenied((i) => handleBadgesCommand(i, store, owners), fakeCmd({ cmd: 'badgeadmin', sub: 'add', userId: 'adib', strings: { badge: 'admin' }, users: { player: { id: 'adib' } } }), 'Community Admins');
    await invokeAndExpectDenied((i) => handleQuestsCommand(i, store, owners), fakeCmd({ cmd: 'questadmin', userId: 'lawless' }), 'Community Admins');
    await invokeAndExpectDenied((i) => handlePredictCommand(i, store, owners), fakeCmd({ cmd: 'predictadmin', sub: 'create', userId: 'adib' }), 'Community Admins');
    await invokeAndExpectDenied((i) => handleVoteAdminCommand(i, store, owners), fakeCmd({ cmd: 'voteadmin', sub: 'status', userId: 'lawless' }), 'Community Admins');
    await invokeAndExpectDenied((i) => handleLockCommand(i, store, owners), fakeCmd({ cmd: 'lock', sub: 'feature', userId: 'adib', strings: { feature: 'fantasy', state: 'unlock' } }), 'Community Admins');
    await invokeAndExpectDenied((i) => handleProfileAdminCommand(i, store, owners), fakeCmd({ cmd: 'profileadmin', sub: 'add', userId: 'lawless', strings: { kind: 'avatar', name: 'x', url: 'https://cdn.example.com/x.png' } }), 'Community Admins');

    expect(await hasMatchAdminPower('g1', 'lawless', null, store, owners)).toBe(false);
    expect(await hasMatchAdminPower('g1', 'duos', null, store, owners)).toBe(false);
    expect(await hasMatchAdminPower('g1', 'harsh', null, store, owners)).toBe(false);
    expect(await hasMatchAdminPower('g1', 'owner1', null, store, owners)).toBe(true);

    // Even a Full Admin cannot add/remove admins or wipe server data
    await grantBotAccess('g1', 'full1', 'full_admin', 'owner1', store, true);
    await invokeAndExpectDenied((i) => handleBotAdminCommand(i, store, owners), fakeCmd({ cmd: 'botadmin', sub: 'revoke', userId: 'full1', users: { user: { id: 'adib' } } }), 'Bot Owner');
    await invokeAndExpectDenied((i) => handleEconAdminCommand(i, store, owners), fakeCmd({ cmd: 'econadmin', sub: 'reset', userId: 'full1', strings: { scope: 'all', confirm: 'CONFIRM' } }), 'Bot Owners');

    // Hierarchy list renders Owners + all delegated staff cleanly
    const listReq = fakeCmd({ cmd: 'botadmin', sub: 'list', userId: 'owner1' });
    await handleBotAdminCommand(listReq as never, store, owners);
    const listTxt = asText(listReq.getLastReply());
    for (const id of ['owner1', 'duos', 'lawless', 'adib', 'harsh', 'sanji', 'windy']) {
      expect(listTxt).toContain(`<@${id}>`);
    }

    // Owner revokes just 'shop' from Duos, keeping 'coins' & 'blacklist', then clears all
    await revokeBotAccess('g1', 'duos', 'shop', 'owner1', store);
    expect(await hasBotPermission('g1', 'duos', 'coins', store, owners)).toBe(true);
    expect(await hasBotPermission('g1', 'duos', 'blacklist', store, owners)).toBe(true);
    expect(await hasBotPermission('g1', 'duos', 'shop', store, owners)).toBe(false);

    // Scoped Fillbots grant gives fillbots without granting moderation
    await grantBotAccess('g1', 'lawless', 'fillbots', 'owner1', store);
    expect(await hasBotPermission('g1', 'lawless', 'fillbots', store, owners)).toBe(true);
    expect(await hasBotPermission('g1', 'lawless', 'moderation', store, owners)).toBe(false);

    const clearReq = fakeCmd({ cmd: 'botadmin', sub: 'clear', userId: 'owner1', strings: { confirm: 'CONFIRM' } });
    await handleBotAdminCommand(clearReq as never, store, owners);
    expect(asText(clearReq.getLastReply())).toContain('Cleared **7**');
    expect(await store.listUserPermissions('g1')).toEqual([]);

    await store.close();
  });

  it('caches and persists bot_permissions cleanly in PostgresAdminStore', async () => {
    const db = new Map<string, { permissions_json: string; updated_by: string; updated_at: number }>();
    let queries = 0;
    const mockPool = {
      query: async (sql: string, params: unknown[]) => {
        queries++;
        const guildId = String(params[0]);
        if (sql.startsWith('INSERT INTO bot_permissions')) {
          db.set(`${guildId}:${params[1]}`, {
            permissions_json: String(params[2]),
            updated_by: String(params[3]),
            updated_at: Number(params[4]),
          });
          return { rows: [] };
        }
        if (sql.startsWith('DELETE FROM bot_permissions WHERE guild_id = $1 AND user_id = $2')) {
          db.delete(`${guildId}:${params[1]}`);
          return { rows: [] };
        }
        if (sql.startsWith('DELETE FROM bot_permissions WHERE guild_id = $1 RETURNING')) {
          const removed: Array<{ user_id: string }> = [];
          for (const key of [...db.keys()]) {
            if (key.startsWith(`${guildId}:`)) {
              db.delete(key);
              removed.push({ user_id: key.slice(guildId.length + 1) });
            }
          }
          return { rows: removed };
        }
        const rows = [...db.entries()]
          .filter(([k]) => k.startsWith(`${guildId}:`))
          .map(([k, v]) => ({ user_id: k.slice(guildId.length + 1), ...v }));
        return { rows };
      },
    };
    const pgAdmin = new PostgresAdminStore(mockPool as never);
    await pgAdmin.setUserPermissions('g1', 'duos', ['coins', 'shop'], 'owner1');
    const qAfterSet = queries;
    expect(await pgAdmin.getUserPermissions('g1', 'duos')).toEqual(['coins', 'shop']);
    expect(queries).toBe(qAfterSet);
    expect(await pgAdmin.clearAllUserPermissions('g1')).toBe(1);
    expect(await pgAdmin.getUserPermissions('g1', 'duos')).toEqual([]);
  });
});
