import { OFFICIAL_TEST_GUILD_ID } from '../engine/constants.js';
export const DEFAULT_LOG_GUILD_ID = OFFICIAL_TEST_GUILD_ID;
export const LOG_CATEGORY_NAME = 'Blitz Football logging';
export const LOG_SETTING_KEY = 'log_guild_id';
export const BOT_LOG_CHANNEL_DEFS = [
    { key: 'guild-join-logs', topic: 'Servers adding Blitz Football + guild/bot totals' },
    { key: 'guild-leave-logs', topic: 'Servers removing Blitz Football + guild/bot totals' },
    { key: 'command-logs', topic: 'Slash command execution telemetry across servers' },
    { key: 'command-error-logs', topic: 'Failed slash commands, component errors, and stack traces' },
    { key: 'match-logs', topic: 'Completed & cancelled matches with lineups, scores & MVP' },
    { key: 'currency-logs', topic: 'All BFC cash & token gains, claims, shop buys & transfers' },
    { key: 'vote-logs', topic: 'Top.gg vote claims, streaks & weekend bonus logs', fallback: 'currency-logs' },
    { key: 'gift-logs', topic: 'Staff gifts (/giftcoins, /giftavatar), profile & badge grants', fallback: 'currency-logs' },
    { key: 'tournament-logs', topic: 'Tournament management, /twoleg series & /halloffame dispatches', fallback: 'match-logs' },
    { key: 'penalty-duel-logs', topic: '1v1 /penalty shootout duel challenges & results', fallback: 'match-logs' },
    { key: 'blacklist-add-remove-logs', topic: 'Manual user blacklist additions & removals' },
    { key: 'autospammer-blacklist-logs', topic: 'Automated per-user spam rate-limit blocks' },
    { key: 'autoguild-spam-blacklist-logs', topic: 'Automated per-guild burst spam alerts' },
    { key: 'admin-add-logs', topic: 'Bot Owner staff role / permission grants' },
    { key: 'admin-remove-logs', topic: 'Bot Owner staff role / permission revokes & clears' },
    { key: 'config-logs', topic: 'Bot configuration edits (/gif, /image, /shopadmin, /questadmin, /econadmin reset)', fallback: 'command-logs' },
    { key: 'shard-logs', topic: 'Gateway shard online, disconnect, resume & error events' },
    { key: 'database-backup', topic: 'Storage health, DB row counts & backup summary heartbeats' },
    { key: 'profile-transfer-logs', topic: 'Profile transfer audit events' },
];
export function normalizeChannelSlug(name) {
    return name
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '');
}
