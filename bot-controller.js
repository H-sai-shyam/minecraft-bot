// Required packages
const mineflayer = require('mineflayer');
const { Client, GatewayIntentBits } = require('discord.js');
const fs = require('fs');
const config = require('./settings.json');
const { token, channelId } = require('./discord_config.json');

// Discord Setup
const discordClient = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildMessageReactions] });
const DISCORD_TOKEN = token;
const DISCORD_CHANNEL_ID = channelId;

let currentBotName = 'hero101';
let altBotName = 'hero102';
let bot;

// Send message to Discord
function sendToDiscord(message) {
  const channel = discordClient.channels.cache.get(DISCORD_CHANNEL_ID);
  if (channel) channel.send(message);
}

// Setup data files
const COORDS_FILE = './coordinates.json';
const ADMIN_FILE = './admin.json';
const WHITELIST_FILE = './whitelist.json';

if (!fs.existsSync(COORDS_FILE)) fs.writeFileSync(COORDS_FILE, '{}');
if (!fs.existsSync(ADMIN_FILE)) fs.writeFileSync(ADMIN_FILE, '[]');
if (!fs.existsSync(WHITELIST_FILE)) fs.writeFileSync(WHITELIST_FILE, '[]');

let savedCoords = JSON.parse(fs.readFileSync(COORDS_FILE));
let adminList = JSON.parse(fs.readFileSync(ADMIN_FILE));
let whitelist = JSON.parse(fs.readFileSync(WHITELIST_FILE));

function reloadPermissions() {
  try {
    adminList = JSON.parse(fs.readFileSync(ADMIN_FILE));
    whitelist = JSON.parse(fs.readFileSync(WHITELIST_FILE));
  } catch (e) {
    console.error("Failed to reload permissions:", e);
    adminList = [];
    whitelist = [];
  }
}

function saveCoords(name, coords, dimension) {
  savedCoords[name.toLowerCase()] = { ...coords, dimension };
  fs.writeFileSync(COORDS_FILE, JSON.stringify(savedCoords, null, 2));
}

function getCoords(name) {
  return savedCoords[name.toLowerCase()] || null;
}

function getCurrentDimension() {
  return bot?.game?.dimension || 'overworld';
}

// Bot creation
function createBot(username) {
  bot = mineflayer.createBot({
    username: username,
    auth: config['bot-account'].type,
    host: config.server.ip,
    port: config.server.port,
    version: config.server.version
  });

  currentBotName = username;
  altBotName = username === 'hero101' ? 'hero102' : 'hero101';

  bot.once('spawn', () => {
    console.log(`[Bot] ${username} joined the server.`);
    sendToDiscord(`✅ **${username} joined the server**`);

    // Anti-AFK
    if (config.utils['anti-afk'].enabled) {
      bot.setControlState('jump', true);
      if (config.utils['anti-afk'].sneak) bot.setControlState('sneak', true);
      randomWalkLoop();
    }

    setTimeout(() => {
      bot.chat(`/pardon ${altBotName}`);
      sendToDiscord(`🔓 Tried to unban \`${altBotName}\``);
    }, 3000);

    setupChatListener();
  });

  bot.on('end', () => {
    console.log(`[Bot] ${username} disconnected.`);
    sendToDiscord(`⚠️ **${username} disconnected**, trying to rejoin with ${altBotName}`);
    setTimeout(() => createBot(altBotName), 3000);
  });

  bot.on('kicked', (reason) => {
    console.log(`[Bot] ${username} was kicked/banned: ${reason}`);
    sendToDiscord(`❌ **${username} was kicked/banned**: ${reason}`);
  });

  bot.on('error', err => {
    console.log(`[Bot Error] ${err.message}`);
    sendToDiscord(`🚫 **Error**: ${err.message}`);
  });
}

// Anti-AFK
function randomWalkLoop() {
  const directions = ['forward', 'back', 'left', 'right'];
  const dir = directions[Math.floor(Math.random() * directions.length)];
  bot.setControlState(dir, true);
  setTimeout(() => {
    bot.setControlState(dir, false);
    setTimeout(randomWalkLoop, 1000 + Math.random() * 3000);
  }, 1000 + Math.random() * 2000);
}

// ===== In-game Chat Listener and Save Command =====

const savedTagsPending = {}; // { username: { tagName, step, x, y, z } }

