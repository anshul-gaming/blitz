import { isTournamentMatch } from '../engine/matchVisibility.js';
import type { EngineResult, GifEventKey, MatchState, PlayerSlot } from '../types/match.js';

export interface CommentaryBoxMeta {
  title: string;
  description: string;
  color: number;
  actorName?: string;
  actorAvatarUrl?: string;
}

const EVENT_COMMENTARY: Partial<Record<GifEventKey, { title: string; line: string; color: number }>> = {
  kickoff: { title: 'Kick-Off!', line: 'Whistle blows and play is underway!', color: 0x22c55e },
  kickoff_mid: { title: 'Kick-Off!', line: 'Played cleanly back into midfield.', color: 0x0ea5e9 },
  kickoff_def: { title: 'Kick-Off!', line: 'Dropped deep to build from the back.', color: 0x0ea5e9 },
  dribble: { title: 'Dribbled Past!', line: 'Silk on the ball — leaves the marker behind!', color: 0x0ea5e9 },
  keep: { title: 'Held Possession!', line: 'Shields the ball smartly and waits for an opening.', color: 0x0ea5e9 },
  keep_hold: { title: 'Hold-Up Play!', line: 'Strong link-up play opens space ahead.', color: 0x0ea5e9 },
  steam_through: { title: 'Steamed Through!', line: 'Powers forward past the press into midfield!', color: 0x0ea5e9 },
  pass: { title: 'Crisp Pass!', line: 'Moves the ball quickly across the pitch.', color: 0x0ea5e9 },
  pass_to_atk: { title: 'Pass to Attack!', line: 'Slides a sharp pass into the forward line.', color: 0x0ea5e9 },
  pass_to_mid: { title: 'Pass to Midfield!', line: 'Finds space in the middle of the park.', color: 0x0ea5e9 },
  pass_to_def: { title: 'Reset to Defense!', line: 'Recycles possession calmly at the back.', color: 0x0ea5e9 },
  long_pass_to_atk: { title: 'Long Ball!', line: 'Switches play directly to the striker!', color: 0x0ea5e9 },
  through_pass: { title: 'Through Ball!', line: 'Threads the needle behind the back line!', color: 0x0ea5e9 },
  through_pass_to_def: { title: 'Overlapping Run!', line: 'Splits the defense for the surging defender!', color: 0x0ea5e9 },
  pass_back: { title: 'Back Pass!', line: 'Keeps possession ticking by resetting.', color: 0x0ea5e9 },
  pass_right: { title: 'Wing Switch!', line: 'Pushes the ball out wide to the right.', color: 0x0ea5e9 },
  pass_left: { title: 'Wing Switch!', line: 'Spreads play sharply out to the left.', color: 0x0ea5e9 },
  whip_cross: { title: 'Whipped Cross!', line: 'Dangerous delivery whipped into the box!', color: 0xf59e0b },
  shot_clear: { title: 'Cleared!', line: 'Hoofs the danger clear from the box!', color: 0x64748b },
  tackle_win: { title: 'Tackled!', line: 'Clean challenge to win back possession!', color: 0x22c55e },
  foul_card: { title: 'Foul! Warning Card!', line: 'Late challenge draws a card and a set piece!', color: 0xef4444 },
  interception: { title: 'Intercepted!', line: 'Reads the play and cuts off the danger!', color: 0x22c55e },
  corner_interception: { title: 'Corner Cleared!', line: 'First to the delivery and clears the lines!', color: 0x22c55e },
  possession_forfeited_def: { title: 'Possession Lost!', line: 'Defense loses control and turns over the ball!', color: 0xef4444 },
  possession_forfeited_atk: { title: 'Possession Forfeited!', line: 'Timed out in attack — possession swings over!', color: 0xef4444 },
  kicking: { title: 'Strike Incoming!', line: 'Pulls the trigger — keeper gets ready to dive!', color: 0xf97316 },
  shot_missed: { title: 'Shot Missed!', line: 'Timed out before shooting — skews harmlessly wide!', color: 0xf59e0b },
  corner_wasted: { title: 'Set Piece Overhit!', line: 'Timed out on delivery — sails out for a Goal Kick!', color: 0xf59e0b },
  corner_afk_skip: { title: 'Defender Skipped (AFK)!', line: 'Missed their mark — next defender steps up!', color: 0xf59e0b },
  free_kick_taken: { title: 'Free Kick Taken!', line: 'Strikes the dead ball toward goal!', color: 0xf59e0b },
  free_kick_cross: { title: 'Free Kick Delivery!', line: 'Swings a dangerous set-piece ball into the area!', color: 0xf59e0b },
  free_kick_cross_cleared: { title: 'Free Kick Cleared!', line: 'Defensive wall reads the pass and clears!', color: 0x22c55e },
  free_kick_save: { title: 'Free Kick Saved!', line: 'Strong hands to deny the free kick!', color: 0xec4899 },
  free_kick: { title: 'FREE KICK GOAL!', line: 'Unstoppable dead-ball strike into the net!', color: 0x22c55e },
  free_kick_header_goal: { title: 'FREE KICK HEADER GOAL!', line: 'Meets the delivery with a towering header!', color: 0x22c55e },
  penalty: { title: 'PENALTY GOAL!', line: 'Coolly slots home from the spot!', color: 0x22c55e },
  penalty_save: { title: 'Penalty Saved!', line: 'Guesses right and palms away the spot kick!', color: 0xec4899 },
  shootout_kick: { title: 'Shootout Step-Up!', line: 'Steps up to the penalty spot under pressure!', color: 0xfacc15 },
  shootout_goal: { title: 'Penalty Scored!', line: 'Buried cleanly in the shootout!', color: 0x22c55e },
  shootout_save: { title: 'Penalty Saved!', line: 'Heroic shootout stop by the keeper!', color: 0xec4899 },
  shootout_left_goal: { title: 'Penalty Scored!', line: 'Tucked away into the left side!', color: 0x22c55e },
  shootout_left_miss: { title: 'Penalty Saved!', line: 'Keeper reads the left side and stops it!', color: 0xec4899 },
  shootout_centre_goal: { title: 'Penalty Scored!', line: 'Fired straight down the middle!', color: 0x22c55e },
  shootout_centre_miss: { title: 'Penalty Saved!', line: 'Keeper holds firm in the centre!', color: 0xec4899 },
  shootout_right_goal: { title: 'Penalty Scored!', line: 'Driven cleanly into the right side!', color: 0x22c55e },
  shootout_right_miss: { title: 'Penalty Saved!', line: 'Keeper dives right and makes the save!', color: 0xec4899 },
  shootout_afk_miss: { title: 'Penalty Missed (AFK)!', line: 'Timed out at the spot — shot missed!', color: 0xef4444 },
  shootout_afk_goal: { title: 'Penalty Scored (GK AFK)!', line: 'Keeper rooted to the spot!', color: 0x22c55e },
  corner: { title: 'Corner Kick!', line: 'Steps up to swing in the corner!', color: 0xf59e0b },
  corner_crossed: { title: 'Corner Crossed!', line: 'Delivered into the mixer for a header!', color: 0xf59e0b },
  corner_cleared: { title: 'Header Saved!', line: 'Keeper denies the header and claims it!', color: 0xec4899 },
  corner_header: { title: 'HEADER GOAL!', line: 'Rises highest and powers the header home!', color: 0x22c55e },
  save: { title: 'Saved!', line: 'Incredible agility — gets a strong hand to stop a certain goal!', color: 0xec4899 },
  longshot_save: { title: 'Long Shot Saved!', line: 'Flies across goal to tip the strike away!', color: 0xec4899 },
  corner_save: { title: 'Tipped to Corner!', line: 'At full stretch to parry it behind for a corner!', color: 0xf59e0b },
  dribble_shot_corner: { title: 'Tipped to Corner!', line: 'Sharp reflexes deflect it wide for a corner kick!', color: 0xf59e0b },
  goal: { title: 'GOAL!', line: 'Absolute screamer — finds the back of the net!', color: 0x22c55e },
  long_shot_goal: { title: 'LONG SHOT GOAL!', line: 'Rockets one from distance straight past the keeper!', color: 0x22c55e },
  timed_shot_goal: { title: 'TIMED SHOT GOAL!', line: 'Pinpoint timed finish right into the corner!', color: 0x22c55e },
  sub: { title: 'Substitution!', line: 'Fresh legs enter the pitch!', color: 0x0ea5e9 },
};

