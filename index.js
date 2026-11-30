require('dotenv').config();
const { Client, GatewayIntentBits, Events, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const fs = require('fs');
const cron = require('node-cron');

const DATA_FILE = '/data/data.json';
const LIMITS = {
  cooldown: { min: 0, max: 3600 },
  dailyLimit: { min: 1, max: 15 },
  pointsFirst: { min: 1, max: 100 },
  pointsLater: { min: 1, max: 50 },
  gameTimeout: { min: 30, max: 600 }
};

const WORDS = [
  'apple','brave','crane','drove','eagle','flame','grape','house','input','joker',
  'knife','lemon','music','night','ocean','piano','queen','radio','stone','tiger',
  'unity','voice','water','youth','zebra','adore','baker','cabin','daisy','ember',
  'fable','giant','honey','ivory','jelly','karma','lunar','magic','noble','opera',
  'pearl','quilt','raven','sugar','tulip','ultra','vivid','waltz','xenon','yacht',
  'zesty','amber','bloom','crisp','dwell','elbow','frost','glide','haste','inbox',
  'jumbo','kneel','latch','mirth','nudge','olive','prism','quest','roast','spine',
  'trace','usher','vapor','wheat','yield','zippy','adopt','brisk','charm','dizzy',
  'eager','flick','gloom','hinge','igloo','jolly','kiosk','lyric','mango','novel',
  'otter','pouch','quirk','rally','swirl','thorn','udder','vixen','witty','yearn'
];

const DEFAULT_SETTINGS = {
  cooldown: 300,
  dailyLimit: 10,
  pointsFirst: 50,
  pointsLater: 25,
  gameTimeout: 120,
  weeklyRole: null
};

function loadData() {
  if (!fs.existsSync(DATA_FILE)) {
    const initial = { guilds: {}, users: {}, weekly: { lastReset: null, leader: null } };
    fs.writeFileSync(DATA_FILE, JSON.stringify(initial, null, 2));
    return initial;
  }
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch {
    return { guilds: {}, users: {}, weekly: { lastReset: null, leader: null } };
  }
}

function saveData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

function clampSettings(settings) {
  settings.cooldown = Math.min(Math.max(settings.cooldown, LIMITS.cooldown.min), LIMITS.cooldown.max);
  settings.dailyLimit = Math.min(Math.max(settings.dailyLimit, LIMITS.dailyLimit.min), LIMITS.dailyLimit.max);
  settings.pointsFirst = Math.min(Math.max(settings.pointsFirst, LIMITS.pointsFirst.min), LIMITS.pointsFirst.max);
  settings.pointsLater = Math.min(Math.max(settings.pointsLater, LIMITS.pointsLater.min), LIMITS.pointsLater.max);
  settings.gameTimeout = Math.min(Math.max(settings.gameTimeout, LIMITS.gameTimeout.min), LIMITS.gameTimeout.max);

  if (settings.pointsLater > settings.pointsFirst) {
    settings.pointsLater = settings.pointsFirst;
  }

  return settings;
}

function getGuildSettings(data, guildId) {
  if (!data.guilds[guildId]) {
    data.guilds[guildId] = {
      mainChannel: null,
      ignoredChannels: [],
      settings: { ...DEFAULT_SETTINGS }
    };
  }
  if (!data.guilds[guildId].settings) {
    data.guilds[guildId].settings = { ...DEFAULT_SETTINGS };
  }
  clampSettings(data.guilds[guildId].settings);
  return data.guilds[guildId];
}

function getUser(data, userId) {
  if (!data.users[userId]) {
    data.users[userId] = {
      totalPoints: 0,
      weeklyPoints: 0,
      lastPlayed: 0,
      dailyCount: 0,
      lastDailyReset: new Date().toISOString().slice(0, 10)
    };
  }
  return data.users[userId];
}

function resetDailyIfNeeded(user) {
  const today = new Date().toISOString().slice(0, 10);
  if (user.lastDailyReset !== today) {
    user.dailyCount = 0;
    user.lastDailyReset = today;
  }
}

let lastWord = null;

function pickWord() {
  let word;
  do {
    word = WORDS[Math.floor(Math.random() * WORDS.length)];
  } while (word === lastWord && WORDS.length > 1);
  lastWord = word;
  return word;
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
const cooldowns = new Map();

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent]
});

