import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, StringSelectMenuBuilder, } from 'discord.js';
import { formatMatchMinuteHeadline } from '../engine/clock.js';
import { oppositeTeam } from '../engine/constants.js';
import { getDuelOptionSet, getSlot, getTeamCaptain, getTeamSlots5v5, is5v5Match, isTournamentMatch, resolveSlotByNumberOrPos, } from '../engine/stateMachine.js';
import { UI_THEME } from '../renderers/broadcastTheme.js';
import { formatPlayerMention } from './turnCommentary.js';
export function buildDuelPromptMeta(match) {
    const duel = match.duel;
    const optSet = getDuelOptionSet(match);
    const posSlot = optSet.possessionSlot;
    const facSlot = optSet.effectiveFacingSlot;
    const posRoleLabel = posSlot.role5v5 ?? duel.possessionRole;
    const facRoleLabel = facSlot.role5v5 ?? optSet.effectiveFacingRole;
    const defTeam = oppositeTeam(duel.possessingTeam);
    const flags = [];
    if (match.teams[defTeam].defReturningTurns > 0) {
        flags.push(`DEF returning (${match.teams[defTeam].defReturningTurns}t)${optSet.isEmergencyCover ? ' · MID cover' : ''}`);
    }
    if (facSlot.warningCard)
        flags.push(`🟨 ${facSlot.displayName} cannot tackle`);
    const posMenu = new StringSelectMenuBuilder()
        .setCustomId(`blitz:${match.id}:duel_pos`)
        .setPlaceholder(duel.possessionChoice ? `${posSlot.displayName} (${posRoleLabel}) · Locked` : `${posSlot.displayName} (${posRoleLabel})`)
        .setDisabled(Boolean(duel.possessionChoice))
        .addOptions(optSet.possessionOptions.map((o) => ({ label: o.label, value: o.id })));
    const multiGuess = optSet.facingMaxGuesses > 1;
    const hasTackle = optSet.facingOptions.some((o) => o.id === 'TACKLE');
    const facMenuOpts = multiGuess ? optSet.facingOptions.filter((o) => o.id !== 'TACKLE') : optSet.facingOptions;
    const facMenu = new StringSelectMenuBuilder()
        .setCustomId(`blitz:${match.id}:duel_fac`)
        .setPlaceholder(duel.facingChoice
        ? `${facSlot.displayName} (${facRoleLabel}) · Locked`
        : multiGuess
            ? `${facSlot.displayName} · Pick ${optSet.facingMaxGuesses} guesses`
            : `${facSlot.displayName} (${facRoleLabel})`)
        .setDisabled(Boolean(duel.facingChoice))
        .addOptions(facMenuOpts.map((o) => ({ label: o.label, value: o.id })));
    if (multiGuess) {
        facMenu.setMinValues(optSet.facingMaxGuesses).setMaxValues(optSet.facingMaxGuesses);
    }
    const components = [
        new ActionRowBuilder().addComponents(posMenu),
        new ActionRowBuilder().addComponents(facMenu),
    ];
    if (multiGuess && hasTackle) {
        components.push(new ActionRowBuilder().addComponents(new ButtonBuilder()
            .setCustomId(`blitz:${match.id}:duel_tackle`)
            .setLabel('Tackle (Challenge)')
            .setStyle(ButtonStyle.Danger)
            .setDisabled(Boolean(duel.facingChoice))));
    }
    return { duel, optSet, posSlot, facSlot, posRoleLabel, facRoleLabel, flags, components };
}
export function buildActivePhasePayload(match, timeoutUnixSec) {
    const clockLabel = formatMatchMinuteHeadline(match);
    const timerLine = `\n\n⏱️ Ends <t:${timeoutUnixSec}:R>`;
    if (match.subPhase === 'KICKOFF' && match.kickoffTeam) {
        const atk = getSlot(match, match.kickoffTeam, 'ATK');
        const embed = new EmbedBuilder()
            .setColor(UI_THEME.embedLive)
            .setAuthor({ name: `${clockLabel} · Kick-Off` })
            .setDescription(`⚽ ${formatPlayerMention(match, atk.userId)} (**${match.teams[match.kickoffTeam].name} ATK**)${timerLine}`);
        const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`blitz:${match.id}:kickoff_mid`).setLabel('Pass to MID').setStyle(ButtonStyle.Primary), new ButtonBuilder().setCustomId(`blitz:${match.id}:kickoff_def`).setLabel('Pass to DEF').setStyle(ButtonStyle.Secondary));
        return { content: formatPlayerMention(match, atk.userId), embeds: [embed], components: [row], files: [] };
    }
    if (match.subPhase === 'DUEL' && match.duel) {
        const { duel, optSet, posSlot, facSlot, posRoleLabel, facRoleLabel, flags, components } = buildDuelPromptMeta(match);
        const multiGuess = optSet.facingMaxGuesses > 1;
        const scoreStr = `${match.teams[1].name} ${match.teams[1].score} - ${match.teams[2].score} ${match.teams[2].name}`;
        const embed = new EmbedBuilder()
            .setColor(UI_THEME.embedBrand)
            .setAuthor({ name: `${clockLabel} · ${optSet.zone} Zone · ${scoreStr}` })
            .setDescription([
            `⚽ ${formatPlayerMention(match, posSlot.userId)} (\`${posRoleLabel}\`) ${duel.possessionChoice ? '✅ Ready' : '⏳ Choosing'}`,
            `🛡️ ${formatPlayerMention(match, facSlot.userId)} (\`${facRoleLabel}\`) ${duel.facingChoice ? '✅ Ready' : multiGuess ? `⏳ Pick ${optSet.facingMaxGuesses}` : '⏳ Choosing'}`,
            flags.length ? `*${flags.join(' · ')}*` : null,
        ].filter(Boolean).join('\n') + timerLine);
        return {
            content: `${formatPlayerMention(match, posSlot.userId)} vs ${formatPlayerMention(match, facSlot.userId)}`,
            embeds: [embed],
            components,
            files: [],
        };
    }
    if (match.subPhase === 'SET_PIECE_CAPTAIN_PICK' && match.captainPick) {
        const pick = match.captainPick;
        const cap = getTeamCaptain(match, pick.team);
        if (pick.kind === 'FREE_KICK' && !pick.freeKickMode) {
            const embed = new EmbedBuilder()
                .setColor(UI_THEME.embedWarning)
                .setAuthor({ name: `${clockLabel} · Free Kick` })
                .setDescription(`${formatPlayerMention(match, cap.userId)} choose **Direct** or **Indirect** Free Kick${timerLine}`);
            const modeMenu = new StringSelectMenuBuilder()
                .setCustomId(`blitz:${match.id}:fk_mode`)
                .setPlaceholder(`${cap.displayName} · Direct or Indirect`)
                .addOptions({ label: 'Direct Free Kick', description: '4-shot direct strike (Try #3 save -> Corner; Rain: Try #2+)', value: 'DIRECT' }, { label: 'Indirect Free Kick', description: '5-option pass to teammate -> unlocks a 6-header shot', value: 'INDIRECT' });
            return {
                content: formatPlayerMention(match, cap.userId),
                embeds: [embed],
                components: [new ActionRowBuilder().addComponents(modeMenu)],
                files: [],
            };
        }
        const label = pick.kind === 'FREE_KICK' ? `${pick.freeKickMode} FREE KICK` : pick.kind.replace('_', ' ');
        const embed = new EmbedBuilder()
            .setColor(pick.kind === 'PENALTY' ? UI_THEME.embedDanger : UI_THEME.embedWarning)
            .setAuthor({ name: `${clockLabel} · ${label}` })
            .setDescription(`${formatPlayerMention(match, cap.userId)} pick taker${timerLine}`);
        const takerOptions = is5v5Match(match)
            ? getTeamSlots5v5(match, pick.team).map((sl) => ({
                label: `${sl.role5v5 ?? sl.position}: ${sl.displayName}`.slice(0, 100),
                description: `Select ${sl.displayName} (${sl.role5v5 ?? sl.position})`.slice(0, 100),
                value: `SLOT:${sl.slot}`,
            }))
            : ['ATK', 'MID', 'DEF'].map((r) => {
                const sl = getSlot(match, pick.team, r);
                return {
                    label: `${r}: ${sl.displayName}`.slice(0, 100),
                    description: `Select ${sl.displayName} (${r}) for ${label.toLowerCase()}`.slice(0, 100),
                    value: r,
                };
            });
        const menu = new StringSelectMenuBuilder()
            .setCustomId(`blitz:${match.id}:setpiece_pick`)
            .setPlaceholder(`${cap.displayName} · Pick ${label} Taker`.slice(0, 150))
            .addOptions(takerOptions);
        return {
            content: formatPlayerMention(match, cap.userId),
            embeds: [embed],
            components: [new ActionRowBuilder().addComponents(menu)],
            files: [],
        };
    }
    if (match.subPhase === 'SHOOTING' && match.shooting) {
        const sh = match.shooting;
        const shooter = resolveSlotByNumberOrPos(match, sh.shootingTeam, sh.shooterRole, sh.shooterSlot);
        const tag = match.solo1v1 ? ` (${sh.shooterRole})` : '';
        const embed = new EmbedBuilder()
            .setColor(UI_THEME.embedWarning)
            .setAuthor({ name: `${clockLabel} · Shooting Chance${tag}` })
            .setDescription(`👟 ${formatPlayerMention(match, shooter.userId)}${tag} select shot placement (**${sh.options.length}** options)${timerLine}`);
        const menu = new StringSelectMenuBuilder()
            .setCustomId(`blitz:${match.id}:shoot`)
            .setPlaceholder(`${shooter.displayName} · Choose corner`)
            .addOptions(sh.options.map((opt) => ({ label: opt, value: opt })));
        return {
            content: formatPlayerMention(match, shooter.userId),
            embeds: [embed],
            components: [new ActionRowBuilder().addComponents(menu)],
            files: [],
        };
    }
    if (match.subPhase === 'SAVING' && match.saving) {
        const sv = match.saving;
        const defTeam = oppositeTeam(sv.shootingTeam);
        const saver = resolveSlotByNumberOrPos(match, defTeam, sv.saverRole, sv.saverSlot);
        const rem = sv.options.filter((o) => !sv.triedOptions.includes(o));
        const triedNote = !isTournamentMatch(match) && sv.triedOptions.length
            ? `\nTried: ~~${sv.triedOptions.join('~~, ~~')}~~`
            : '';
        const rainNote = match.matchVenue?.weather === 'Rain' && sv.context !== 'PENALTY' ? ' · 🌧️ Rain (Try #2+→Corner)' : '';
        const tag = match.solo1v1 ? ` (${sv.saverRole})` : '';
        const embed = new EmbedBuilder()
            .setColor(UI_THEME.embedDanger)
            .setAuthor({ name: `${clockLabel} · Save Attempt ${sv.attempt}/${sv.maxAttempts}${tag}` })
            .setDescription(`🧤 ${formatPlayerMention(match, saver.userId)}${tag} predict the shot${rainNote}${triedNote}${timerLine}`);
        const menu = new StringSelectMenuBuilder()
            .setCustomId(`blitz:${match.id}:save`)
            .setPlaceholder(`${saver.displayName} · Save try ${sv.attempt}/${sv.maxAttempts}`)
            .addOptions(rem.map((opt) => ({ label: opt, value: opt })));
        return {
            content: formatPlayerMention(match, saver.userId),
            embeds: [embed],
            components: [new ActionRowBuilder().addComponents(menu)],
            files: [],
        };
    }
    if (match.subPhase === 'CORNER_PASS' && match.cornerPass) {
        const cp = match.cornerPass;
        const taker = resolveSlotByNumberOrPos(match, cp.attackingTeam, cp.takerRole, cp.takerSlot);
        const isIndirectFk = cp.kind === 'INDIRECT_FK';
        const tag = match.solo1v1 ? ` (${cp.takerRole})` : '';
        const embed = new EmbedBuilder()
            .setColor(UI_THEME.embedWarning)
            .setAuthor({ name: `${clockLabel} · ${isIndirectFk ? 'Indirect Free Kick' : 'Corner Kick'}${tag}` })
            .setDescription(`🚩 ${formatPlayerMention(match, taker.userId)}${tag} ${isIndirectFk ? 'pick teammate pass (5)' : 'pick delivery'}${timerLine}`);
        const menu = new StringSelectMenuBuilder()
            .setCustomId(`blitz:${match.id}:corner_pass`)
            .setPlaceholder(`${taker.displayName} · ${isIndirectFk ? 'Free Kick Pass' : 'Delivery'}`)
            .addOptions(cp.options.map((opt) => ({ label: opt, value: opt })));
        return {
            content: formatPlayerMention(match, taker.userId),
            embeds: [embed],
            components: [new ActionRowBuilder().addComponents(menu)],
            files: [],
        };
    }
    if (match.subPhase === 'CORNER_INTERCEPT' && match.cornerIntercept) {
        const ci = match.cornerIntercept;
        const defTeam = oppositeTeam(ci.attackingTeam);
        const activeSlot = resolveSlotByNumberOrPos(match, defTeam, ci.currentRole, ci.currentSlot);
        const activeTag = activeSlot.role5v5 ?? ci.currentRole;
        const remaining = ci.options.filter((o) => !ci.triedOptions.includes(o));
        const triedNote = ci.triedOptions.length ? `\nMissed: ~~${ci.triedOptions.join('~~, ~~')}~~` : '';
        const isIndirectFk = ci.kind === 'INDIRECT_FK';
        const embed = new EmbedBuilder()
            .setColor(UI_THEME.embedWarning)
            .setAuthor({ name: `${clockLabel} · ${isIndirectFk ? 'Free Kick' : 'Corner'} Intercept (${activeTag})` })
            .setDescription(`${formatPlayerMention(match, activeSlot.userId)} (**${activeTag}**) guess the ${isIndirectFk ? 'free kick pass' : 'delivery'}${triedNote}${timerLine}`);
        const menu = new StringSelectMenuBuilder()
            .setCustomId(`blitz:${match.id}:corner_intercept`)
            .setPlaceholder(`${activeSlot.displayName} (${activeTag}) · ${isIndirectFk ? 'Guess FK Pass' : 'Guess Delivery'}`)
            .addOptions(remaining.map((opt) => ({ label: opt, value: opt })));
        return {
            content: formatPlayerMention(match, activeSlot.userId),
            embeds: [embed],
            components: [new ActionRowBuilder().addComponents(menu)],
            files: [],
        };
    }
    return null;
}
