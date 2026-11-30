require('dotenv').config();
const { REST, Routes, SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');

const commands = [
  new SlashCommandBuilder()
    .setName('play')
    .setDescription('Start a new Wordlur game'),

  new SlashCommandBuilder()
    .setName('leaderboard')
    .setDescription('Show the top 10 players'),

  new SlashCommandBuilder()
    .setName('settings')
    .setDescription('Configure Wordlur settings for this server')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand(sub =>
      sub.setName('view').setDescription('View current settings'))
    .addSubcommand(sub =>
      sub.setName('cooldown').setDescription('Set cooldown between games (seconds)')
        .addIntegerOption(opt => opt.setName('seconds').setDescription('Cooldown in seconds').setRequired(true).setMinValue(0)))
    .addSubcommand(sub =>
      sub.setName('daily_limit').setDescription('Set max games per day per user')
        .addIntegerOption(opt => opt.setName('count').setDescription('Games per day').setRequired(true).setMinValue(1)))
    .addSubcommand(sub =>
      sub.setName('points_first').setDescription('Set points for first-guess win')
        .addIntegerOption(opt => opt.setName('points').setDescription('Points').setRequired(true).setMinValue(1)))
    .addSubcommand(sub =>
      sub.setName('points_later').setDescription('Set points for later-guess win')
        .addIntegerOption(opt => opt.setName('points').setDescription('Points').setRequired(true).setMinValue(1)))
    .addSubcommand(sub =>
      sub.setName('game_timeout').setDescription('Set game timeout (seconds)')
        .addIntegerOption(opt => opt.setName('seconds').setDescription('Timeout in seconds').setRequired(true).setMinValue(30)))
    .addSubcommand(sub =>
      sub.setName('weekly_role').setDescription('Set the weekly champion role')
        .addRoleOption(opt => opt.setName('role').setDescription('The role to assign weekly').setRequired(true))),

  new SlashCommandBuilder()
    .setName('channel')
    .setDescription('Manage Wordlur channels')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addSubcommand(sub =>
      sub.setName('setup').setDescription('Set the main channel for Wordlur')
        .addChannelOption(opt => opt.setName('channel').setDescription('The main channel').setRequired(true)))
    .addSubcommand(sub =>
      sub.setName('ignore').setDescription('Ignore a channel')
        .addChannelOption(opt => opt.setName('channel').setDescription('Channel to ignore').setRequired(true)))
    .addSubcommand(sub =>
      sub.setName('remove').setDescription('Remove a channel from the ignore list')
        .addChannelOption(opt => opt.setName('channel').setDescription('Channel to un-ignore').setRequired(true)))
].map(cmd => cmd.toJSON());

const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

(async () => {
  try {
    console.log('Registering slash commands...');
    await rest.put(
      Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID),
      { body: commands }
    );
    console.log('Slash commands registered successfully.');
  } catch (error) {
    console.error(error);
  }
})();