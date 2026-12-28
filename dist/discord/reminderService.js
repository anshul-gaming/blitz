const LABELS = {
    daily: '☀️ your `/daily` BSC reward is ready to claim!',
    weekly: '📅 your `/weekly` BSC reward is ready to claim!',
    monthly: '🗓️ your `/monthly` BSC reward is ready to claim!',
    vote: '🗳️ your 12h Top.gg `/vote` is ready!',
};
export class ReminderService {
    client;
    store;
    logger;
    timer = null;
    running = false;
    constructor(client, store, logger) {
        this.client = client;
        this.store = store;
        this.logger = logger;
    }
    start(intervalMs = 60_000) {
        this.stop();
        this.timer = setInterval(() => void this.tick(), intervalMs);
        this.timer.unref?.();
    }
    stop() {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }
    async tick() {
        if (this.running)
            return;
        this.running = true;
        try {
            const due = await this.store.economy.claimDueReminders(Date.now(), 25);
            for (const item of due) {
                const label = LABELS[item.kind];
                if (!label)
                    continue;
                const user = await this.client.users.fetch(item.userId).catch(() => null);
                if (!user)
                    continue;
                await user.send(`🔔 **Blitz Soccer Reminder:** ${label}`).catch(() => { });
            }
        }
        catch (err) {
            this.logger.warn({ err }, 'Reminder tick failed');
        }
        finally {
            this.running = false;
        }
    }
}
