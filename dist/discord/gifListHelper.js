import { EmbedBuilder } from 'discord.js';
import { GIF_EVENT_GROUPS } from '../engine/constants.js';
import { formatGifGroup } from './gifHelper.js';
const MAX_MESSAGE_EMBED_CHARS = 5000;
const MAX_FIELD_VALUE_CHARS = 920;
function splitGroupIntoFields(gifs, group) {
    const full = formatGifGroup(gifs, group.keys);
    if (full.length <= MAX_FIELD_VALUE_CHARS && !full.endsWith('...') && !full.endsWith('…')) {
        return [{ name: group.label, value: full, inline: false }];
    }
    const fields = [];
    let bucket = [];
    for (const key of group.keys) {
        const candidate = [...bucket, key];
        const text = formatGifGroup(gifs, candidate);
        if (bucket.length > 0 && (text.length > MAX_FIELD_VALUE_CHARS || text.endsWith('...') || text.endsWith('…'))) {
            const partLabel = fields.length === 0 ? group.label : `${group.label} (cont.)`;
            fields.push({ name: partLabel, value: formatGifGroup(gifs, bucket).slice(0, 1024), inline: false });
            bucket = [key];
        }
        else {
            bucket = candidate;
        }
    }
    if (bucket.length > 0) {
        const partLabel = fields.length === 0 ? group.label : `${group.label} (cont.)`;
        fields.push({ name: partLabel, value: formatGifGroup(gifs, bucket).slice(0, 1024), inline: false });
    }
    return fields;
}
/**
 * Splits GIF directory fields across message batches so combined embeds in any
 * single Discord response never approach the 6,000-character API ceiling.
 */
export function buildGifListMessageBatches(gifs, groups = GIF_EVENT_GROUPS) {
    const allFields = groups.flatMap((g) => splitGroupIntoFields(gifs, g));
    const fieldBatches = [];
    let current = [];
    let currentChars = 64; // room for title header
    for (const f of allFields) {
        const fieldCost = f.name.length + f.value.length;
        if (current.length > 0 && (currentChars + fieldCost > MAX_MESSAGE_EMBED_CHARS || current.length >= 25)) {
            fieldBatches.push(current);
            current = [f];
            currentChars = 64 + fieldCost;
        }
        else {
            current.push(f);
            currentChars += fieldCost;
        }
    }
    if (current.length > 0)
        fieldBatches.push(current);
    const total = fieldBatches.length;
    return fieldBatches.map((fields, idx) => {
        const suffix = total > 1 ? ` (${idx + 1}/${total})` : '';
        return [
            new EmbedBuilder()
                .setColor(0x0ea5e9)
                .setTitle(`🎞️ Interaction GIFs${suffix}`)
                .addFields(...fields),
        ];
    });
}
