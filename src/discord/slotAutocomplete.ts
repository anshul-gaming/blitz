import type { AutocompleteInteraction } from 'discord.js';
import { SLOT_MAPPING } from '../engine/constants.js';
import { get5v5SlotMapping } from '../engine/fiveVfiveTables.js';
import { getActorCaptainTeam, is5v5Match } from '../engine/stateMachine.js';
import { resolveSafeDisplayName } from '../renderers/avatarCache.js';
import type { MatchState, Position, SlotNumber, TeamId } from '../types/match.js';

interface SlotOptionEntry {
  slot: SlotNumber;
  team: TeamId;
  position: Position;
  occupied: boolean;
  label: string;
}

function buildEntries(match: MatchState | null): SlotOptionEntry[] {
  if (match && is5v5Match(match)) {
    const f1 = match.formations?.[1] ?? '2-2-1';
    const f2 = match.formations?.[2] ?? '2-2-1';
    const entries: SlotOptionEntry[] = [];
    for (let i = 1; i <= 10; i += 1) {
      const slot = i as SlotNumber;
      const meta = get5v5SlotMapping(f1, f2, slot);
      const occupant = match.slots[slot];
      const roleTag = `${meta.role5v5} (${meta.position}) Team ${meta.team}`;
      const suffix = occupant ? ` — ${resolveSafeDisplayName(occupant.displayName, occupant.username)}` : ' (Open)';
      entries.push({
        slot,
        team: meta.team,
        position: meta.position,
        occupied: Boolean(occupant),
        label: `${roleTag}${suffix}`.slice(0, 100),
      });
    }
    return entries;
  }

  const entries: SlotOptionEntry[] = [];
  for (let i = 1; i <= 6; i += 1) {
    const slot = i as 1 | 2 | 3 | 4 | 5 | 6;
    const meta = SLOT_MAPPING[slot];
    const occupant = match?.slots[slot];
    const base = `${meta.position} Team ${meta.team}`;
    const suffix = occupant
      ? ` — ${resolveSafeDisplayName(occupant.displayName, occupant.username)}`
      : match
        ? ' (Open)'
        : '';
    entries.push({
      slot,
      team: meta.team,
      position: meta.position,
      occupied: Boolean(occupant),
      label: `${base}${suffix}`.slice(0, 100),
    });
  }
  return entries;
}

export function buildMatchSlotChoices(
  match: MatchState | null,
  cmd: string,
  userId: string,
  isOwner: boolean,
  focusedName: string,
  queryRaw: string,
  otherSlot?: number | null,
  selectedTeam?: number | null,
): Array<{ name: string; value: number }> {
  let list = buildEntries(match);

  if (match) {
    const isHost = userId === match.hostId || isOwner;
    const capTeam = getActorCaptainTeam(match, userId);

    if (cmd === 'kick') {
      list = list.filter((e) => e.occupied);
    } else if (cmd === 'sub') {
      if (selectedTeam === 1 || selectedTeam === 2) {
        list = list.filter((e) => e.team === selectedTeam);
      } else if (!isOwner && capTeam) {
        list = list.filter((e) => e.team === capTeam);
      }
    } else if (cmd === 'swap') {
      if (!isHost && capTeam) {
        list = list.filter((e) => e.team === capTeam);
      }
      if (otherSlot) {
        const other = list.find((e) => e.slot === otherSlot);
        list = list.filter((e) => e.slot !== otherSlot);
        if (match.status === 'HALFTIME' && other) {
          list = list.filter((e) => e.team === other.team && e.occupied);
        } else if (other && !other.occupied) {
          list = list.filter((e) => e.occupied);
        }
      }
    }
  }

  const q = queryRaw.trim().toLowerCase();
  if (q) {
    list = list.filter((e) => e.label.toLowerCase().includes(q) || String(e.slot) === q);
  }
  return list.slice(0, 25).map((e) => ({ name: e.label, value: e.slot }));
}

export async function handleSlotAutocomplete(
  interaction: AutocompleteInteraction,
  ownerIds?: Set<string>,
  activeMatch?: MatchState | null,
): Promise<void> {
  const match = activeMatch ?? null;
  const focused = interaction.options.getFocused(true);
  const cmd = interaction.commandName;
  const isOwner = Boolean(ownerIds?.has(interaction.user.id));
  const otherSlot =
    cmd === 'swap'
      ? interaction.options.getInteger(focused.name === 'player1' ? 'player2' : 'player1')
      : null;
  const selectedTeam = cmd === 'sub' ? interaction.options.getInteger('team') : null;
  const choices = buildMatchSlotChoices(
    match,
    cmd,
    interaction.user.id,
    isOwner,
    focused.name,
    String(focused.value ?? ''),
    otherSlot,
    selectedTeam,
  );
  await interaction.respond(choices).catch(() => {});
}
