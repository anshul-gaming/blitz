import { SlashCommandBuilder } from 'discord.js';
import { hallOfFameCommandBuilder } from './hallOfFameCommands.js';
import { giftCommandBuilders } from './giftCommands.js';
import { lfmCommandBuilders } from './lfmCommands.js';
import { questadminCommandBuilder, questsCommandBuilder } from './questCommands.js';
import { shopadminCommandBuilder } from './shopAdminCommands.js';

export const extraCommandBuilders = [
  new SlashCommandBuilder()
    .setName('formation')
    .setDescription('Set 5v5 formation (2-1-2 or 2-2-1, Captain/Host pre-start)')
    .addStringOption((o) =>
      o
        .setName('shape')
        .setDescription('Formation')
        .setRequired(true)
        .addChoices(
          { name: '2-2-1 (LW, RW, LM, RM, CB)', value: '2-2-1' },
          { name: '2-1-2 (LW, RW, CM, LB, RB — Dual GK)', value: '2-1-2' },
        ),
    ),

  new SlashCommandBuilder().setName('tl').setDescription('Show lobby inactivity time remaining (16m window)'),

  new SlashCommandBuilder()
    .setName('ratings')
    .setDescription('View player rating boxes & match performance impact breakdown')
    .addUserOption((o) => o.setName('player').setDescription('Filter by player').setRequired(false)),

  new SlashCommandBuilder()
    .setName('bal')
    .setDescription('View BFC cash & Prediction Tokens')
    .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(false)),

  new SlashCommandBuilder()
    .setName('give')
    .setDescription('Give BFC cash to another player (10m cooldown; 30k limit when ON)')
    .addUserOption((o) => o.setName('player').setDescription('Recipient player').setRequired(true))
    .addIntegerOption((o) => o.setName('amount').setDescription('Amount of BFC to send').setRequired(true).setMinValue(1)),

  new SlashCommandBuilder()
    .setName('cd')
    .setDescription('Check cooldowns for /daily, /weekly & /monthly rewards')
    .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(false)),

  new SlashCommandBuilder().setName('daily').setDescription('Claim your daily BFC Cash & streak bonus'),
  new SlashCommandBuilder().setName('weekly').setDescription('Claim your weekly BFC Cash reward'),
  new SlashCommandBuilder().setName('monthly').setDescription('Claim your monthly BFC Cash reward'),

  new SlashCommandBuilder()
    .setName('vote')
    .setDescription('Vote for Blitz Football on Top.gg for 12h BFC rewards (Locked until verified)')
    .addStringOption((o) =>
      o
        .setName('action')
        .setDescription('Action (defaults to Vote & Claim)')
        .setRequired(false)
        .addChoices(
          { name: 'Vote & Claim Reward', value: 'claim' },
          { name: 'Vote Link & Stats', value: 'status' },
          { name: 'Toggle 12h Reminder', value: 'reminder' },
        ),
    ),

  new SlashCommandBuilder()
    .setName('voteadmin')
    .setDescription('Manage Top.gg voting lock & rewards (Owner / Bot Admin)')
    .addSubcommand((s) => s.setName('status').setDescription('Check Top.gg lock & configuration status'))
    .addSubcommand((s) =>
      s
        .setName('unlock')
        .setDescription('Unlock /vote once Blitz Football is verified on Top.gg')
        .addIntegerOption((o) => o.setName('reward').setDescription('Base BFC reward per vote (default 2500)').setRequired(false).setMinValue(100))
        .addBooleanOption((o) => o.setName('weekend_bonus').setDescription('Double rewards on Fri/Sat/Sun UTC (default true)').setRequired(false))
        .addStringOption((o) => o.setName('url').setDescription('Custom Top.gg vote URL').setRequired(false)),
    )
    .addSubcommand((s) => s.setName('lock').setDescription('Lock /vote while waiting for Top.gg verification'))
    .addSubcommand((s) =>
      s
        .setName('config')
        .setDescription('Configure Top.gg reward, weekend 2x bonus, or URL')
        .addIntegerOption((o) => o.setName('reward').setDescription('Base BFC reward per vote').setRequired(false).setMinValue(100))
        .addBooleanOption((o) => o.setName('weekend_bonus').setDescription('Double rewards on weekends').setRequired(false))
        .addStringOption((o) => o.setName('url').setDescription('Custom Top.gg vote URL').setRequired(false)),
    )
    .addSubcommand((s) =>
      s
        .setName('test_claim')
        .setDescription('Grant a test vote claim (unlocked only)')
        .addUserOption((o) => o.setName('player').setDescription('Player (defaults to you)').setRequired(false)),
    ),

  new SlashCommandBuilder().setName('shop').setDescription('Browse the Blitz Shop (Celebrations, Avatars & Banners)'),

  new SlashCommandBuilder()
    .setName('buy')
    .setDescription('Purchase an item from /shop')
    .addStringOption((o) => o.setName('item').setDescription('Item key (e.g. olise, ronaldo, goal_celeb)').setRequired(true).setAutocomplete(true)),

  new SlashCommandBuilder().setName('inv').setDescription('View your owned celebrations, avatars & banners'),

  new SlashCommandBuilder()
    .setName('celebration')
    .setDescription('Set your custom Goal, Hattrick, or Save celebration GIF (if owned)')
    .addStringOption((o) =>
      o
        .setName('type')
        .setDescription('Celebration slot')
        .setRequired(true)
        .addChoices(
          { name: 'Goal Celebration', value: 'goal' },
          { name: 'Hattrick Celebration', value: 'hattrick' },
          { name: 'Save Celebration', value: 'save' },
        ),
    )
    .addStringOption((o) => o.setName('url').setDescription('GIF URL').setRequired(false))
    .addAttachmentOption((o) => o.setName('file').setDescription('Upload GIF').setRequired(false)),

  questsCommandBuilder,
  questadminCommandBuilder,
  ...giftCommandBuilders,

  new SlashCommandBuilder()
    .setName('rank')
    .setDescription('View Season Ranks (Global Division & Champions Division) + Rewards')
    .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(false)),

  new SlashCommandBuilder()
    .setName('badges')
    .setDescription('View Blitz Badges and earned milestones')
    .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(false)),

  new SlashCommandBuilder()
    .setName('badgeadmin')
    .setDescription('Assign or remove staff Blitz Badges (Owner / Bot Admin)')
    .addSubcommand((s) =>
      s
        .setName('add')
        .setDescription('Grant a badge')
        .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true))
        .addStringOption((o) => o.setName('badge').setDescription('Badge ID').setRequired(true).setAutocomplete(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('remove')
        .setDescription('Revoke a badge')
        .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true))
        .addStringOption((o) => o.setName('badge').setDescription('Badge ID').setRequired(true).setAutocomplete(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('secrets')
        .setDescription('View hidden badges, secret rules & player progress (Bot Owner only)')
        .addUserOption((o) => o.setName('player').setDescription('Inspect player progress').setRequired(false)),
    ),

  new SlashCommandBuilder()
    .setName('predict')
    .setDescription('Match Predictions & Leaderboard')
    .addSubcommand((s) => s.setName('list').setDescription('List active & past prediction matches'))
    .addSubcommand((s) =>
      s
        .setName('submit')
        .setDescription('Submit prediction answers')
        .addIntegerOption((o) => o.setName('match_id').setDescription('Prediction Match ID').setRequired(true))
        .addStringOption((o) => o.setName('answers').setDescription('Comma-separated answers (e.g. 2-1, Yes, Spain)').setRequired(true)),
    )
    .addSubcommand((s) => s.setName('leaderboard').setDescription('View Prediction Points Leaderboard')),

  new SlashCommandBuilder()
    .setName('predictadmin')
    .setDescription('Manage prediction matches (Owner / Bot Admin)')
    .addSubcommand((s) =>
      s
        .setName('create')
        .setDescription('Create a new prediction fixture')
        .addStringOption((o) => o.setName('title').setDescription('Fixture (e.g. Brazil vs Norway)').setRequired(true))
        .addStringOption((o) => o.setName('questions').setDescription('Questions separated by |').setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('resolve')
        .setDescription('Resolve a fixture and award Prediction Points')
        .addIntegerOption((o) => o.setName('match_id').setDescription('Prediction ID').setRequired(true))
        .addStringOption((o) => o.setName('answers').setDescription('Comma-separated correct answers').setRequired(true)),
    ),

  new SlashCommandBuilder()
    .setName('fantasy')
    .setDescription('Blitz Fantasy League commands')
    .addSubcommand((s) => s.setName('toggle').setDescription('Enable/disable Fantasy tracking (Admin)').addBooleanOption((o) => o.setName('enabled').setDescription('On/Off').setRequired(true)))
    .addSubcommand((s) =>
      s
        .setName('create')
        .setDescription('Draft your 3-player Fantasy squad')
        .addStringOption((o) => o.setName('name').setDescription('Squad name').setRequired(true))
        .addUserOption((o) => o.setName('player1').setDescription('Player 1').setRequired(true))
        .addUserOption((o) => o.setName('player2').setDescription('Player 2').setRequired(true))
        .addUserOption((o) => o.setName('player3').setDescription('Player 3').setRequired(true)),
    )
    .addSubcommand((s) => s.setName('myteam').setDescription('View a player Fantasy squad').addUserOption((o) => o.setName('player').setDescription('Owner').setRequired(false)))
    .addSubcommand((s) => s.setName('leaderboard').setDescription('View Fantasy League Leaderboard')),

  new SlashCommandBuilder()
    .setName('reminders')
    .setDescription('Toggle DM reminders when /daily, /weekly, /monthly & /vote reset')
    .addStringOption((o) =>
      o.setName('state').setDescription('Enable, disable, or view').setRequired(false)
        .addChoices({ name: 'ON (Enable DMs)', value: 'on' }, { name: 'OFF (Disable DMs)', value: 'off' }, { name: 'Status', value: 'status' }),
    ),

  new SlashCommandBuilder()
    .setName('econadmin')
    .setDescription('Economy & moderation controls (Owner / Coins, Blacklist & Mod Staff)')
    .addSubcommand((s) =>
      s.setName('balance').setDescription('Add, remove, or set user BFC Cash / Tokens')
        .addStringOption((o) => o.setName('action').setDescription('Action').setRequired(true).addChoices({ name: 'Add', value: 'add' }, { name: 'Remove', value: 'remove' }, { name: 'Set Exact', value: 'set' }))
        .addUserOption((o) => o.setName('player').setDescription('Target player').setRequired(true))
        .addIntegerOption((o) => o.setName('cash').setDescription('BFC Cash').setRequired(false).setMinValue(0))
        .addIntegerOption((o) => o.setName('tokens').setDescription('Prediction Tokens').setRequired(false).setMinValue(0)),
    )
    .addSubcommand((s) =>
      s.setName('blacklist').setDescription('Block or unblock a user from Blitz Football matches & economy')
        .addStringOption((o) => o.setName('action').setDescription('Action').setRequired(true).addChoices({ name: 'Add', value: 'add' }, { name: 'Remove', value: 'remove' }, { name: 'List', value: 'list' }))
        .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(false))
        .addStringOption((o) => o.setName('reason').setDescription('Reason').setRequired(false).setMaxLength(120)),
    )
    .addSubcommand((s) =>
      s.setName('limit').setDescription('Toggle /give transfer limit ON (max 30k + 10m cd) or OFF (unlimited + 10m cd)')
        .addBooleanOption((o) => o.setName('enabled').setDescription('Enable 30k /give transfer limit?').setRequired(true))
        .addIntegerOption((o) => o.setName('max_amount').setDescription('Max BFC per /give when limit is ON (default 30000)').setRequired(false).setMinValue(1000)),
    )
    .addSubcommand((s) =>
      s.setName('fivevfive').setDescription('Enable or lock 5v5 mode in /create (preserves 5v5 code)')
        .addBooleanOption((o) => o.setName('enabled').setDescription('Allow /create size:5v5?').setRequired(true)),
    )
    .addSubcommand((s) =>
      s.setName('admin').setDescription('Manage Economy & Shop managers (Bot Owner only)')
        .addStringOption((o) => o.setName('action').setDescription('Action').setRequired(true).addChoices({ name: 'Add', value: 'add' }, { name: 'Remove', value: 'remove' }, { name: 'List', value: 'list' }))
        .addUserOption((o) => o.setName('user').setDescription('Target user').setRequired(false)),
    )
    .addSubcommand((s) =>
      s.setName('reset').setDescription('Wipe economy and/or career stats before release (Bot Owner only)')
        .addStringOption((o) => o.setName('scope').setDescription('What to wipe').setRequired(true).addChoices({ name: 'Economy + Shop + Quests', value: 'economy' }, { name: 'Match Stats + History', value: 'stats' }, { name: 'Everything (Economy + Stats)', value: 'all' }))
        .addStringOption((o) => o.setName('confirm').setDescription('Type exact CONFIRM to wipe').setRequired(true)),
    ),

  new SlashCommandBuilder()
    .setName('image')
    .setDescription('List, preview, or manually replace match & lobby images (Owner & Image Managers)')
    .addSubcommand((s) => s.setName('list').setDescription('View all image slots and active overrides'))
    .addSubcommand((s) =>
      s.setName('view').setDescription('Preview the currently active image for a slot')
        .addStringOption((o) => o.setName('slot').setDescription('Image slot (type to search, e.g. bernabeu, old_trafford)').setRequired(true).setAutocomplete(true)),
    )
    .addSubcommand((s) =>
      s.setName('set').setDescription('Set a custom URL or uploaded image for a slot')
        .addStringOption((o) => o.setName('slot').setDescription('Image slot (type to search, e.g. bernabeu, old_trafford)').setRequired(true).setAutocomplete(true))
        .addStringOption((o) => o.setName('url').setDescription('Direct image URL (PNG/JPG/WebP)').setRequired(false))
        .addAttachmentOption((o) => o.setName('file').setDescription('Upload an image file').setRequired(false)),
    )
    .addSubcommand((s) =>
      s.setName('reset').setDescription('Revert an image slot back to the built-in local default')
        .addStringOption((o) => o.setName('slot').setDescription('Image slot (type to search, e.g. bernabeu, old_trafford)').setRequired(true).setAutocomplete(true)),
    ),

  shopadminCommandBuilder,
  hallOfFameCommandBuilder,
  ...lfmCommandBuilders,
];
