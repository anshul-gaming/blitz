import { EmbedBuilder } from 'discord.js';
import { GIF_EVENT_GROUPS, type GifCategoryGroup } from '../engine/constants.js';
import type { GifEventKey } from '../types/match.js';
import { formatGifGroup } from './gifHelper.js';

const MAX_MESSAGE_EMBED_CHARS = 5000;
const MAX_FIELD_VALUE_CHARS = 920;

interface ChunkField {
  name: string;
  value: string;
  inline: false;
}

function splitGroupIntoFields(gifs: Record<string, string>, group: GifCategoryGroup): ChunkField[] {
  const full = formatGifGroup(gifs, group.keys);
  if (full.length <= MAX_FIELD_VALUE_CHARS && !full.endsWith('...') && !full.endsWith('…')) {
    return [{ name: group.label, value: full, inline: false }];
  }

  const fields: ChunkField[] = [];
  let bucket: GifEventKey[] = [];
  for (const key of group.keys) {
    const candidate = [...bucket, key];
    const text = formatGifGroup(gifs, candidate);
    if (bucket.length > 0 && (text.length > MAX_FIELD_VALUE_CHARS || text.endsWith('...') || text.endsWith('…'))) {
      const partLabel = fields.length === 0 ? group.label : `${group.label} (cont.)`;
      fields.push({ name: partLabel, value: formatGifGroup(gifs, bucket).slice(0, 1024), inline: false });
      bucket = [key];
    } else {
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
export function buildGifListMessageBatches(
  gifs: Record<string, string>,
  groups: readonly GifCategoryGroup[] = GIF_EVENT_GROUPS,
): EmbedBuilder[][] {
  const allFields = groups.flatMap((g) => splitGroupIntoFields(gifs, g));
  const fieldBatches: ChunkField[][] = [];
  let current: ChunkField[] = [];
  let currentChars = 64; // room for title header

  for (const f of allFields) {
    const fieldCost = f.name.length + f.value.length;
    if (current.length > 0 && (currentChars + fieldCost > MAX_MESSAGE_EMBED_CHARS || current.length >= 25)) {
      fieldBatches.push(current);
      current = [f];
      currentChars = 64 + fieldCost;
    } else {
      current.push(f);
      currentChars += fieldCost;
    }
  }
  if (current.length > 0) fieldBatches.push(current);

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
