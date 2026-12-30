import { MessageFlags } from 'discord.js';
/** Defer a slash interaction immediately before DB/network work, supporting unit-test mocks without deferReply. */
export async function safeDefer(interaction, ephemeral = false) {
    if (interaction.replied)
        return false;
    if (interaction.deferred)
        return true;
    if (typeof interaction.deferReply !== 'function')
        return false;
    await interaction.deferReply(ephemeral ? { flags: MessageFlags.Ephemeral } : undefined);
    return true;
}
/** Reply or editReply transparently whether the interaction was deferred or handled by a plain mock. */
export async function safeRespond(interaction, payload, didDefer = Boolean(interaction.deferred)) {
    if ((didDefer || interaction.deferred) && typeof interaction.editReply === 'function') {
        if (typeof payload === 'object' && payload !== null && 'flags' in payload) {
            const clean = { ...payload };
            delete clean.flags;
            return interaction.editReply(clean);
        }
        return interaction.editReply(payload);
    }
    return interaction.reply(payload);
}
