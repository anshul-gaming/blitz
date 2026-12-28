import { EmbedBuilder, MessageFlags } from 'discord.js';
export function formatDesignLabel(theme) {
    return theme === 'legacy' ? '🏛️ Legacy — Classic' : '⚡ Modern — Neon Blitz';
}
export async function handleDesignCommand(interaction, store) {
    const guildId = interaction.guildId;
    const userId = interaction.user.id;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const profileOpt = interaction.options.getString('profile');
    if (profileOpt)
        await store.setProfileField(guildId, userId, 'profile_design', profileOpt);
    const profile = await store.getProfile(guildId, userId);
    const embed = new EmbedBuilder()
        .setColor(profile.profileDesign === 'legacy' ? 0x5865f2 : 0x0ea5e9)
        .setTitle(profileOpt ? '✅ Profile Design Updated' : '🎨 Your Profile Design Setting')
        .setDescription('Choose between **Legacy (Classic — Default)** and **Modern (Neon Blitz)** for your `/profile` & `/stats` card.\n' +
        'All `/create` match rooms now use one unified Blitz Football design.')
        .addFields({ name: '🪪 Profile & Stats (`/profile`, `/stats`)', value: formatDesignLabel(profile.profileDesign), inline: true });
    await interaction.editReply({ embeds: [embed] });
}
