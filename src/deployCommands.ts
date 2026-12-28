import { pathToFileURL } from 'node:url';
import { REST, Routes } from 'discord.js';
import pino from 'pino';
import { loadConfig } from './config.js';
import { getSlashCommandJson } from './discord/commands.js';

export async function registerSlashCommands(
  token: string,
  clientId: string,
  guildId?: string,
  logger?: pino.Logger,
): Promise<void> {
  const rest = new REST({ version: '10' }).setToken(token);
  const body = getSlashCommandJson();

  if (guildId) {
    await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body });
    logger?.info({ count: body.length, guildId }, 'Deployed guild slash commands');
  } else {
    await rest.put(Routes.applicationCommands(clientId), { body });
    logger?.info({ count: body.length }, 'Deployed global slash commands');
  }
}

// Allow running standalone via `pnpm run deploy-commands`
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cfg = loadConfig();
  const log = pino({ level: cfg.LOG_LEVEL });
  if (!cfg.DISCORD_TOKEN || !cfg.DISCORD_CLIENT_ID) {
    log.error('DISCORD_TOKEN and DISCORD_CLIENT_ID are required in .env to deploy commands.');
    process.exit(1);
  }
  registerSlashCommands(cfg.DISCORD_TOKEN, cfg.DISCORD_CLIENT_ID, cfg.DISCORD_GUILD_ID || undefined, log)
    .then(() => process.exit(0))
    .catch((err) => {
      log.error({ err }, 'Command deployment failed');
      process.exit(1);
    });
}