export function formatPlayerMention(match: MatchState, userId: string): string {
  if (!userId.startsWith('bot_')) return `<@${userId}>`;
  const slot = Object.values(match.slots).find((s) => s?.userId === userId);
  const name = slot?.displayName ?? match.stats[userId]?.username ?? 'Bot';
  return `**${name}** 🤖`;
}

export function findActorSlot(match: MatchState, actorUserId?: string): PlayerSlot | null {
  if (!actorUserId) return null;
  return Object.values(match.slots).find((s) => s?.userId === actorUserId) ?? null;
}

export function stripPeriodBannerLines(events: readonly string[]): string[] {
  return events.filter(
    (e) =>
      !e.includes('Half-Time (') &&
      !e.includes('Extra Time Break (') &&
      !e.includes('ET Half-Time (') &&
      !e.includes('Full Time (') &&
      !e.includes("120' AET Tie") &&
      !e.includes("90' Aggregate Tie") &&
      !e.includes('Penalty Shootout** will begin') &&
      !e.includes('Entering **Extra Time'),
  );
}

export function buildTurnCommentaryBox(
  match: MatchState,
  res: EngineResult,
  actionText: string,
): CommentaryBoxMeta {
  const actor = findActorSlot(match, res.actorUserId);
  const meta = res.gifEvent ? EVENT_COMMENTARY[res.gifEvent] : undefined;
  const title = meta?.title ?? (res.triggeredGoal ? 'GOAL!' : 'Match Action!');
  const flavor = meta?.line ?? (res.triggeredGoal ? 'Finds the back of the net!' : 'Play continues!');
  const color = meta?.color ?? (res.triggeredGoal ? 0x22c55e : 0x0ea5e9);
  const modeLabel = `${match.mode} (${isTournamentMatch(match) ? 'Tournament' : 'Casual'})`;
  void modeLabel;

  const desc = `*${flavor}*\n\n${actionText}`;
  return {
    title,
    description: desc,
    color,
    actorName: actor?.displayName ?? actor?.username,
    actorAvatarUrl: actor?.avatarUrl,
  };
}
