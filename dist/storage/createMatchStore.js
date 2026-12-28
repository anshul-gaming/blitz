import { PostgresMatchStore } from './postgresMatchStore.js';
/** Initialize PostgreSQL (if DATABASE_URL is configured) or lazily fall back to local node:sqlite. */
export async function createMatchStore(config, logger) {
    if (config.DATABASE_URL) {
        const pgStore = new PostgresMatchStore(config.DATABASE_URL, config.DATABASE_SSL_REJECT_UNAUTHORIZED, logger);
        await pgStore.init();
        logger?.info('Connected to PostgreSQL (Aiven) match store');
        return pgStore;
    }
    let SqliteMatchStore;
    try {
        ({ SqliteMatchStore } = await import('./sqliteMatchStore.js'));
    }
    catch (err) {
        throw new Error(`Local SQLite fallback requires Node >= 22.5 (node:sqlite), or configure DATABASE_URL for PostgreSQL. (${String(err)})`);
    }
    const sqliteStore = new SqliteMatchStore(config.DATABASE_PATH);
    await sqliteStore.init();
    logger?.info({ path: config.DATABASE_PATH }, 'Connected to SQLite match store');
    return sqliteStore;
}