function setupChatListener() {
  bot.on('chat', (username, message) => {
    if (username === bot.username) return;

    const lower = message.toLowerCase();

    if (lower.startsWith('!save ')) {
      const tagName = message.slice(6).trim().toLowerCase();
      if (!tagName) return bot.chat(`❌ Tag name missing.`);

      savedTagsPending[username] = { tagName, step: 1 };
      bot.chat(`/data get entity ${username} Pos`);
    }
  });

  bot._client.on('chat', (packet) => {
    const message = JSON.parse(packet.message);
    if (message.extra?.[0]?.text?.startsWith('Pos:')) {
      const text = message.extra[0].text;
      const match = text.match(/Pos: \[([\d.-]+)d, ([\d.-]+)d, ([\d.-]+)d]/);
      if (!match) return;

      const [ , x, y, z ] = match;
      const pendingUser = Object.keys(savedTagsPending)[0];
      if (!pendingUser) return;

      savedTagsPending[pendingUser] = {
        ...savedTagsPending[pendingUser],
        x: Math.floor(x),
        y: Math.floor(y),
        z: Math.floor(z),
        step: 2
      };

      bot.chat(`/execute as ${pendingUser} run data get entity @s Dimension`);
    }

    if (message.extra?.[0]?.text?.startsWith('Dimension:')) {
      const text = message.extra[0].text;
      const match = text.match(/Dimension: minecraft:(\w+)/);
      if (!match) return;

      const dimension = match[1];
      const pendingUser = Object.keys(savedTagsPending)[0];
      if (!pendingUser) return;

      const { tagName, x, y, z } = savedTagsPending[pendingUser];

      saveCoords(tagName, { x, y, z }, dimension);
      bot.chat(`📌 Saved '${tagName}' at (${x}, ${y}, ${z}) in ${dimension}`);
      delete savedTagsPending[pendingUser];
    }
  });
}


// ===== Discord Integration =====

function listCoordsFormatted() {
  const grouped = {};
  for (const [name, data] of Object.entries(savedCoords)) {
    if (!grouped[data.dimension]) grouped[data.dimension] = [];
    grouped[data.dimension].push(`• \`${name}\`: \`${data.x} ${data.y} ${data.z}\``);
  }

  const lines = [];
  for (const dim of ['overworld', 'nether', 'end']) {
    if (grouped[dim]) {
      lines.push(`__**${dim.charAt(0).toUpperCase() + dim.slice(1)}**__`);
      lines.push(...grouped[dim]);
      lines.push('');
    }
  }

  return lines.length > 0 ? lines.join('\n') : 'No tags saved yet.';
}