client.once(Events.ClientReady, (c) => {
  console.log(`Wordlur is online as ${c.user.tag}`);
  startWeeklyCron();
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  try {
    if (interaction.commandName === 'play') await handlePlay(interaction);
    else if (interaction.commandName === 'leaderboard') await handleLeaderboard(interaction);
    else if (interaction.commandName === 'settings') await handleSettings(interaction);
    else if (interaction.commandName === 'channel') await handleChannel(interaction);
  } catch (err) {
    console.error(err);
    const msg = `Error: ${err.message}`.slice(0, 1900);
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: msg, ephemeral: true }).catch(() => {});
    } else {
      await interaction.reply({ content: msg, ephemeral: true }).catch(() => {});
    }
  }
});

async function handlePlay(interaction) {
  const data = loadData();
  const guildId = interaction.guildId;
  const channelId = interaction.channelId;
  const guild = getGuildSettings(data, guildId);

  if (!guild.mainChannel) {
    return interaction.reply({
      content: 'Wordlur is not set up in this server. An admin must run `/channel setup` first.',
      ephemeral: true
    });
  }

  if (channelId !== guild.mainChannel) {
    return interaction.reply({
      content: `Wordlur only works in <#${guild.mainChannel}>.`,
      ephemeral: true
    });
  }

  if (guild.ignoredChannels.includes(channelId)) {
    return interaction.reply({ content: 'This channel is ignored.', ephemeral: true });
  }

  if (activeGames.has(channelId)) {
    return interaction.reply({ content: 'A game is already running in this channel.', ephemeral: true });
  }

  const user = getUser(data, interaction.user.id);
  resetDailyIfNeeded(user);

  const now = Date.now();
  const lastPlay = cooldowns.get(interaction.user.id) || 0;
  const elapsed = Math.floor((now - lastPlay) / 1000);
  if (elapsed < guild.settings.cooldown) {
    const remaining = guild.settings.cooldown - elapsed;
    return interaction.reply({
      content: `Cooldown active. Try again in **${remaining}s**.`,
      ephemeral: true
    });
  }

  if (user.dailyCount >= guild.settings.dailyLimit) {
    return interaction.reply({
      content: `Daily limit reached (${guild.settings.dailyLimit} games). Try again tomorrow.`,
      ephemeral: true
    });
  }

  const word = pickWord();
  const masked = maskWord(word);
  activeGames.set(channelId, { word, attempts: 0, userId: interaction.user.id });
  user.dailyCount += 1;
  cooldowns.set(interaction.user.id, now);
  saveData(data);

  const embed = new EmbedBuilder()
    .setTitle('Wordlur')
    .setDescription(`Guess the word: **${masked}**\n\nType your guess in this channel.`)
    .setColor(0x5865F2)
    .setFooter({ text: `First guess = ${guild.settings.pointsFirst} pts | Later = ${guild.settings.pointsLater} pts` });

  await interaction.reply({ embeds: [embed] });

  const filter = (msg) => msg.author.id === interaction.user.id && msg.content.length > 0;
  const collector = interaction.channel.createMessageCollector({ filter, time: guild.settings.gameTimeout * 1000 });

  collector.on('collect', async (msg) => {
    const guess = msg.content.trim().toLowerCase();
    const game = activeGames.get(channelId);
    if (!game) return;
    game.attempts += 1;

    if (guess === word) {
      collector.stop('correct');
      activeGames.delete(channelId);
      const d = loadData();
      const u = getUser(d, interaction.user.id);
      resetDailyIfNeeded(u);
      const pts = game.attempts === 1 ? guild.settings.pointsFirst : guild.settings.pointsLater;
      u.totalPoints += pts;
      u.weeklyPoints += pts;
      saveData(d);

      const winEmbed = new EmbedBuilder()
        .setTitle('Correct!')
        .setDescription(`The word was **${word}**.\nYou earned **${pts}** points.`)
        .setColor(0x57F287);
      await msg.reply({ embeds: [winEmbed] });
    } else {
      await msg.reply(`Wrong guess. The word is still: **${maskWord(word)}**`);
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
  const data = loadData();
  const sorted = Object.entries(data.users)
    .map(([id, u]) => [id, u.totalPoints || 0])
    .filter(([, pts]) => pts > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);

  if (sorted.length === 0) {
    return interaction.reply({ content: 'No scores yet.', ephemeral: true });
  }

  const lines = sorted.map(([id, pts], i) => `${i + 1}. <@${id}> — **${pts}** points`);
  const embed = new EmbedBuilder()
    .setTitle('Wordlur Leaderboard (All-Time)')
    .setDescription(lines.join('\n'))
    .setColor(0xFEE75C);

  await interaction.reply({ embeds: [embed] });
}

async function handleSettings(interaction) {
  if (!interaction.memberPermissions) {
    return interaction.reply({ content: 'This command can only be used in a server.', ephemeral: true });
  }
  if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
    return interaction.reply({ content: 'You need Manage Server permission.', ephemeral: true });
  }

  const data = loadData();
  const guild = getGuildSettings(data, interaction.guildId);
  const sub = interaction.options.getSubcommand();

  if (sub === 'view') {
    const s = guild.settings;
    const embed = new EmbedBuilder()
      .setTitle('Wordlur Settings')
      .addFields(
        { name: 'Cooldown', value: `${s.cooldown}s (max ${LIMITS.cooldown.max})`, inline: true },
        { name: 'Daily Limit', value: `${s.dailyLimit} (max ${LIMITS.dailyLimit.max})`, inline: true },
        { name: 'First Guess Points', value: `${s.pointsFirst} (max ${LIMITS.pointsFirst.max})`, inline: true },
        { name: 'Later Guess Points', value: `${s.pointsLater} (max ${LIMITS.pointsLater.max})`, inline: true },
        { name: 'Game Timeout', value: `${s.gameTimeout}s (max ${LIMITS.gameTimeout.max})`, inline: true },
        { name: 'Main Channel', value: guild.mainChannel ? `<#${guild.mainChannel}>` : 'Not set', inline: true },
        { name: 'Weekly Role', value: s.weeklyRole ? `<@&${s.weeklyRole}>` : 'Not set', inline: true }
      )
      .setColor(0x5865F2);
    return interaction.reply({ embeds: [embed], ephemeral: true });
  }

  if (sub === 'cooldown') {
    const val = interaction.options.getInteger('seconds');
    if (val > LIMITS.cooldown.max) {
      return interaction.reply({ content: `Cooldown cannot exceed ${LIMITS.cooldown.max} seconds (1 hour).`, ephemeral: true });
    }
    guild.settings.cooldown = val;
  }
  else if (sub === 'daily_limit') {
    const val = interaction.options.getInteger('count');
    if (val > LIMITS.dailyLimit.max) {
      return interaction.reply({ content: `Daily limit cannot exceed ${LIMITS.dailyLimit.max} games.`, ephemeral: true });
    }
    guild.settings.dailyLimit = val;
  }
  else if (sub === 'points_first') {
    const val = interaction.options.getInteger('points');
    if (val > LIMITS.pointsFirst.max) {
      return interaction.reply({ content: `First-guess points cannot exceed ${LIMITS.pointsFirst.max}.`, ephemeral: true });
    }
    guild.settings.pointsFirst = val;
    if (guild.settings.pointsLater > val) {
      guild.settings.pointsLater = val;
    }
  }
  else if (sub === 'points_later') {
    const val = interaction.options.getInteger('points');
    if (val > LIMITS.pointsLater.max) {
      return interaction.reply({ content: `Later-guess points cannot exceed ${LIMITS.pointsLater.max}.`, ephemeral: true });
    }
    if (val > guild.settings.pointsFirst) {
      return interaction.reply({ content: `Later-guess points cannot exceed first-guess points (${guild.settings.pointsFirst}).`, ephemeral: true });
    }
    guild.settings.pointsLater = val;
  }
  else if (sub === 'game_timeout') {
    const val = interaction.options.getInteger('seconds');
    if (val > LIMITS.gameTimeout.max) {
      return interaction.reply({ content: `Game timeout cannot exceed ${LIMITS.gameTimeout.max} seconds (10 minutes).`, ephemeral: true });
    }
    guild.settings.gameTimeout = val;
  }
  else if (sub === 'weekly_role') {
    const role = interaction.options.getRole('role');
    if (!role) return interaction.reply({ content: 'Role not found.', ephemeral: true });
    guild.settings.weeklyRole = role.id;
  }

  clampSettings(guild.settings);
  saveData(data);
  await interaction.reply({ content: `Updated **${sub}** successfully.`, ephemeral: true });
}

async function handleChannel(interaction) {
  if (!interaction.memberPermissions) {
    return interaction.reply({ content: 'This command can only be used in a server.', ephemeral: true });
  }
  if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageChannels)) {
    return interaction.reply({ content: 'You need Manage Channels permission.', ephemeral: true });
  }

  const data = loadData();
  const guild = getGuildSettings(data, interaction.guildId);
  const sub = interaction.options.getSubcommand();
  const channel = interaction.options.getChannel('channel');

  if (!channel) {
    return interaction.reply({ content: 'Channel not found.', ephemeral: true });
  }

  if (sub === 'setup') {
    guild.mainChannel = channel.id;
    guild.ignoredChannels = guild.ignoredChannels.filter(id => id !== channel.id);
    saveData(data);
    return interaction.reply({ content: `Main channel set to ${channel}.`, ephemeral: true });
  }

  if (sub === 'ignore') {
    if (guild.mainChannel === channel.id) {
      return interaction.reply({ content: 'Cannot ignore the main channel.', ephemeral: true });
    }
    if (!guild.ignoredChannels.includes(channel.id)) {
      guild.ignoredChannels.push(channel.id);
      saveData(data);
    }
    return interaction.reply({ content: `${channel} is now ignored.`, ephemeral: true });
  }

  if (sub === 'remove') {
    guild.ignoredChannels = guild.ignoredChannels.filter(id => id !== channel.id);
    saveData(data);
    return interaction.reply({ content: `${channel} removed from ignore list.`, ephemeral: true });
  }
}

