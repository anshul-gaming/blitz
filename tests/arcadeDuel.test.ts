import { describe, expect, it } from 'vitest';
import {
  chooseArcadeOrder, createArcadeDuel, forceResolveArcadeTimeout,
  respondArcadeChallenge, submitArcadeDuelPick, submitArcadeSave, submitArcadeShot,
} from '../src/engine/arcadeDuelEngine.js';
import { buildArcadeFinalEmbed, buildArcadeOutcomeEmbed, buildArcadePromptPayload } from '../src/discord/arcadeDuelEmbeds.js';
import { makeUser } from './helpers.js';

describe('Arcade 1v1 Street Minigame Engine & Embeds', () => {
  const startDuel = (bet = 0) => {
    const d = createArcadeDuel({
      id: 'arc1', guildId: 'g1', channelId: 'c1',
      challenger: makeUser('u1'), opponent: makeUser('u2'), betPerPlayer: bet,
    });
    expect(respondArcadeChallenge(d, 'u1', true).ok).toBe(false);
    expect(respondArcadeChallenge(d, 'u2', true, () => 0.1).ok).toBe(true);
    expect(chooseArcadeOrder(d, 'u1', 'FIRST').ok).toBe(true);
    return d;
  };

  it('resolves rock-paper-scissors Box Duel counters, Penalty vs Skill Move, and 2-try GK Saves', () => {
    const d = startDuel(20_000);
    // 1. HARD_TACKLE stops DRIBBLE cleanly (turnover to u2)
    expect(submitArcadeDuelPick(d, 'u1', 'atk', 'DRIBBLE').phaseChanged).toBe(false);
    const tkl = submitArcadeDuelPick(d, 'u2', 'def', 'HARD_TACKLE');
    expect(tkl.gifKey).toBe('tackle_win');
    expect(d.attackingSlot).toBe(2);
    expect(d.attacksTaken[1]).toBe(1);

    // 2. SKILL_MOVE beats HARD_TACKLE -> Penalty Shot (6 options) & saved cleanly
    submitArcadeDuelPick(d, 'u2', 'atk', 'SKILL_MOVE');
    const pen = submitArcadeDuelPick(d, 'u1', 'def', 'HARD_TACKLE');
    expect(d.isPenaltyShot).toBe(true);
    expect(d.shotOptions.length).toBe(6);
    expect(pen.gifKey).toBe('foul_card');

    submitArcadeShot(d, 'u2', 'Chip');
    expect(submitArcadeSave(d, 'u1', 'Top Left').phaseChanged).toBe(false);
    const saved = submitArcadeSave(d, 'u1', 'Chip');
    expect(saved.gifKey).toBe('penalty_save');
    expect(d.attackingSlot).toBe(1);

    // 3. QUICK_STRIKE blocked by JOCKEY vs beats CLOSE_DOWN -> 2 wrong saves -> GOAL!
    submitArcadeDuelPick(d, 'u1', 'atk', 'QUICK_STRIKE');
    expect(submitArcadeDuelPick(d, 'u2', 'def', 'JOCKEY').gifKey).toBe('interception');
    expect(d.attackingSlot).toBe(2);

    submitArcadeDuelPick(d, 'u2', 'atk', 'QUICK_STRIKE');
    submitArcadeDuelPick(d, 'u1', 'def', 'CLOSE_DOWN');
    expect(d.shotOptions.length).toBe(4);
    expect(buildArcadePromptPayload(d, 99999).components.length).toBe(1);
    submitArcadeShot(d, 'u2', 'Top Right');
    submitArcadeSave(d, 'u1', 'Top Left');
    const goal = submitArcadeSave(d, 'u1', 'Bottom Left');
    expect(goal.goalBySlot).toBe(2);
    expect(d.scores[2]).toBe(1);
  });

  it('handles AFK timeouts (GK 1st AFK warning embed without GIF, 2nd AFK Goal) and First-to-3 clinch', () => {
    const d = startDuel(0);
    // Shooter AFK timeout -> shot_missed turnover
    submitArcadeDuelPick(d, 'u1', 'atk', 'DRIBBLE');
    submitArcadeDuelPick(d, 'u2', 'def', 'JOCKEY');
    const shotAfk = forceResolveArcadeTimeout(d);
    expect(shotAfk.gifKey).toBe('shot_missed');
    expect(d.attackingSlot).toBe(2);

    // u2 gets shot -> u1 GK goes AFK Try #1 -> simple warn embed (no gifKey), then AFK Try #2 -> GOAL!
    submitArcadeDuelPick(d, 'u2', 'atk', 'DRIBBLE');
    submitArcadeDuelPick(d, 'u1', 'def', 'JOCKEY');
    submitArcadeShot(d, 'u2', 'Top Left');
    const gkWarn = forceResolveArcadeTimeout(d);
    expect(gkWarn.afkGkWarn).toBe(true);
    expect(gkWarn.gifKey).toBeUndefined();
    expect(gkWarn.embedFooterNote).toBe('Note: If he goes AFK again then Goal!');
    const warnEmbed = buildArcadeOutcomeEmbed(d, gkWarn.eventText!, 0xef4444, gkWarn.embedFooterNote).toJSON();
    expect(warnEmbed.footer?.text).toBe('Note: If he goes AFK again then Goal!');

    const gkGoal = forceResolveArcadeTimeout(d);
    expect(gkGoal.goalBySlot).toBe(2);
    expect(d.scores[2]).toBe(1);

    // Score 2 more for u2 -> reaches First to 3 Goals once rounds match!
    d.scores[2] = 3;
    d.attacksTaken = { 1: 3, 2: 2 };
    d.attackingSlot = 2;
    const endRes = forceResolveArcadeTimeout(d); // u2 attacks AFK turnover equalizing attacksTaken 3-3 -> u2 wins 3-0!
    expect(endRes.finished).toBe(true);
    expect(d.status).toBe('FINISHED');
    expect(d.winnerSlot).toBe(2);
    expect(buildArcadeFinalEmbed(d).toJSON().title).toContain('Player_u2');
  });
});