discordClient.on('messageCreate', async message => {
  if (message.channel.id !== DISCORD_CHANNEL_ID || message.author.bot) return;
  const content = message.content.trim();

  reloadPermissions();

  const isAdmin = adminList.includes(message.author.id);
  const isWhitelisted = isAdmin || whitelist.includes(message.author.id);
  const allowedForWhitelisted = ['!status', '!tags'];
  const isCoordSaveCommand = /^!\w+\s+-?\d+\s+-?\d+\s+-?\d+$/.test(content);

  if (!isWhitelisted && !(allowedForWhitelisted.includes(content) || isCoordSaveCommand)) {
    return;
  }

  if (content.startsWith('!awl ') && isAdmin) {
    const userId = content.split(' ')[1];
    if (!whitelist.includes(userId)) {
      whitelist.push(userId);
      fs.writeFileSync(WHITELIST_FILE, JSON.stringify(whitelist, null, 2));
      message.reply(`✅ Added <@${userId}> to the whitelist.`);
    } else {
      message.reply(`ℹ️ <@${userId}> is already in the whitelist.`);
    }
  } else if (content.startsWith('!aal ') && isAdmin) {
    const userId = content.split(' ')[1];
    if (!adminList.includes(userId)) {
      adminList.push(userId);
      fs.writeFileSync(ADMIN_FILE, JSON.stringify(adminList, null, 2));
      message.reply(`🛡️ Added <@${userId}> as admin.`);
    } else {
      message.reply(`ℹ️ <@${userId}> is already an admin.`);
    }
  } else if (content === '!status') {
    const players = bot?.players ? Object.keys(bot.players).join(', ') || 'None' : 'N/A';
    message.reply(`Bot is logged in as \`${bot?.username ?? 'None'}\`.\n👥 Online players: ${players}`);
  } else if (content === '!coords') {
    const pos = bot.entity.position;
    message.reply(`📍 Current position: X=${pos.x.toFixed(2)}, Y=${pos.y.toFixed(2)}, Z=${pos.z.toFixed(2)}`);
  } else if (content === '!tags') {
    message.reply(`📌 Saved Tags:\n${Object.keys(savedCoords).length === 0 ? 'None yet' : listCoordsFormatted()}`);
  } else if (content.startsWith('!tp ')) {
    const arg = content.slice(4).trim();
    const coords = getCoords(arg);
    if (coords) {
      const currentDim = getCurrentDimension();
      const dimCommand = {
        'overworld': 'minecraft:overworld',
        'nether': 'minecraft:the_nether',
        'end': 'minecraft:the_end'
      };
      if (coords.dimension === currentDim) {
        bot.chat(`/tp ${bot.username} ${coords.x} ${coords.y} ${coords.z}`);
      } else {
        bot.chat(`/execute in ${dimCommand[coords.dimension] || coords.dimension} run tp ${bot.username} ${coords.x} ${coords.y} ${coords.z}`);
      }
      message.reply(`🚀 Teleporting to saved location \`${arg}\`: ${coords.x}, ${coords.y}, ${coords.z} (${coords.dimension})`);
    } else {
      message.reply(`❌ Location \`${arg}\` not found.`);
    }
  } else if (isCoordSaveCommand) {
    const [label, x, y, z] = content.split(' ');
    const name = label.slice(1);
    const reply = await message.reply(`🌍 Please react with a dimension:\n🌐 = Overworld\n🔥 = Nether\n🐉 = End`);

    try {
      await Promise.all([
        reply.react('🌐'),
        reply.react('🔥'),
        reply.react('🐉')
      ]);

      const filter = (reaction, user) => ['🌐', '🔥', '🐉'].includes(reaction.emoji.name) && user.id === message.author.id;
      const collected = await reply.awaitReactions({ filter, max: 1, time: 20000, errors: ['time'] });
      const reaction = collected.first();
      const dimension = reaction.emoji.name === '🌐' ? 'overworld' : (reaction.emoji.name === '🔥' ? 'nether' : 'end');

      saveCoords(name, { x: Number(x), y: Number(y), z: Number(z) }, dimension);
      message.reply(`📌 Saved location \`${name}\` at ${x}, ${y}, ${z} in ${dimension}`);
    } catch (err) {
      console.log('[Reaction Timeout/Error]', err);
      message.reply('❌ Timeout or invalid reaction. Please try saving the coordinates again.');
    }
  } else if (content.startsWith('!say ') && isAdmin) {
    const msg = content.slice(5);
    bot.chat(msg);
    message.reply(`💬 Sent to Minecraft: ${msg}`);
  } else if (content.startsWith('!unban ') && isAdmin) {
    const target = content.slice(7);
    bot.chat(`/pardon ${target}`);
    message.reply(`🔓 Unban command issued for ${target}`);
  } else if (content.startsWith('!op ') && isAdmin) {
    const target = content.slice(4);
    bot.chat(`/op ${target}`);
    message.reply(`🛡️ OP command issued for ${target}`);
  } else if (content === '!dig' && isAdmin) {
    const block = bot.blockAtCursor(4);
    if (!block) return message.reply('❌ No block in sight.');
    bot.dig(block);
    message.reply(`⛏️ Digging block: ${block.name}`);
  } else if (content === '!stop' && isAdmin) {
    bot.clearControlStates();
    message.reply('🛑 Bot movement stopped.');
  } else if (content === '!leave' && isAdmin) {
    bot.quit();
    message.reply('👋 Bot has left the server.');
  } else if (/^!\w+$/.test(content)) {
    const name = content.slice(1);
    const coords = getCoords(name);
    if (coords) {
      message.reply(`📍 \`${name}\` is at: \`${coords.x} ${coords.y} ${coords.z}\`, Dimension=${coords.dimension}`);
    }
  }
});


discordClient.once('clientReady', () => {
  console.log(`Logged in to Discord as ${discordClient.user.tag}`);
  sendToDiscord('🤖 Minecraft bot controller is online!');
  createBot(currentBotName);
});
process.on('uncaughtException', (err) => {
  if (err.code === 'EPIPE') {
    console.warn('[⚠️] EPIPE error caught, probably due to closed socket.');
    // Optional: try to restart bot
  } else {
    console.error('[🔥 Uncaught Exception]', err);
  }
});

discordClient.login(DISCORD_TOKEN);
