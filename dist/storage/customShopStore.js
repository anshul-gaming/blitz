import { toGlobalScope } from './types.js';
function mapShopRow(r) {
    return {
        kind: r.kind,
        key: String(r.item_key),
        name: String(r.name),
        priceBsc: Number(r.price_bsc ?? 0),
        description: String(r.description ?? ''),
        assetPath: r.asset_path ?? undefined,
    };
}
export async function listCustomShopItemsPg(pool, guildId) {
    const res = await pool.query('SELECT item_key, kind, name, price_bsc, description, asset_path FROM custom_shop_items WHERE guild_id = $1 ORDER BY kind ASC, created_at ASC', [toGlobalScope(guildId)]);
    return res.rows.map(mapShopRow);
}
export async function upsertCustomShopItemPg(pool, guildId, item, createdBy) {
    await pool.query(`INSERT INTO custom_shop_items (guild_id, item_key, kind, name, price_bsc, description, asset_path, created_by, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (guild_id, item_key) DO UPDATE SET
       kind = EXCLUDED.kind, name = EXCLUDED.name, price_bsc = EXCLUDED.price_bsc,
       description = EXCLUDED.description, asset_path = EXCLUDED.asset_path,
       created_by = EXCLUDED.created_by, created_at = EXCLUDED.created_at`, [toGlobalScope(guildId), item.key.toLowerCase(), item.kind, item.name, Math.trunc(item.priceBsc), item.description, item.assetPath ?? null, createdBy, Date.now()]);
}
export async function deleteCustomShopItemPg(pool, guildId, key) {
    const res = await pool.query('DELETE FROM custom_shop_items WHERE guild_id = $1 AND item_key = $2', [toGlobalScope(guildId), key.toLowerCase()]);
    return (res.rowCount ?? 0) > 0;
}
export async function clearCustomShopItemsPg(pool, guildId, scope) {
    const g = toGlobalScope(guildId);
    const res = scope === 'all'
        ? await pool.query('DELETE FROM custom_shop_items WHERE guild_id = $1', [g])
        : await pool.query('DELETE FROM custom_shop_items WHERE guild_id = $1 AND kind = $2', [g, scope]);
    return Number(res.rowCount ?? 0);
}
export function listCustomShopItemsSqlite(db, guildId) {
    const rows = db
        .prepare('SELECT item_key, kind, name, price_bsc, description, asset_path FROM custom_shop_items WHERE guild_id = ? ORDER BY kind ASC, created_at ASC')
        .all(toGlobalScope(guildId));
    return rows.map(mapShopRow);
}
export function upsertCustomShopItemSqlite(db, guildId, item, createdBy) {
    db.prepare(`
    INSERT INTO custom_shop_items (guild_id, item_key, kind, name, price_bsc, description, asset_path, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(guild_id, item_key) DO UPDATE SET
      kind = excluded.kind, name = excluded.name, price_bsc = excluded.price_bsc,
      description = excluded.description, asset_path = excluded.asset_path,
      created_by = excluded.created_by, created_at = excluded.created_at
  `).run(toGlobalScope(guildId), item.key.toLowerCase(), item.kind, item.name, Math.trunc(item.priceBsc), item.description, item.assetPath ?? null, createdBy, Date.now());
}
export function deleteCustomShopItemSqlite(db, guildId, key) {
    const res = db.prepare('DELETE FROM custom_shop_items WHERE guild_id = ? AND item_key = ?').run(toGlobalScope(guildId), key.toLowerCase());
    return Number(res.changes ?? 0) > 0;
}
export function clearCustomShopItemsSqlite(db, guildId, scope) {
    const g = toGlobalScope(guildId);
    const res = scope === 'all'
        ? db.prepare('DELETE FROM custom_shop_items WHERE guild_id = ?').run(g)
        : db.prepare('DELETE FROM custom_shop_items WHERE guild_id = ? AND kind = ?').run(g, scope);
    return Number(res.changes ?? 0);
}
