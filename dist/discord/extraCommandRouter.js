import { handleSlotAutocomplete } from './slotAutocomplete.js';
import { handleBadgeAutocomplete, handleBadgesCommand, handlePredictCommand } from './badgeAndPredictCommands.js';
import { handleBalanceOrClaimCommand, handleQuestsCommand } from './economyCommands.js';
import { handleEconAdminCommand, handleRemindersCommand } from './econAdminCommands.js';
import { handleFantasyCommand } from './fantasyCommands.js';
import { handleGifAutocomplete } from './adminCommands.js';
import { handleGiftAvatarAutocomplete, handleGiftCommand } from './giftCommands.js';
import { handleHallOfFameCommand } from './hallOfFameCommands.js';
import { handleImageAutocomplete, handleImageCommand } from './imageCommands.js';
import { handleLockCommand } from './lockCommands.js';
import { handleProfileAutocomplete } from './profileCommands.js';
import { handleShopAdminAutocomplete, handleShopAdminCommand } from './shopAdminCommands.js';
import { handleShopAndInventoryCommand, handleShopAutocomplete } from './shopCommands.js';
import { handleVoteAdminCommand, handleVoteCommand } from './topggCommands.js';
import { handleTournamentAutocomplete, handleTournamentCommand } from './tournamentCommands.js';
import { handleRankCommand } from './rankCommands.js';
import { handleTwoLegAutocomplete } from './twoLegCommands.js';
export async function routeExtraSlashCommand(interaction, store, ownerIds) {
    const cmd = interaction.commandName;
    if (cmd === 'bal' || cmd === 'cd' || cmd === 'daily' || cmd === 'weekly' || cmd === 'monthly' || cmd === 'give') {
        await handleBalanceOrClaimCommand(interaction, store);
        return true;
    }
    if (cmd === 'quests' || cmd === 'questadmin') {
        await handleQuestsCommand(interaction, store, ownerIds);
        return true;
    }
    if (cmd === 'rank') {
        await handleRankCommand(interaction, store);
        return true;
    }
    if (cmd === 'shop' || cmd === 'buy' || cmd === 'inv' || cmd === 'celebration') {
        await handleShopAndInventoryCommand(interaction, store);
        return true;
    }
    if (cmd === 'badges' || cmd === 'badgeadmin') {
        await handleBadgesCommand(interaction, store, ownerIds);
        return true;
    }
    if (cmd === 'predict' || cmd === 'predictadmin') {
        await handlePredictCommand(interaction, store, ownerIds);
        return true;
    }
    if (cmd === 'fantasy') {
        await handleFantasyCommand(interaction, store, ownerIds);
        return true;
    }
    if (cmd === 'vote') {
        await handleVoteCommand(interaction, store);
        return true;
    }
    if (cmd === 'voteadmin') {
        await handleVoteAdminCommand(interaction, store, ownerIds);
        return true;
    }
    if (cmd === 'econadmin') {
        await handleEconAdminCommand(interaction, store, ownerIds);
        return true;
    }
    if (cmd === 'lock') {
        await handleLockCommand(interaction, store, ownerIds);
        return true;
    }
    if (cmd === 'giftcoins' || cmd === 'giftavatar') {
        await handleGiftCommand(interaction, store, ownerIds);
        return true;
    }
    if (cmd === 'reminders') {
        await handleRemindersCommand(interaction, store);
        return true;
    }
    if (cmd === 'image') {
        await handleImageCommand(interaction, store, ownerIds);
        return true;
    }
    if (cmd === 'shopadmin') {
        await handleShopAdminCommand(interaction, store, ownerIds);
        return true;
    }
    if (cmd === 'tournament') {
        await handleTournamentCommand(interaction, store, ownerIds);
        return true;
    }
    if (cmd === 'halloffame') {
        await handleHallOfFameCommand(interaction, store, ownerIds);
        return true;
    }
    return false;
}
export async function routeAutocomplete(interaction, store, ownerIds, activeMatch) {
    try {
        if (interaction.commandName === 'swap' || interaction.commandName === 'kick' || interaction.commandName === 'sub') {
            await handleSlotAutocomplete(interaction, ownerIds, activeMatch);
        }
        else if (interaction.commandName === 'gif')
            await handleGifAutocomplete(interaction);
        else if (interaction.commandName === 'image')
            await handleImageAutocomplete(interaction);
        else if (interaction.commandName === 'shopadmin')
            await handleShopAdminAutocomplete(interaction, store);
        else if (interaction.commandName === 'buy')
            await handleShopAutocomplete(interaction, store);
        else if (interaction.commandName === 'badgeadmin')
            await handleBadgeAutocomplete(interaction, ownerIds);
        else if (interaction.commandName === 'tournament')
            await handleTournamentAutocomplete(interaction, store);
        else if (interaction.commandName === 'twoleg')
            await handleTwoLegAutocomplete(interaction, store);
        else if (interaction.commandName === 'giftavatar')
            await handleGiftAvatarAutocomplete(interaction, store);
        else
            await handleProfileAutocomplete(interaction, store);
    }
    catch (err) {
        console.error('[autocomplete] failed:', interaction.commandName, err);
    }
    if (!interaction.responded) {
        await interaction.respond([]).catch(() => { });
    }
}
