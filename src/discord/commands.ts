import { SlashCommandBuilder } from 'discord.js';
import { GIF_EVENT_GROUPS, MAX_MINIGAME_BET_BFC, MIN_MINIGAME_BET_BFC } from '../engine/constants.js';
import { botadminCommandBuilder } from './botAdminCommands.js';
import { extraCommandBuilders } from './commandDefsEconomy.js';
import { lockCommandBuilder } from './lockCommands.js';
import { logsetupCommandBuilder } from './logAdminCommands.js';
import { minigameCommandBuilder } from './minigameCommands.js';
import { tournamentCommandBuilder } from './tournamentCommands.js';
import { twolegCommandBuilder } from './twoLegCommands.js';

const GIF_CATEGORY_CHOICES = GIF_EVENT_GROUPS.map((g) => ({ name: `${g.label} (${g.keys.length})`, value: g.id }));
const POS_CHOICES = [{ name: 'Attack (ATK)', value: 'ATK' }, { name: 'Midfield (MID)', value: 'MID' }, { name: 'Defence (DEF)', value: 'DEF' }];
const TEAM_CHOICES = [{ name: 'Team 1', value: 1 }, { name: 'Team 2', value: 2 }];
const PRESET_KIND_CHOICES = [{ name: 'Avatar', value: 'avatar' }, { name: 'Banner', value: 'banner' }];

