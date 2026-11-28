require('dotenv').config();
const { Client, GatewayIntentBits, Events, EmbedBuilder } = require('discord.js');
const fs = require('fs');
const express = require('express');

const SCORES_FILE = './scores.json';
const WORDS = [
  'apple', 'brave', 'crane', 'drove', 'eagle',
  'flame', 'grape', 'house', 'input', 'joker',
  'knife', 'lemon', 'music', 'night', 'ocean',
  'piano', 'queen', 'radio', 'stone', 'tiger',
  'unity', 'voice', 'water', 'youth', 'zebra'
];

function loadScores() {
  if (!fs.existsSync(SCORES_FILE)) {
    fs.writeFileSync(SCORES_FILE, '{}');
    return {};
  }
  const data = fs.readFileSync(SCORES_FILE, 'utf8');
  return JSON.parse(data || '{}');
}

function saveScores(scores) {
  fs.writeFileSync(SCORES_FILE, JSON.stringify(scores, null, 2));
}

function addPoints(userId, points) {
  const scores = loadScores();
  scores[userId] = (scores[userId] || 0) + points;
  saveScores(scores);
}

function maskWord(word) {
  const letters = word.split('');
  const visibleIndices = new Set();
  const count = Math.max(1, Math.floor(word.length / 2));
  while (visibleIndices.size < count) {
    visibleIndices.add(Math.floor(Math.random() * word.length));
  }
  return letters.map((ch, i) => (visibleIndices.has(i) ? ch : '_')).join(' ');
}

const activeGames = new Map();

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent]
});

client.once(Events.ClientReady, (c) => {
  console.log(`Wordlur is online as ${c.user.tag}`);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === 'play') {
    await handlePlay(interaction);
  } else if (interaction.commandName === 'leaderboard') {
    await handleLeaderboard(interaction);
  }
});

async function handlePlay(interaction) {
  const channelId = interaction.channelId;

  if (activeGames.has(channelId)) {
    return interaction.reply({
      content: 'A game is already running in this channel. Please finish it first.',
      ephemeral: true
    });
  }

  const word = WORDS[Math.floor(Math.random() * WORDS.length)];
  const masked = maskWord(word);
  let attempts = 0;

  const gameData = { word, attempts, active: true };
  activeGames.set(channelId, gameData);

  const embed = new EmbedBuilder()
    .setTitle('Wordlur')
    .setDescription(`Guess the word: **${masked}**\n\nType your guess in this channel.`)
    .setColor(0x5865F2)
    .setFooter({ text: 'First guess = 50 points, later = 25 points' });

  await interaction.reply({ embeds: [embed] });

  const filter = (msg) => msg.author.id === interaction.user.id && msg.content.length > 0;
  const collector = interaction.channel.createMessageCollector({
    filter,
    time: 120000
  });

  collector.on('collect', async (msg) => {
    const guess = msg.content.trim().toLowerCase();
    gameData.attempts += 1;

    if (guess === word) {
      collector.stop('correct');
      activeGames.delete(channelId);

      const points = gameData.attempts === 1 ? 50 : 25;
      addPoints(interaction.user.id, points);

      const winEmbed = new EmbedBuilder()
        .setTitle('Correct!')
        .setDescription(`The word was **${word}**.\nYou earned **${points}** points.`)
        .setColor(0x57F287);

      await msg.reply({ embeds: [winEmbed] });
    } else {
      const maskedNow = maskWord(word);
      await msg.reply(`Wrong guess. The word is still: **${maskedNow}**`);
    }
  });

  collector.on('end', (collected, reason) => {
    if (reason === 'time') {
      activeGames.delete(channelId);
      interaction.followUp(`Time is up. The word was **${word}**.`);
    }
  });
}

async function handleLeaderboard(interaction) {
  const scores = loadScores();
  const sorted = Object.entries(scores)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);

  if (sorted.length === 0) {
    return interaction.reply({ content: 'No scores yet. Play a game first!', ephemeral: true });
  }

  const lines = sorted.map(([userId, points], index) => {
    return `${index + 1}. <@${userId}> — **${points}** points`;
  });

  const embed = new EmbedBuilder()
    .setTitle('Wordlur Leaderboard')
    .setDescription(lines.join('\n'))
    .setColor(0xFEE75C);

  await interaction.reply({ embeds: [embed] });
}

const app = express();
app.get('/', (req, res) => res.send('Wordlur is alive'));
app.listen(3000, () => console.log('Keep-alive server on port 3000'));

client.login(process.env.DISCORD_TOKEN);