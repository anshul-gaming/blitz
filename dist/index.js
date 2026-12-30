import { Client, Events, GatewayIntentBits, MessageFlags } from 'discord.js';
import pino from 'pino';
import { loadConfig } from './config.js';
import { registerSlashCommands } from './deployCommands.js';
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
        intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
    });
    const store = await createMatchStore(config, logger);
    const controller = new MatchController(client, store, config, logger);
    const reminderService = new ReminderService(client, store, logger);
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
        try {
            if (interaction.isChatInputCommand()) {
                await controller.handleSlashCommand(interaction);
            }
            else if (interaction.isAutocomplete()) {
                const t0 = Date.now();
                await controller.handleAutocomplete(interaction);
                logger.info({ cmd: interaction.commandName, ms: Date.now() - t0, responded: interaction.responded }, 'Autocomplete handled');
            }
            else if (interaction.isButton()) {
                await controller.handleButton(interaction);
            }
            else if (interaction.isModalSubmit()) {
                await controller.handleModalSubmit(interaction);
            }
            else if (interaction.isStringSelectMenu()) {
                await controller.handleSelectMenu(interaction);
            }
        }
        catch (err) {
            const code = err?.code;
            if (code === 10062 || code === 40060) {
                logger.warn({ err, cmd: interaction.isChatInputCommand() ? interaction.commandName : undefined }, 'Discord interaction expired or already acknowledged');
                return;
            }
            logger.error({ err }, 'Unhandled interaction error');
            if (interaction.isRepliable()) {
                if (interaction.deferred && !interaction.replied) {
                    await interaction.editReply({ content: '⚠️ Something went wrong processing that action.' }).catch(() => { });
                }
                else if (!interaction.replied) {
                    await interaction
                        .reply({ content: '⚠️ Something went wrong processing that action.', flags: MessageFlags.Ephemeral })
                        .catch(() => { });
                }
            }
        }
    });
    client.on(Events.MessageCreate, async (message) => {
        await controller.handleMessage(message).catch((err) => logger.error({ err }, 'Unhandled message handler error'));
    });
    process.on('unhandledRejection', (reason) => {
        logger.error({ err: reason }, 'Unhandled promise rejection');
    });
    const shutdown = async () => {
        logger.info('Shutting down Blitz Football Bot...');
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
