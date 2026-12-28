import { getBotTurnStepKey, stepBotTurn } from '../engine/stateMachine.js';
import { dispatchPostTransitionEffects } from './interactionHandlers.js';
import { sendPendingHumanPromptIfReady, sendTurnOutcomeToChannel } from './matchPostEffects.js';
export async function runBotAutoStep(ctx, channelId, matchId, expectedStepKey) {
    const match = ctx.matches.get(channelId);
    if (!match || match.id !== matchId)
        return;
    if (getBotTurnStepKey(match) !== expectedStepKey)
        return;
    const res = stepBotTurn(match);
    if (!res?.ok)
        return;
    const channel = await ctx.getSendableChannel(channelId);
    const needTransition = Boolean(res.phaseChanged || res.triggeredGoal || res.triggeredHalftime || res.triggeredShootout || res.triggeredFulltime);
    if (!needTransition) {
        if (channel && res.events.length > 0) {
            await channel.send({ content: `🤖 ${res.events.join('\n')}` }).catch(() => { });
        }
        if (channel) {
            await sendPendingHumanPromptIfReady(ctx, channel, match, true);
        }
        await ctx.saveMatchState(match);
        ctx.scheduleTimersForMatch(match);
        return;
    }
    if (channel)
        await sendTurnOutcomeToChannel(ctx.store, channel, match, res);
    const deferSave = Boolean(channel) && (match.status === 'IN_PROGRESS' || match.status === 'PENALTY_SHOOTOUT');
    if (!deferSave)
        await ctx.saveMatchState(match);
    try {
        if (channel)
            await dispatchPostTransitionEffects(ctx, channel, match, res, deferSave);
    }
    finally {
        if (deferSave)
            await ctx.saveMatchState(match);
    }
    ctx.scheduleTimersForMatch(match);
}