function startWeeklyCron() {
  cron.schedule('0 0 * * 0', async () => {
    const data = loadData();
    if (data.weekly.leader) {
      try {
        for (const [guildId, guild] of Object.entries(data.guilds)) {
          if (!guild.settings.weeklyRole) continue;
          const g = await client.guilds.fetch(guildId).catch(() => null);
          if (!g) continue;
          const role = await g.roles.fetch(guild.settings.weeklyRole).catch(() => null);
          if (!role) continue;
          const oldMember = await g.members.fetch(data.weekly.leader).catch(() => null);
          if (oldMember) await oldMember.roles.remove(role).catch(() => {});
        }
      } catch (e) { console.error(e); }
    }

    const sorted = Object.entries(data.users)
      .map(([id, u]) => [id, u.weeklyPoints || 0])
      .filter(([, pts]) => pts > 0)
      .sort((a, b) => b[1] - a[1]);

    if (sorted.length > 0) {
      const [winnerId] = sorted[0];
      data.weekly.leader = winnerId;
      const winner = data.users[winnerId];
      winner.totalPoints += 100;
      winner.weeklyPoints = 0;

      for (const [guildId, guild] of Object.entries(data.guilds)) {
        if (!guild.settings.weeklyRole) continue;
        const g = await client.guilds.fetch(guildId).catch(() => null);
        if (!g) continue;
        const role = await g.roles.fetch(guild.settings.weeklyRole).catch(() => null);
        if (!role) continue;
        const member = await g.members.fetch(winnerId).catch(() => null);
        if (member) await member.roles.add(role).catch(() => {});
        if (guild.mainChannel) {
          const ch = await g.channels.fetch(guild.mainChannel).catch(() => null);
          if (ch) ch.send(`🏆 Weekly winner: <@${winnerId}> with **${sorted[0][1]}** points! +100 bonus points awarded.`);
        }
      }
    }

    for (const u of Object.values(data.users)) u.weeklyPoints = 0;
    data.weekly.lastReset = new Date().toISOString();
    saveData(data);
  });
}

client.login(process.env.DISCORD_TOKEN);