export const commandBuilders = [
  new SlashCommandBuilder()
    .setName('create')
    .setDescription('Create a new Blitz Football match lobby in this channel (3v3 or 5v5)')
    .addStringOption((o) =>
      o
        .setName('mode')
        .setDescription('Match format')
        .setRequired(true)
        .addChoices(
          { name: 'Classic (90m)', value: 'Classic' },
          { name: 'Knockout (ET + Pens)', value: 'Knockout' },
        ),
    )
    .addStringOption((o) =>
      o
        .setName('size')
        .setDescription('Team size (default 3v3)')
        .setRequired(false)
        .addChoices({ name: '3v3', value: '3v3' }, { name: '5v5 (Formations 2-2-1 / 2-1-2)', value: '5v5' }),
    )
    .addStringOption((o) =>
      o
        .setName('type')
        .setDescription('Match type (default Casual)')
        .setRequired(false)
        .addChoices(
          { name: 'Casual (Shots & GK guesses shown)', value: 'Casual' },
          { name: 'Tournament (Shots & GK guesses hidden)', value: 'Tournament' },
        ),
    ),

  new SlashCommandBuilder().setName('join').setDescription('Join the active match lobby (3v3: 6, 5v5: 10)'),
  new SlashCommandBuilder().setName('leave').setDescription('Leave pre-match lobby (locked once full)'),
  new SlashCommandBuilder()
    .setName('kick')
    .setDescription('Kick a player or bot from pre-match lobby (Host / Admin)')
    .addUserOption((o) => o.setName('player').setDescription('Player to kick from the lobby').setRequired(false))
    .addIntegerOption((o) =>
      o.setName('slot').setDescription('Slot to kick (auto-detects 3v3 or 5v5)').setRequired(false).setMinValue(1).setMaxValue(10).setAutocomplete(true),
    ),
  new SlashCommandBuilder().setName('lineup').setDescription('View the current match lineup (works in lobby and live)'),
  new SlashCommandBuilder().setName('livescore').setDescription('Show Live Match Score (unlocked when full)'),

  new SlashCommandBuilder()
    .setName('swap')
    .setDescription('Swap slots (Pre-match or 2m Half-Time only; Captain: own team)')
    .addIntegerOption((o) => o.setName('player1').setDescription('First position/slot to swap (auto-detects 3v3 or 5v5)').setRequired(true).setMinValue(1).setMaxValue(10).setAutocomplete(true))
    .addIntegerOption((o) => o.setName('player2').setDescription('Second position/slot to swap (auto-detects 3v3 or 5v5)').setRequired(true).setMinValue(1).setMaxValue(10).setAutocomplete(true)),

  new SlashCommandBuilder()
    .setName('cc')
    .setDescription('Change team captain (Host only)')
    .addIntegerOption((o) => o.setName('team').setDescription('Team').setRequired(true).addChoices(...TEAM_CHOICES))
    .addStringOption((o) => o.setName('pos').setDescription('Position').setRequired(true).addChoices(...POS_CHOICES)),

  new SlashCommandBuilder()
    .setName('ch')
    .setDescription('Transfer match host to another user (Current Host or Admin)')
    .addUserOption((o) => o.setName('player').setDescription('New match host').setRequired(true)),

  new SlashCommandBuilder()
    .setName('ctn')
    .setDescription('Rename team (Host: either; Captain: own team)')
    .addIntegerOption((o) => o.setName('team').setDescription('Team').setRequired(true).addChoices(...TEAM_CHOICES))
    .addStringOption((o) => o.setName('name').setDescription('New name').setRequired(true).setMaxLength(32)),

  new SlashCommandBuilder()
    .setName('sub')
    .setDescription('Request a player substitution (Captain or Owner; incoming player must /subconfirm)')
    .addStringOption((o) => o.setName('pos').setDescription('Position').setRequired(true).addChoices(...POS_CHOICES))
    .addUserOption((o) => o.setName('player').setDescription('Incoming player').setRequired(true))
    .addIntegerOption((o) => o.setName('slot').setDescription('Exact slot (optional; auto-detects 3v3 or 5v5)').setRequired(false).setMinValue(1).setMaxValue(10).setAutocomplete(true))
    .addIntegerOption((o) => o.setName('team').setDescription('Target team override (Bot Owner / optional)').setRequired(false).addChoices(...TEAM_CHOICES)),

  new SlashCommandBuilder().setName('subconfirm').setDescription('Confirm a pending substitution request to enter the match'),

  new SlashCommandBuilder()
    .setName('penalty')
    .setDescription('Challenge a player to a 1v1 Penalty Shootout')
    .addUserOption((o) => o.setName('opponent').setDescription('Player to challenge').setRequired(true))
    .addIntegerOption((o) =>
      o.setName('bet').setDescription('Optional BFC wager (10,000 - 50,000; omit for free)').setRequired(false).setMinValue(MIN_MINIGAME_BET_BFC).setMaxValue(MAX_MINIGAME_BET_BFC),
    ),

  minigameCommandBuilder,

  new SlashCommandBuilder().setName('yeet').setDescription('Cancel match or active 1v1 /penalty shootout (AFK / Host / Admin)'),
  new SlashCommandBuilder().setName('toss').setDescription('Coin toss for Centre / Side kickoff'),
  new SlashCommandBuilder().setName('start').setDescription('Start the match (Host only)'),

  new SlashCommandBuilder()
    .setName('stats')
    .setDescription('View full Blitz Football player profile & stats')
    .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(false)),

  new SlashCommandBuilder()
    .setName('tprofile')
    .setDescription('View a player\'s Tournament Goals, Assists & Saves')
    .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(false)),

  new SlashCommandBuilder()
    .setName('profile')
    .setDescription('View or customize your player profile, equipped cosmetics & bio')
    .addSubcommand((s) => s.setName('view').setDescription('View profile card').addUserOption((o) => o.setName('player').setDescription('Player').setRequired(false)))
    .addSubcommand((s) =>
      s
        .setName('equip')
        .setDescription('Equip an avatar or banner from your inventory')
        .addStringOption((o) =>
          o
            .setName('type')
            .setDescription('Avatar or Banner')
            .setRequired(true)
            .addChoices({ name: 'Avatar', value: 'avatar' }, { name: 'Banner', value: 'banner' }),
        )
        .addStringOption((o) =>
          o
            .setName('name')
            .setDescription('Name or key of the avatar/banner in your inventory')
            .setRequired(true)
            .setAutocomplete(true),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('badge_limit')
        .setDescription('Set max number of badges shown on your profile (0-8)')
        .addIntegerOption((o) => o.setName('count').setDescription('Max badges to display (0 = hide, default 5)').setRequired(true).setMinValue(0).setMaxValue(8)),
    )
    .addSubcommand((s) => s.setName('set_bio').setDescription('Set your profile tagline').addStringOption((o) => o.setName('bio').setDescription('Bio text').setRequired(true).setMaxLength(150)))
    .addSubcommand((s) =>
      s
        .setName('clear')
        .setDescription('Reset your avatar, banner, or bio to default')
        .addStringOption((o) =>
          o.setName('target').setDescription('What to reset').setRequired(true).addChoices(
            { name: 'Avatar', value: 'avatar' },
            { name: 'Banner', value: 'banner' },
            { name: 'Bio', value: 'bio' },
          ),
        ),
    )
    .addSubcommand((s) =>
      s.setName('presets').setDescription('Browse global avatar & banner presets').addStringOption((o) => o.setName('kind').setDescription('Filter').setRequired(false).addChoices(...PRESET_KIND_CHOICES)),
    ),

  new SlashCommandBuilder()
    .setName('profileadmin')
    .setDescription('Manage global Avatar & Banner presets (Owner & Bot Admins)')
    .addSubcommand((s) =>
      s
        .setName('add')
        .setDescription('Add or update a named avatar or banner preset')
        .addStringOption((o) => o.setName('kind').setDescription('Type').setRequired(true).addChoices(...PRESET_KIND_CHOICES))
        .addStringOption((o) => o.setName('name').setDescription('Preset name (e.g. rodri, ronaldo)').setRequired(true).setMaxLength(32))
        .addStringOption((o) => o.setName('url').setDescription('Image URL').setRequired(false))
        .addAttachmentOption((o) => o.setName('file').setDescription('Upload image').setRequired(false)),
    )
    .addSubcommand((s) =>
      s
        .setName('remove')
        .setDescription('Remove an avatar or banner preset')
        .addStringOption((o) => o.setName('kind').setDescription('Type').setRequired(true).addChoices(...PRESET_KIND_CHOICES))
        .addStringOption((o) => o.setName('name').setDescription('Preset name').setRequired(true).setAutocomplete(true)),
    )
    .addSubcommand((s) =>
      s.setName('list').setDescription('List all saved avatar & banner presets').addStringOption((o) => o.setName('kind').setDescription('Filter').setRequired(false).addChoices(...PRESET_KIND_CHOICES)),
    )
    .addSubcommand((s) =>
      s
        .setName('tournament')
        .setDescription('Add or set Tournament Goals, Assists & Saves for a player')
        .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true))
        .addIntegerOption((o) => o.setName('goals').setDescription('Tournament Goals').setRequired(true).setMinValue(0))
        .addIntegerOption((o) => o.setName('assists').setDescription('Tournament Assists').setRequired(true).setMinValue(0))
        .addIntegerOption((o) => o.setName('saves').setDescription('Tournament Saves').setRequired(true).setMinValue(0))
        .addIntegerOption((o) => o.setName('matches').setDescription('Tournament Matches').setRequired(false).setMinValue(0))
        .addStringOption((o) =>
          o
            .setName('mode')
            .setDescription('Add or overwrite (default: add)')
            .setRequired(false)
            .addChoices({ name: 'Add to existing', value: 'add' }, { name: 'Set exact values', value: 'set' }),
        ),
    ),

  new SlashCommandBuilder()
    .setName('leaderboard')
    .setDescription('View global leaderboard')
    .addStringOption((o) =>
      o
        .setName('metric')
        .setDescription('Category')
        .setRequired(false)
        .addChoices(
          { name: 'Global Rank Points', value: 'rank_points' },
          { name: 'Champions Rank Points', value: 'tournament_rank_points' },
          { name: 'Matches Played', value: 'matches_played' },
          { name: 'Goals', value: 'goals' },
          { name: 'Assists', value: 'assists' },
          { name: 'MVPs', value: 'mvps' },
          { name: 'Saves', value: 'saves' },
          { name: 'Wins', value: 'wins' },
          { name: 'Interceptions', value: 'interceptions' },
          { name: 'Tackles Won', value: 'tackles_won' },
          { name: 'Tournament Goals', value: 'tournament_goals' },
          { name: 'Tournament Assists', value: 'tournament_assists' },
          { name: 'Tournament Saves', value: 'tournament_saves' },
        ),
    ),

  new SlashCommandBuilder()
    .setName('gif')
    .setDescription('Configure interaction GIFs (Owner & GIF Managers)')
    .addSubcommand((sub) =>
      sub
        .setName('set')
        .setDescription('Save a GIF URL or file for a match interaction')
        .addStringOption((o) => o.setName('category').setDescription('Category filter (browse all event slots)').setRequired(false).addChoices(...GIF_CATEGORY_CHOICES))
        .addStringOption((o) => o.setName('event').setDescription('Interaction event (type to search, or omit to pick from menu)').setRequired(false).setAutocomplete(true))
        .addStringOption((o) => o.setName('url').setDescription('GIF URL').setRequired(false))
        .addAttachmentOption((o) => o.setName('file').setDescription('Upload GIF').setRequired(false)),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Remove GIF')
        .addStringOption((o) => o.setName('category').setDescription('Category filter (browse all event slots)').setRequired(false).addChoices(...GIF_CATEGORY_CHOICES))
        .addStringOption((o) => o.setName('event').setDescription('Interaction event').setRequired(false).setAutocomplete(true)),
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('List configured GIFs'))
    .addSubcommand((sub) => sub.setName('defaults').setDescription('Fill any unset interaction GIF slots with curated pro-football defaults')),

  botadminCommandBuilder,
  lockCommandBuilder,
  logsetupCommandBuilder,
  tournamentCommandBuilder,
  twolegCommandBuilder,

  new SlashCommandBuilder()
    .setName('design')
    .setDescription('Choose Modern or Legacy card theme for your /profile & /stats')
    .addStringOption((o) =>
      o
        .setName('profile')
        .setDescription('Theme used for your /profile and /stats card')
        .setRequired(false)
        .addChoices(
          { name: 'Legacy — Classic Embed (Default)', value: 'legacy' },
          { name: 'Modern — Neon Blitz Card', value: 'modern' },
        ),
    ),

  new SlashCommandBuilder().setName('help').setDescription('Show Blitz Football commands'),
  ...extraCommandBuilders,
];

export function getSlashCommandJson() {
  return commandBuilders.map((b) => b.toJSON());
}
