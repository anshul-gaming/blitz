import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const EnvSchema = z.object({
  DISCORD_TOKEN: z.string().default(''),
  DISCORD_CLIENT_ID: z.string().default(''),
  DISCORD_GUILD_ID: z.string().optional().default(''),
  BOT_OWNER_ID: z.string().optional().default(''),
  DATABASE_URL: z.string().optional().default(''),
  DATABASE_SSL_REJECT_UNAUTHORIZED: z
    .enum(['true', 'false'])
    .optional()
    .default('false')
    .transform((v) => v === 'true'),
  TURN_TIMEOUT_SECONDS: z.coerce.number().int().min(10).max(300).default(60),
  HALFTIME_SECONDS: z.coerce.number().int().min(5).max(300).default(120),
  DATABASE_PATH: z.string().default('./data/blitz-football.db'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  LOG_GUILD_ID: z.string().optional().default(''),
  PRIVACY_POLICY_URL: z.string().optional().default(''),
  TERMS_OF_SERVICE_URL: z.string().optional().default(''),
  TOPGG_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .default('false')
    .transform((v) => v === 'true'),
  TOPGG_TOKEN: z.string().optional().default(''),
  TOPGG_VOTE_URL: z.string().optional().default(''),
});

export type AppConfig = z.infer<typeof EnvSchema>;

export function loadConfig(): AppConfig {
  return EnvSchema.parse(process.env);
}
