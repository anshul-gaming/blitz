import type { Client } from 'discord.js';
import type { Logger } from 'pino';
import type { IMatchStore } from '../storage/types.js';
import type { ReminderKind } from '../types/economy.js';

const LABELS: Record<ReminderKind, string> = {
  daily: '☀️ your `/daily` BFC reward is ready to claim!',
  weekly: '📅 your `/weekly` BFC reward is ready to claim!',
  monthly: '🗓️ your `/monthly` BFC reward is ready to claim!',
  vote: '🗳️ your 12h Top.gg `/vote` is ready!',
};

export class ReminderService {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly client: Client,
    private readonly store: IMatchStore,
    private readonly logger: Logger,
  ) {}

  start(intervalMs = 60_000): void {
    this.stop();
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const due = await this.store.economy.claimDueReminders(Date.now(), 25);
      for (const item of due) {
        const label = LABELS[item.kind];
        if (!label) continue;
        const user = await this.client.users.fetch(item.userId).catch(() => null);
        if (!user) continue;
        await user.send(`🔔 **Blitz Football Reminder:** ${label}`).catch(() => {});
      }
    } catch (err) {
      this.logger.warn({ err }, 'Reminder tick failed');
    } finally {
      this.running = false;
    }
  }
}
