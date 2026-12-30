import { Client, Events, GatewayIntentBits } from 'discord.js';
import pino from 'pino';
import { loadConfig } from './config.js';
import { registerSlashCommands } from './deployCommands.js';
import { BotLogService } from './discord/botLogService.js';
import { BotSpamGuard } from './discord/botSpamGuard.js';
import { dispatchLoggedInteraction } from './discord/interactionLogger.js';
import { MatchController } from './discord/matchController.js';
import { ReminderService } from './discord/reminderService.js';
import { acquireProcessLock, releaseProcessLock } from './processLock.js';
import { createMatchStore } from './storage/createMatchStore.js';
async function main() {
    const config = loadConfig();
    const logger = pino({ level: config.LOG_LEVEL });
    acquireProcessLock();
    if (!config.DISCORD_TOKEN) {
        logger.error('Missing DISCORD_TOKEN in .env — copy .env.example to .env and fill in your new bot token.');
        process.exit(1);
    }
    const client = new Client({
        intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
    });
    const store = await createMatchStore(config, logger);
    const controller = new MatchController(client, store, config, logger);
    const reminderService = new ReminderService(client, store, logger);
    const logService = new BotLogService(client, store, config, logger);
    const spamGuard = new BotSpamGuard();
    controller.logService = logService;
    logService.start();
    logService.attachLifecycleListeners();
    client.once(Events.ClientReady, async (readyClient) => {
        logger.info({ bot: readyClient.user.tag, id: readyClient.user.id }, 'Blitz Football Bot online');
        await readyClient.application.fetch().catch(() => null);
        controller.refreshOwnerIds();
        reminderService.start();
        const clientId = config.DISCORD_CLIENT_ID || readyClient.user.id;
        try {
            await registerSlashCommands(config.DISCORD_TOKEN, clientId, config.DISCORD_GUILD_ID || undefined, logger);
        }
        catch (err) {
            logger.error({ err }, 'Failed to register slash commands on startup');
        }
        await controller.restoreMatches();
    });
    client.on(Events.Error, (err) => {
        logger.error({ err }, 'Discord client error');
    });
    client.on(Events.Warn, (msg) => {
        logger.warn({ msg }, 'Discord client warning');
    });
    client.on(Events.ShardDisconnect, (event, id) => {
        logger.warn({ code: event.code, reason: event.reason, shard: id }, 'Discord gateway disconnected');
    });
    client.on(Events.ShardResume, (id, replayed) => {
        logger.info({ shard: id, replayed }, 'Discord gateway resumed');
    });
    client.on(Events.InteractionCreate, async (interaction) => {
        await dispatchLoggedInteraction(controller, spamGuard, interaction, logger);
    });
    client.on(Events.MessageCreate, async (message) => {
        await controller.handleMessage(message).catch((err) => logger.error({ err }, 'Unhandled message handler error'));
    });
    process.on('unhandledRejection', (reason) => {
        logger.error({ err: reason }, 'Unhandled promise rejection');
    });
    const shutdown = async () => {
        logger.info('Shutting down Blitz Football Bot...');
        logService.stop();
        reminderService.stop();
        controller.clearAllTimers();
        releaseProcessLock();
        await store.close();
        client.destroy();
        process.exit(0);
    };
    process.on('exit', () => releaseProcessLock());
    process.on('SIGINT', () => void shutdown());
    process.on('SIGTERM', () => void shutdown());
    await client.login(config.DISCORD_TOKEN);
}
main().catch((err) => {
    console.error('Fatal startup error:', err);
    process.exit(1);
});
