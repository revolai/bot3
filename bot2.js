
const {
  Client,
  GatewayIntentBits,
  Partials,
  REST,
  Routes,
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ChannelType,
  PermissionFlagsBits,
  Collection,
  GuildVerificationLevel,
} = require('discord.js');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

// ==================== JSON VERİTABANI ====================
class JsonDB {
  constructor(filePath) {
    this.filePath = filePath;
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    try { this.data = JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { this.data = {}; }
  }
  save() { fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2)); }
  get(key) { return this.data[key]; }
  set(key, value) { this.data[key] = value; this.save(); }
  delete(key) { delete this.data[key]; this.save(); }
  push(key, element) {
    if (!Array.isArray(this.data[key])) this.data[key] = [];
    this.data[key].push(element); this.save();
  }
  pull(key, filterFn) {
    if (!Array.isArray(this.data[key])) return;
    this.data[key] = this.data[key].filter(item => !filterFn(item));
    this.save();
  }
  get all() { return this.data; }
}

// ==================== VERİTABANLARI ====================
const db = {
  warnings: new JsonDB('./database/warnings.json'),
  levels: new JsonDB('./database/levels.json'),
  giveaways: new JsonDB('./database/giveaways.json'),
  tickets: new JsonDB('./database/tickets.json'),
  config: new JsonDB('./database/config.json'),
  swears: new JsonDB('./database/swears.json'),
  invites: new JsonDB('./database/invites.json'),
  customCommands: new JsonDB('./database/customCommands.json'),
  afk: new JsonDB('./database/afk.json'),
  tempVoice: new JsonDB('./database/tempVoice.json'),
  emojiRoles: new JsonDB('./database/emojiRoles.json'),
};

// Varsayılan ayarlar
if (!db.config.get('logging')) {
  db.config.set('logging', {
    messageDelete: null, messageUpdate: null, memberJoin: null,
    memberLeave: null, moderation: null, voice: null,
  });
}
if (!db.config.get('welcome')) {
  db.config.set('welcome', { channel: null, message: '🎉 {user} sunucuya katıldı, seninle birlikte **{kişisayısı}** kişiyiz!' });
}
if (!db.config.get('goodbye')) {
  db.config.set('goodbye', { channel: null, message: '😢 {user} aramızdan ayrıldı, şimdi **{kişisayısı}** kişiyiz.' });
}
if (!db.config.get('autoMod')) {
  db.config.set('autoMod', {
    antiLink: true, antiSpam: { enabled: true, threshold: 5, interval: 5000 },
    antiSwear: true, muteExemptRole: null,
  });
}
if (!db.config.get('autoRole')) db.config.set('autoRole', null);
if (!db.config.get('levelRoles')) db.config.set('levelRoles', {});
if (!db.config.get('antiRaid')) db.config.set('antiRaid', { threshold: 50, interval: 10 });
if (!db.config.get('voiceCreateChannel')) db.config.set('voiceCreateChannel', null);
if (!db.config.get('dmWelcome')) db.config.set('dmWelcome', { enabled: false, message: '🎉 {user}, **{sunucu}** sunucusuna hoş geldin! Kuralları okumayı unutma.' });
if (!db.config.get('statsChannels')) db.config.set('statsChannels', {});

// ==================== KÜFÜR TXT ====================
const swearFilePath = path.join(__dirname, 'database', 'swearWords.txt');
function initSwearFile() {
  if (!fs.existsSync(swearFilePath)) {
    const defaultWords = ['mal', 'salak', 'amcik', 'piç', 'oç'];
    fs.writeFileSync(swearFilePath, defaultWords.join('\n'), 'utf8');
  }
}
function getSwearWords() {
  try {
    const data = fs.readFileSync(swearFilePath, 'utf8');
    return data.split('\n').map(line => line.trim().toLowerCase()).filter(line => line.length > 0);
  } catch { return []; }
}
function addSwearWord(word) {
  const words = getSwearWords();
  if (words.includes(word.toLowerCase())) return false;
  words.push(word.toLowerCase());
  fs.writeFileSync(swearFilePath, words.join('\n'), 'utf8');
  return true;
}
function removeSwearWord(word) {
  const words = getSwearWords();
  const filtered = words.filter(w => w !== word.toLowerCase());
  if (filtered.length === words.length) return false;
  fs.writeFileSync(swearFilePath, filtered.join('\n'), 'utf8');
  return true;
}

// ==================== CLIENT ====================
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent, GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildPresences, GatewayIntentBits.GuildInvites,
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction],
});

client.commands = new Collection();
client.cooldowns = new Collection();
client.giveawayTimers = new Collection();
const blackjackGames = new Collection();

// ==================== DAVET TAKİP ÖNBELLEĞİ ====================
client.invitesCache = new Collection();
async function cacheInvites(guild) {
  try {
    const invites = await guild.invites.fetch();
    client.invitesCache.set(guild.id, new Collection(invites.map(inv => [inv.code, inv.uses])));
  } catch {}
}

// ==================== TÜM SLASH KOMUTLARI ====================
const commands = [];

// ---------- MODERASYON ----------
commands.push({
  data: new SlashCommandBuilder().setName('ban').setDescription('Kullanıcıyı yasaklar.')
    .addUserOption(o => o.setName('kullanici').setDescription('Kullanıcı').setRequired(true))
    .addStringOption(o => o.setName('sebep').setDescription('Sebep'))
    .addIntegerOption(o => o.setName('mesaj-silme').setDescription('Gün (0-7)').setMinValue(0).setMaxValue(7)),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.BanMembers)) return interaction.reply({ content: '❌ Yetkiniz yok.', ephemeral: true });
    const user = interaction.options.getUser('kullanici');
    const reason = interaction.options.getString('sebep') || 'Sebep belirtilmedi.';
    const days = interaction.options.getInteger('mesaj-silme') || 0;
    await interaction.guild.members.ban(user, { deleteMessageDays: days, reason });
    await interaction.reply({ content: `✅ **${user.tag}** yasaklandı.` });
    logAction(interaction.guild, 'Yasaklama', interaction.user, user, reason);
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('kick').setDescription('Kullanıcıyı atar.')
    .addUserOption(o => o.setName('kullanici').setDescription('Kullanıcı').setRequired(true))
    .addStringOption(o => o.setName('sebep').setDescription('Sebep')),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.KickMembers)) return interaction.reply({ content: '❌ Yetkiniz yok.', ephemeral: true });
    const user = interaction.options.getUser('kullanici');
    const reason = interaction.options.getString('sebep') || 'Sebep belirtilmedi.';
    const member = interaction.guild.members.cache.get(user.id);
    if (!member) return interaction.reply({ content: 'Kullanıcı sunucuda değil.', ephemeral: true });
    await member.kick(reason);
    await interaction.reply({ content: `✅ **${user.tag}** atıldı.` });
    logAction(interaction.guild, 'Atma', interaction.user, user, reason);
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('mute').setDescription('Kullanıcıyı susturur.')
    .addUserOption(o => o.setName('kullanici').setDescription('Kullanıcı').setRequired(true))
    .addIntegerOption(o => o.setName('dakika').setDescription('Süre (dakika)').setRequired(true).setMinValue(1).setMaxValue(40320))
    .addStringOption(o => o.setName('sebep').setDescription('Sebep')),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.ModerateMembers)) return interaction.reply({ content: '❌ Yetkiniz yok.', ephemeral: true });
    const user = interaction.options.getUser('kullanici');
    const minutes = interaction.options.getInteger('dakika');
    const reason = interaction.options.getString('sebep') || 'Sebep belirtilmedi.';
    const member = interaction.guild.members.cache.get(user.id);
    if (!member) return interaction.reply({ content: 'Kullanıcı bulunamadı.', ephemeral: true });
    await member.timeout(minutes * 60 * 1000, reason);
    await interaction.reply({ content: `✅ **${user.tag}** ${minutes} dakika susturuldu.` });
    logAction(interaction.guild, 'Susturma', interaction.user, user, `${minutes} dk - Sebep: ${reason}`);
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('uyar').setDescription('Kullanıcıya uyarı ekler.')
    .addUserOption(o => o.setName('kullanici').setDescription('Kullanıcı').setRequired(true))
    .addStringOption(o => o.setName('sebep').setDescription('Sebep').setRequired(true)),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.ModerateMembers)) return interaction.reply({ content: '❌ Yetkiniz yok.', ephemeral: true });
    const user = interaction.options.getUser('kullanici');
    const reason = interaction.options.getString('sebep');
    const guildId = interaction.guild.id;
    const warns = db.warnings.get(guildId) || {};
    const userWarns = warns[user.id] || [];
    userWarns.push({ reason, date: Date.now(), moderator: interaction.user.id });
    warns[user.id] = userWarns;
    db.warnings.set(guildId, warns);
    await interaction.reply({ content: `✅ **${user.tag}** uyarıldı. Toplam uyarı: ${userWarns.length}.` });
    logAction(interaction.guild, 'Uyarı', interaction.user, user, reason);
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('uyarilar').setDescription('Uyarıları gösterir.')
    .addUserOption(o => o.setName('kullanici').setDescription('Kullanıcı').setRequired(true)),
  async execute(interaction) {
    const user = interaction.options.getUser('kullanici');
    const guildId = interaction.guild.id;
    const warns = db.warnings.get(guildId) || {};
    const userWarns = warns[user.id] || [];
    if (userWarns.length === 0) return interaction.reply({ content: '✅ Uyarısı yok.' });
    const embed = new EmbedBuilder().setTitle(`${user.tag} Uyarıları`).setColor('Orange');
    userWarns.forEach((w, i) => embed.addFields({ name: `#${i+1}`, value: `**Sebep:** ${w.reason}\n**Tarih:** <t:${Math.floor(w.date/1000)}:f>\n**Yetkili:** <@${w.moderator}>` }));
    await interaction.reply({ embeds: [embed] });
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('temizle').setDescription('Mesajları siler.')
    .addIntegerOption(o => o.setName('sayi').setDescription('1-100').setRequired(true).setMinValue(1).setMaxValue(100)),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.ManageMessages)) return interaction.reply({ content: '❌ Yetkiniz yok.', ephemeral: true });
    await interaction.channel.bulkDelete(interaction.options.getInteger('sayi'), true);
    await interaction.reply({ content: '✅ Mesajlar silindi.', ephemeral: true });
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('modlog').setDescription('Moderasyon log kanalı ayarlar.')
    .addChannelOption(o => o.setName('kanal').setDescription('Kanal').addChannelTypes(ChannelType.GuildText)),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) return interaction.reply({ content: '❌ Yetkiniz yok.', ephemeral: true });
    const channel = interaction.options.getChannel('kanal');
    const config = db.config.get('logging');
    config.moderation = channel ? channel.id : null;
    db.config.set('logging', config);
    await interaction.reply({ content: channel ? '✅ Log kanalı ayarlandı.' : '✅ Sıfırlandı.' });
  },
});

// ---------- KULLANICI / SUNUCU ----------
commands.push({
  data: new SlashCommandBuilder().setName('kullanici-bilgi').setDescription('Kullanıcı bilgisi.')
    .addUserOption(o => o.setName('kullanici').setDescription('Kullanıcı')),
  async execute(interaction) {
    const user = interaction.options.getUser('kullanici') || interaction.user;
    const member = interaction.guild.members.cache.get(user.id);
    const embed = new EmbedBuilder().setColor('Blurple').setThumbnail(user.displayAvatarURL({ dynamic: true }))
      .addFields({ name: 'Ad', value: user.tag, inline: true }, { name: 'ID', value: user.id, inline: true }, { name: 'Hesap', value: `<t:${Math.floor(user.createdTimestamp/1000)}:f>`, inline: true });
    if (member) embed.addFields({ name: 'Katılım', value: `<t:${Math.floor(member.joinedTimestamp/1000)}:f>`, inline: true }, { name: 'Roller', value: member.roles.cache.filter(r => r.name !== '@everyone').map(r => r.toString()).join(', ') || 'Yok' });
    await interaction.reply({ embeds: [embed] });
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('sunucu-bilgi').setDescription('Sunucu bilgisi.'),
  async execute(interaction) {
    const guild = interaction.guild;
    const embed = new EmbedBuilder().setColor('Green').setThumbnail(guild.iconURL({ dynamic: true }))
      .addFields({ name: 'Ad', value: guild.name, inline: true }, { name: 'ID', value: guild.id, inline: true }, { name: 'Kurucu', value: (await guild.fetchOwner()).user.tag, inline: true }, { name: 'Üye', value: guild.memberCount.toString(), inline: true }, { name: 'Oluşturulma', value: `<t:${Math.floor(guild.createdTimestamp/1000)}:f>`, inline: true });
    await interaction.reply({ embeds: [embed] });
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('ping').setDescription('Gecikme.'),
  async execute(interaction) { await interaction.reply({ content: `🏓 Pong! ${client.ws.ping}ms` }); },
});

// ---------- SEVİYE ----------
commands.push({
  data: new SlashCommandBuilder().setName('seviye').setDescription('Seviyeni gösterir.')
    .addUserOption(o => o.setName('kullanici').setDescription('Kullanıcı')),
  async execute(interaction) {
    const user = interaction.options.getUser('kullanici') || interaction.user;
    const guildId = interaction.guild.id;
    const data = db.levels.get(`${guildId}_${user.id}`) || { xp: 0, level: 0 };
    const needed = (data.level + 1) * 100;
    const embed = new EmbedBuilder().setColor('Purple').setTitle(`${user.username} Seviye`)
      .addFields({ name: 'Seviye', value: data.level.toString(), inline: true }, { name: 'XP', value: `${data.xp} / ${needed}`, inline: true });
    await interaction.reply({ embeds: [embed] });
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('siralama').setDescription('Seviye liderlik tablosu.'),
  async execute(interaction) {
    const guildId = interaction.guild.id;
    const all = db.levels.all;
    const list = [];
    for (const [key, val] of Object.entries(all)) if (key.startsWith(`${guildId}_`)) list.push({ userId: key.split('_')[1], ...val });
    list.sort((a, b) => b.level - a.level || b.xp - a.xp);
    const top10 = list.slice(0, 10);
    const embed = new EmbedBuilder().setTitle('🏆 Seviye Sıralaması').setColor('Gold');
    top10.forEach((e, i) => embed.addFields({ name: `#${i+1}`, value: `<@${e.userId}> - Seviye ${e.level} (${e.xp} XP)` }));
    await interaction.reply({ embeds: [embed] });
  },
});
commands.push({
  data: new SlashCommandBuilder()
    .setName('seviye-rol')
    .setDescription('Seviye rolleri yönetimi.')
    .addSubcommand(sub => sub.setName('ekle').setDescription('Seviye için rol ekle.')
      .addIntegerOption(o => o.setName('seviye').setDescription('Seviye').setRequired(true))
      .addRoleOption(o => o.setName('rol').setDescription('Verilecek rol').setRequired(true)))
    .addSubcommand(sub => sub.setName('cikar').setDescription('Seviye rolünü kaldır.')
      .addIntegerOption(o => o.setName('seviye').setDescription('Seviye').setRequired(true))),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.ManageRoles)) return interaction.reply({ content: '❌ Rolleri yönetme yetkiniz yok.', ephemeral: true });
    const sub = interaction.options.getSubcommand();
    const levelRoles = db.config.get('levelRoles') || {};
    if (sub === 'ekle') {
      const level = interaction.options.getInteger('seviye').toString();
      const role = interaction.options.getRole('rol');
      levelRoles[level] = role.id;
      db.config.set('levelRoles', levelRoles);
      await interaction.reply({ content: `✅ ${level}. seviyeye ulaşanlara **${role.name}** rolü verilecek.` });
    } else {
      const level = interaction.options.getInteger('seviye').toString();
      delete levelRoles[level];
      db.config.set('levelRoles', levelRoles);
      await interaction.reply({ content: `✅ ${level}. seviye rolü kaldırıldı.` });
    }
  },
});

// ---------- DAVET TAKİP ----------
commands.push({
  data: new SlashCommandBuilder().setName('davet').setDescription('Davet sayınızı gösterir.')
    .addUserOption(o => o.setName('kullanici').setDescription('Kullanıcı')),
  async execute(interaction) {
    const user = interaction.options.getUser('kullanici') || interaction.user;
    const guildId = interaction.guild.id;
    const invitesData = db.invites.get(guildId) || {};
    const userInvites = invitesData[user.id] || { invites: 0, joins: 0 };
    await interaction.reply({ content: `📨 **${user.tag}**: ${userInvites.invites} davet, ${userInvites.joins} katılım.` });
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('davet-siralama').setDescription('En çok davet edenleri listeler.'),
  async execute(interaction) {
    const guildId = interaction.guild.id;
    const invitesData = db.invites.get(guildId) || {};
    const list = Object.entries(invitesData).map(([userId, data]) => ({ userId, ...data }));
    list.sort((a, b) => b.invites - a.invites || b.joins - a.joins);
    const top10 = list.slice(0, 10);
    if (top10.length === 0) return interaction.reply({ content: '📜 Henüz davet kaydı yok.' });
    const embed = new EmbedBuilder().setTitle('📊 Davet Sıralaması').setColor('Green');
    top10.forEach((e, i) => embed.addFields({ name: `#${i+1}`, value: `<@${e.userId}> - ${e.invites} davet, ${e.joins} katılım` }));
    await interaction.reply({ embeds: [embed] });
  },
});

// ---------- SUNUCU YEDEKLEME ----------
commands.push({
  data: new SlashCommandBuilder().setName('yedek-al').setDescription('Sunucu yedeğini alır.')
    .addStringOption(o => o.setName('dosya-adi').setDescription('Dosya adı (boş bırakılırsa yedekleme.json)')),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) return interaction.reply({ content: '❌ Yetkiniz yok.', ephemeral: true });
    await interaction.deferReply({ ephemeral: true });
    const guild = interaction.guild;
    const backup = {
      name: guild.name, iconURL: guild.iconURL(),
      roles: guild.roles.cache.filter(r => r.name !== '@everyone' && !r.managed).map(role => ({
        name: role.name, color: role.color, hoist: role.hoist, mentionable: role.mentionable,
        permissions: role.permissions.bitfield.toString(), position: role.position,
      })),
      channels: guild.channels.cache.filter(c => c.type === ChannelType.GuildText || c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildCategory)
        .map(ch => ({
          name: ch.name, type: ch.type, position: ch.position, topic: ch.topic || null, nsfw: ch.nsfw || false,
          parent: ch.parent?.name || null,
          permissionOverwrites: ch.permissionOverwrites.cache.map(perm => ({
            id: perm.id, type: perm.type, allow: perm.allow.bitfield.toString(), deny: perm.deny.bitfield.toString(),
          })),
        })),
    };
    const backupDir = path.join(__dirname, 'backups');
    if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
    const fileName = interaction.options.getString('dosya-adi') || 'yedekleme.json';
    fs.writeFileSync(path.join(backupDir, fileName), JSON.stringify(backup, null, 2));
    await interaction.editReply(`✅ Yedek alındı: \`backups/${fileName}\``);
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('yedek-yukle').setDescription('Yedekten sunucuyu geri yükler.')
    .addStringOption(o => o.setName('dosya-adi').setDescription('Dosya adı (varsayılan yedekleme.json)')),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) return interaction.reply({ content: '❌ Yetkiniz yok.', ephemeral: true });
    const fileName = interaction.options.getString('dosya-adi') || 'yedekleme.json';
    const backupPath = path.join(__dirname, 'backups', fileName);
    if (!fs.existsSync(backupPath)) return interaction.reply({ content: '❌ Yedek dosyası bulunamadı.', ephemeral: true });
    const row = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder().setCustomId('yedek_onay').setLabel('Evet, yedekten yükle!').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('yedek_iptal').setLabel('İptal').setStyle(ButtonStyle.Secondary),
      );
    await interaction.reply({ content: '⚠️ Mevcut kanallar/roller silinecek. Onaylıyor musun?', components: [row], ephemeral: true });
  },
});

// ---------- ÖZEL KOMUT (TAG) ----------
commands.push({
  data: new SlashCommandBuilder()
    .setName('tag')
    .setDescription('Özel komut yönetimi.')
    .addSubcommand(sub => sub.setName('ekle').setDescription('Yeni tetikleyici ve cevap ekler.')
      .addStringOption(o => o.setName('tetik').setDescription('Tetkik kelime').setRequired(true))
      .addStringOption(o => o.setName('cevap').setDescription('Cevap').setRequired(true)))
    .addSubcommand(sub => sub.setName('sil').setDescription('Tetkikleyiciyi siler.')
      .addStringOption(o => o.setName('tetik').setDescription('Tetkik kelime').setRequired(true)))
    .addSubcommand(sub => sub.setName('liste').setDescription('Tüm özel komutları listeler.')),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.ManageGuild)) return interaction.reply({ content: '❌ Sunucuyu yönetme yetkiniz yok.', ephemeral: true });
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guild.id;
    const commandsData = db.customCommands.get(guildId) || {};
    if (sub === 'ekle') {
      const trigger = interaction.options.getString('tetik').toLowerCase();
      const response = interaction.options.getString('cevap');
      if (commandsData[trigger]) return interaction.reply({ content: '❌ Zaten var.', ephemeral: true });
      commandsData[trigger] = response;
      db.customCommands.set(guildId, commandsData);
      await interaction.reply({ content: `✅ **${trigger}** → "${response}" eklendi.` });
    } else if (sub === 'sil') {
      const trigger = interaction.options.getString('tetik').toLowerCase();
      if (!commandsData[trigger]) return interaction.reply({ content: '❌ Bulunamadı.', ephemeral: true });
      delete commandsData[trigger];
      db.customCommands.set(guildId, commandsData);
      await interaction.reply({ content: `✅ **${trigger}** silindi.` });
    } else {
      const triggers = Object.entries(commandsData);
      if (triggers.length === 0) return interaction.reply({ content: '📜 Hiç özel komut yok.' });
      const embed = new EmbedBuilder().setTitle('📝 Özel Komutlar').setColor('Purple');
      triggers.slice(0, 25).forEach(([t, r]) => embed.addFields({ name: t, value: r.slice(0, 1024) }));
      await interaction.reply({ embeds: [embed] });
    }
  },
});

// ---------- ANTI-RAID ----------
commands.push({
  data: new SlashCommandBuilder()
    .setName('anti-raid')
    .setDescription('Anti‑raid ayarları.')
    .addSubcommand(sub => sub.setName('ayarla').setDescription('Sınırı ayarla.')
      .addIntegerOption(o => o.setName('kisi').setDescription('Kişi sayısı').setRequired(true))
      .addIntegerOption(o => o.setName('dakika').setDescription('Dakika').setRequired(true)))
    .addSubcommand(sub => sub.setName('kapat').setDescription('Anti‑raid korumasını kapatır.')),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) return interaction.reply({ content: '❌ Yönetici yetkiniz yok.', ephemeral: true });
    const sub = interaction.options.getSubcommand();
    if (sub === 'ayarla') {
      const threshold = interaction.options.getInteger('kisi');
      const interval = interaction.options.getInteger('dakika');
      db.config.set('antiRaid', { threshold, interval });
      await interaction.reply({ content: `✅ Anti‑raid: ${threshold} kişi / ${interval} dakika.` });
    } else {
      db.config.set('antiRaid', null);
      await interaction.reply({ content: '✅ Anti‑raid kapatıldı.' });
    }
  },
});

// ---------- İSTATİSTİK ----------
commands.push({
  data: new SlashCommandBuilder().setName('istatistik').setDescription('Sunucu istatistikleri.'),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.ManageGuild))
      return interaction.reply({ content: '❌ Sunucu istatistiğini sadece yöneticiler görebilir.', ephemeral: true });
    const guild = interaction.guild;
    const embed = new EmbedBuilder().setTitle(`📊 ${guild.name} İstatistikleri`).setColor('Blurple')
      .addFields(
        { name: 'Toplam Üye', value: guild.memberCount.toString(), inline: true },
        { name: 'Kanal Sayısı', value: guild.channels.cache.size.toString(), inline: true },
        { name: 'Rol Sayısı', value: guild.roles.cache.size.toString(), inline: true },
        { name: 'Emoji Sayısı', value: guild.emojis.cache.size.toString(), inline: true },
        { name: 'Sunucu Seviyesi', value: guild.premiumTier.toString(), inline: true },
        { name: 'Takviye Sayısı', value: guild.premiumSubscriptionCount?.toString() || '0', inline: true },
        { name: 'Son 10 Katılan', value: (await guild.members.fetch({ limit: 10 })).map(m => m.user.tag).join('\n') || 'Yok' }
      );
    await interaction.reply({ embeds: [embed] });
  },
});

// ---------- EĞLENCE ----------
commands.push({
  data: new SlashCommandBuilder().setName('yazi-tura').setDescription('Yazı veya tura atar.'),
  async execute(interaction) {
    const result = Math.random() < 0.5 ? 'Yazı' : 'Tura';
    await interaction.reply({ content: `🪙 ${result} geldi!` });
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('zar').setDescription('1-6 arası sayı atar.'),
  async execute(interaction) {
    const num = Math.floor(Math.random() * 6) + 1;
    const emojis = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
    await interaction.reply({ content: `${emojis[num-1]} ${num} geldi!` });
  },
});
commands.push({
  data: new SlashCommandBuilder()
    .setName('8ball')
    .setDescription('8ball cevap verir.')
    .addStringOption(o => o.setName('soru').setDescription('Sorun').setRequired(true)),
  async execute(interaction) {
    const cevaplar = ['Evet', 'Hayır', 'Belki', 'Kesinlikle', 'Şüpheli', 'Belli değil', 'Görünüşe göre evet', 'Daha sonra sor'];
    const cevap = cevaplar[Math.floor(Math.random() * cevaplar.length)];
    await interaction.reply({ content: `🎱 ${cevap}` });
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('fal').setDescription('Sana bir fal yorumu yapar.'),
  async execute(interaction) {
    const fallar = [
      'Bugün şanslı günün!', 'Yakında bir sürprizle karşılaşabilirsin.', 'Sevdiğin kişiye açıl, olumlu cevap alabilirsin.',
      'Maddi konularda dikkatli ol, küçük masraflar birikebilir.', 'Arkadaşlarınla güzel bir gün geçireceksin.',
      'Beklemediğin bir yerden yardım alacaksın.', 'Sağlığına dikkat et, ufak bir rahatsızlık geçirebilirsin.',
      'Uzun zamandır çözemediğin bir sorun çözülecek.'
    ];
    const fal = fallar[Math.floor(Math.random() * fallar.length)];
    await interaction.reply({ content: `🔮 ${fal}` });
  },
});

// ---------- SESLİ ODA OLUŞTURMA ----------
commands.push({
  data: new SlashCommandBuilder()
    .setName('sesli-olustur-ayarla')
    .setDescription('Geçici ses odası oluşturma kanalını ayarlar.')
    .addChannelOption(o => o.setName('kanal').setDescription('Oluşturma kanalı (ses)').addChannelTypes(ChannelType.GuildVoice).setRequired(true)),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) return interaction.reply({ content: '❌ Yetkiniz yok.', ephemeral: true });
    const channel = interaction.options.getChannel('kanal');
    db.config.set('voiceCreateChannel', channel.id);
    await interaction.reply({ content: `✅ Oluşturma kanalı ${channel} olarak ayarlandı.` });
  },
});

// ---------- TICKET, ÇEKİLİŞ, AYARLAR ----------
commands.push({
  data: new SlashCommandBuilder().setName('ticket-ayarla').setDescription('Ticket paneli gönderir.'),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) return interaction.reply({ content: '❌ Yetkiniz yok.', ephemeral: true });
    const embed = new EmbedBuilder().setTitle('🎫 Destek Talebi').setDescription('Butona tıklayarak ticket oluşturun.').setColor('Blue');
    const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('ticket_create').setLabel('Ticket Oluştur').setStyle(ButtonStyle.Primary).setEmoji('🎫'));
    await interaction.channel.send({ embeds: [embed], components: [row] });
    await interaction.reply({ content: '✅ Panel gönderildi.', ephemeral: true });
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('cekilis').setDescription('Çekiliş başlatır.')
    .addSubcommand(sub => sub.setName('baslat').setDescription('Yeni çekiliş')
      .addStringOption(o => o.setName('odul').setDescription('Ödül').setRequired(true))
      .addIntegerOption(o => o.setName('kazanan').setDescription('Kazanan sayısı').setRequired(true))
      .addStringOption(o => o.setName('sure').setDescription('10m, 1h, 2d').setRequired(true)))
    .addSubcommand(sub => sub.setName('bitir').setDescription('Erken bitir')
      .addStringOption(o => o.setName('mesaj-id').setDescription('Mesaj ID').setRequired(true)))
    .addSubcommand(sub => sub.setName('yeniden-cek').setDescription('Yeniden çek')
      .addStringOption(o => o.setName('mesaj-id').setDescription('Mesaj ID').setRequired(true))),
  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    if (sub === 'baslat') {
      if (!interaction.member.permissions.has(PermissionFlagsBits.ManageEvents)) return interaction.reply({ content: '❌ Yetki yok.', ephemeral: true });
      const prize = interaction.options.getString('odul'), winners = interaction.options.getInteger('kazanan');
      const dur = interaction.options.getString('sure'), ms = parseDuration(dur);
      if (!ms) return interaction.reply({ content: '❌ Geçersiz süre.', ephemeral: true });
      const end = Date.now() + ms;
      const embed = new EmbedBuilder().setTitle('🎉 ÇEKİLİŞ 🎉')
        .setDescription(`Ödül: ${prize}\nKazanan: ${winners}\nBitiş: <t:${Math.floor(end/1000)}:R>`).setColor('Gold').setFooter({ text: '🎉 Tıklayın!' });
      const msg = await interaction.channel.send({ embeds: [embed] });
      await msg.react('🎉');
      const gw = { messageId: msg.id, channelId: interaction.channel.id, guildId: interaction.guild.id, prize, winners, endTime: end, ended: false };
      db.giveaways.push('active', gw);
      scheduleGiveaway(gw);
      await interaction.reply({ content: '✅ Çekiliş başlatıldı!', ephemeral: true });
    } else if (sub === 'bitir') {
      if (!interaction.member.permissions.has(PermissionFlagsBits.ManageEvents)) return interaction.reply({ content: '❌ Yetki yok.', ephemeral: true });
      const mid = interaction.options.getString('mesaj-id');
      const gws = db.giveaways.get('active') || [], gw = gws.find(g => g.messageId === mid && !g.ended);
      if (!gw) return interaction.reply({ content: '❌ Aktif çekiliş bulunamadı.', ephemeral: true });
      await endGiveaway(gw);
      await interaction.reply({ content: 'Çekiliş sonlandırıldı.', ephemeral: true });
    } else if (sub === 'yeniden-cek') {
      if (!interaction.member.permissions.has(PermissionFlagsBits.ManageEvents)) return interaction.reply({ content: '❌ Yetki yok.', ephemeral: true });
      const mid = interaction.options.getString('mesaj-id');
      const gws = db.giveaways.get('active') || [], gw = gws.find(g => g.messageId === mid && g.ended);
      if (!gw) return interaction.reply({ content: '❌ Bitmiş çekiliş bulunamadı.', ephemeral: true });
      const channel = await client.channels.fetch(gw.channelId), msg = await channel.messages.fetch(gw.messageId);
      const reaction = msg.reactions.cache.get('🎉');
      const users = await reaction.users.fetch(), valid = users.filter(u => !u.bot);
      if (valid.size === 0) return interaction.reply({ content: 'Katılımcı yok.', ephemeral: true });
      const winner = valid.random(gw.winners);
      await channel.send(`🎉 Yeni kazanan: ${winner.map(u => u.toString()).join(', ')}!`);
      await interaction.reply({ content: 'Yeniden çekim yapıldı.', ephemeral: true });
    }
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('hosgeldin-ayarla').setDescription('Katılma mesajı ayarlar.')
    .addChannelOption(o => o.setName('kanal').setDescription('Kanal').addChannelTypes(ChannelType.GuildText))
    .addStringOption(o => o.setName('mesaj').setDescription('Mesaj ({user}, {sunucu}, {kisisayisi})')),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) return interaction.reply({ content: '❌ Yetkiniz yok.', ephemeral: true });
    const config = db.config.get('welcome');
    const channel = interaction.options.getChannel('kanal'), msg = interaction.options.getString('mesaj');
    if (channel) config.channel = channel.id; if (msg) config.message = msg;
    db.config.set('welcome', config);
    await interaction.reply({ content: '✅ Hoş geldin ayarları güncellendi.' });
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('gorusuruz-ayarla').setDescription('Ayrılma mesajı ayarlar.')
    .addChannelOption(o => o.setName('kanal').setDescription('Kanal').addChannelTypes(ChannelType.GuildText))
    .addStringOption(o => o.setName('mesaj').setDescription('Mesaj ({user}, {sunucu}, {kisisayisi})')),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) return interaction.reply({ content: '❌ Yetkiniz yok.', ephemeral: true });
    const config = db.config.get('goodbye');
    const channel = interaction.options.getChannel('kanal'), msg = interaction.options.getString('mesaj');
    if (channel) config.channel = channel.id; if (msg) config.message = msg;
    db.config.set('goodbye', config);
    await interaction.reply({ content: '✅ Görüşürüz ayarları güncellendi.' });
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('otorol-ayarla').setDescription('Yeni katılanlara otomatik rol ver.')
    .addRoleOption(o => o.setName('rol').setDescription('Rol').setRequired(true)),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.ManageRoles)) return interaction.reply({ content: '❌ Yetki yok.', ephemeral: true });
    db.config.set('autoRole', interaction.options.getRole('rol').id);
    await interaction.reply({ content: '✅ Otorol ayarlandı.' });
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('log-ayarla').setDescription('Log kanallarını ayarlar.')
    .addStringOption(o => o.setName('tur').setDescription('Log türü').setRequired(true)
      .addChoices({ name: 'Mesaj Silme', value: 'messageDelete' }, { name: 'Mesaj Düzenleme', value: 'messageUpdate' }, { name: 'Üye Katılma', value: 'memberJoin' }, { name: 'Üye Ayrılma', value: 'memberLeave' }, { name: 'Sesli', value: 'voice' }))
    .addChannelOption(o => o.setName('kanal').setDescription('Kanal').addChannelTypes(ChannelType.GuildText)),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) return interaction.reply({ content: '❌ Yetkiniz yok.', ephemeral: true });
    const type = interaction.options.getString('tur'), channel = interaction.options.getChannel('kanal');
    const config = db.config.get('logging'); config[type] = channel ? channel.id : null;
    db.config.set('logging', config);
    await interaction.reply({ content: '✅ Log kanalı güncellendi.' });
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('kufur').setDescription('Küfür filtresi yönetimi.')
    .addSubcommand(sub => sub.setName('ekle').setDescription('Kelime ekle.')
      .addStringOption(o => o.setName('kelime').setDescription('Kelime').setRequired(true)))
    .addSubcommand(sub => sub.setName('cikar').setDescription('Kelime çıkar.')
      .addStringOption(o => o.setName('kelime').setDescription('Kelime').setRequired(true)))
    .addSubcommand(sub => sub.setName('liste').setDescription('Listeyi göster.')),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.ManageGuild)) return interaction.reply({ content: '❌ Sunucuyu yönetme yetkiniz yok.', ephemeral: true });
    const sub = interaction.options.getSubcommand();
    if (sub === 'ekle') {
      const word = interaction.options.getString('kelime');
      const success = addSwearWord(word);
      await interaction.reply({ content: success ? `✅ **${word}** eklendi.` : '❌ Zaten var.' });
    } else if (sub === 'cikar') {
      const word = interaction.options.getString('kelime');
      const success = removeSwearWord(word);
      await interaction.reply({ content: success ? `✅ **${word}** çıkarıldı.` : '❌ Bulunamadı.' });
    } else {
      const words = getSwearWords();
      if (words.length === 0) return interaction.reply({ content: '📜 Boş.' });
      const description = words.map((w, i) => (i+1) + '. ' + w).join('\n');
      const embed = new EmbedBuilder().setTitle('🚫 Küfür Listesi').setColor('Red').setDescription(description);
      await interaction.reply({ embeds: [embed] });
    }
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('muaf-rol-ayarla').setDescription('Moderasyondan muaf rol ayarla.')
    .addRoleOption(o => o.setName('rol').setDescription('Rol').setRequired(true)),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) return interaction.reply({ content: '❌ Yetkiniz yok.', ephemeral: true });
    const role = interaction.options.getRole('rol');
    const autoMod = db.config.get('autoMod') || {};
    autoMod.muteExemptRole = role.id;
    db.config.set('autoMod', autoMod);
    await interaction.reply({ content: `✅ ${role.name} rolü muaf.` });
  },
});

// ---------- ÖZEL HOŞGELDİN DM ----------
commands.push({
  data: new SlashCommandBuilder()
    .setName('dm-hosgeldin')
    .setDescription('Özelden hoşgeldin mesajı ayarları.')
    .addSubcommand(sub => sub.setName('ayarla').setDescription('Mesajı ve aktifliği ayarla.')
      .addStringOption(o => o.setName('mesaj').setDescription('Mesaj ({user}, {sunucu})').setRequired(true)))
    .addSubcommand(sub => sub.setName('kapat').setDescription('DM hoşgeldin mesajını kapatır.')),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) return interaction.reply({ content: '❌ Yetkiniz yok.', ephemeral: true });
    const sub = interaction.options.getSubcommand();
    const dmWel = db.config.get('dmWelcome') || { enabled: false, message: '' };
    if (sub === 'ayarla') {
      const msg = interaction.options.getString('mesaj');
      dmWel.enabled = true;
      dmWel.message = msg;
      db.config.set('dmWelcome', dmWel);
      await interaction.reply({ content: '✅ DM hoşgeldin mesajı ayarlandı.' });
    } else {
      dmWel.enabled = false;
      db.config.set('dmWelcome', dmWel);
      await interaction.reply({ content: '✅ DM hoşgeldin mesajı kapatıldı.' });
    }
  },
});

// ---------- İSTATİSTİK KANALLARI ----------
commands.push({
  data: new SlashCommandBuilder()
    .setName('istatistik-kanal')
    .setDescription('Otomatik güncellenen istatistik kanalı ayarla.')
    .addStringOption(o => o.setName('tur').setDescription('İstatistik türü').setRequired(true)
      .addChoices({ name: 'Toplam Üye', value: 'members' }, { name: 'Bot Sayısı', value: 'bots' }, { name: 'Çevrimiçi Üye', value: 'online' }))
    .addChannelOption(o => o.setName('kanal').setDescription('İstatistiğin yazacağı sesli kanal').addChannelTypes(ChannelType.GuildVoice).setRequired(true)),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) return interaction.reply({ content: '❌ Yetkiniz yok.', ephemeral: true });
    const type = interaction.options.getString('tur');
    const channel = interaction.options.getChannel('kanal');
    const stats = db.config.get('statsChannels') || {};
    stats[channel.id] = type;
    db.config.set('statsChannels', stats);
    await interaction.reply({ content: `✅ ${channel.name} kanalı artık **${type === 'members' ? 'Toplam Üye' : type === 'bots' ? 'Bot Sayısı' : 'Çevrimiçi Üye'}** değerini gösterecek.` });
    updateStatsChannel(interaction.guild);
  },
});

// ---------- MİNİ OYUNLAR ----------
commands.push({
  data: new SlashCommandBuilder().setName('slot').setDescription('Slot makinesi oynarsın.'),
  async execute(interaction) {
    const emojis = ['🍒', '🍋', '🍊', '🍇', '🔔', '💎', '7️⃣'];
    const one = emojis[Math.floor(Math.random() * emojis.length)];
    const two = emojis[Math.floor(Math.random() * emojis.length)];
    const three = emojis[Math.floor(Math.random() * emojis.length)];
    const result = `${one} | ${two} | ${three}`;
    const win = (one === two && two === three);
    await interaction.reply({ content: `🎰 **Slot** 🎰\n\n${result}\n\n${win ? '🎉 **JACKPOT!** Tebrikler!' : '❌ Kaybettin, tekrar dene.'}` });
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('blackjack').setDescription('Basit bir blackjack oyunu oynarsın.'),
  async execute(interaction) {
    if (blackjackGames.has(interaction.user.id)) return interaction.reply({ content: 'Zaten bir oyunun var!', ephemeral: true });
    const suits = ['♠', '♥', '♦', '♣'];
    const values = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
    function getCard() { return { suit: suits[Math.floor(Math.random() * suits.length)], value: values[Math.floor(Math.random() * values.length)] }; }
    function getValue(card) { if (['J', 'Q', 'K'].includes(card.value)) return 10; if (card.value === 'A') return 11; return parseInt(card.value); }
    function handValue(hand) { let total = hand.reduce((a, c) => a + getValue(c), 0); let aces = hand.filter(c => c.value === 'A').length; while (total > 21 && aces > 0) { total -= 10; aces--; } return total; }
    const playerHand = [getCard(), getCard()];
    const dealerHand = [getCard(), getCard()];
    blackjackGames.set(interaction.user.id, { playerHand, dealerHand });
    const embed = new EmbedBuilder().setTitle('🃏 Blackjack').setColor('Gold')
      .addFields({ name: 'Senin Elin', value: `${playerHand.map(c => `${c.value}${c.suit}`).join(' ')} (${handValue(playerHand)})` }, { name: 'Krupiyerin Eli', value: `${dealerHand[0].value}${dealerHand[0].suit} ?` })
      .setFooter({ text: 'Hit veya Stand butonuna bas.' });
    const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('bj_hit').setLabel('Hit').setStyle(ButtonStyle.Primary), new ButtonBuilder().setCustomId('bj_stand').setLabel('Stand').setStyle(ButtonStyle.Success));
    await interaction.reply({ embeds: [embed], components: [row] });
  },
});
commands.push({
  data: new SlashCommandBuilder().setName('sayi-tahmin').setDescription('1-100 arası sayı tahmin et.'),
  async execute(interaction) {
    const number = Math.floor(Math.random() * 100) + 1;
    const filter = m => m.author.id === interaction.user.id;
    await interaction.reply('Bir sayı tuttum (1-100). Tahminini yaz!');
    const collector = interaction.channel.createMessageCollector({ filter, time: 30000, max: 10 });
    let attempts = 0;
    collector.on('collect', msg => {
      const guess = parseInt(msg.content);
      if (isNaN(guess)) return msg.reply('Lütfen geçerli bir sayı yaz.');
      attempts++;
      if (guess === number) { collector.stop(); return interaction.followUp(`🎉 Tebrikler ${interaction.user}! ${number} sayısını **${attempts}** denemede buldun.`); }
      if (guess > number) msg.reply('Daha küçük bir sayı dene.');
      else msg.reply('Daha büyük bir sayı dene.');
    });
    collector.on('end', collected => { if (collected.size === 0) interaction.followUp('Süre bitti, sayı tahmin edemedin!'); });
  },
});

// ---------- ETKİLEŞİM KOMUTLARI ----------
const interactCommands = [
  { name: 'saril', desc: 'Birine sarıl.', actions: ['kollarını açtı', 'sımsıkı sarıldı', 'sevgiyle kucakladı'] },
  { name: 'op', desc: 'Birini öp.', actions: ['bir öpücük kondurdu', 'yanaktan öptü', 'alnından öptü'] },
  { name: 'tokat', desc: 'Birine tokat at.', actions: ['bir şaplak yapıştırdı', 'ters bir tokat attı', 'osmanlı tokadı attı'] },
  { name: 'dalga', desc: 'Biriyle dalga geç.', actions: ['alay etti', 'kahkaha attı', 'dalga geçti'] },
  { name: 'selam', desc: 'Birine selam ver.', actions: ['el salladı', 'günaydın dedi', 'selam çaktı'] },
];
for (const cmd of interactCommands) {
  commands.push({
    data: new SlashCommandBuilder().setName(cmd.name).setDescription(cmd.desc).addUserOption(o => o.setName('kullanici').setDescription('Kullanıcı').setRequired(true)),
    async execute(interaction) {
      const user = interaction.options.getUser('kullanici');
      if (user.id === interaction.user.id) return interaction.reply({ content: 'Kendine bunu yapamazsın!', ephemeral: true });
      const action = cmd.actions[Math.floor(Math.random() * cmd.actions.length)];
      await interaction.reply({ content: `💕 **${interaction.user.username}**, **${user.username}** adlı kullanıcıya **${action}**!` });
    },
  });
}


// ---------- EMOJİ ROL ----------
commands.push({
  data: new SlashCommandBuilder()
    .setName('emojirol')
    .setDescription('Emoji ile rol verme sistemi.')
    .addSubcommand(sub => sub.setName('ayarla').setDescription('Bir mesaja emoji-rol bagla.')
      .addStringOption(o => o.setName('mesaj-id').setDescription('Mesajin IDsi').setRequired(true))
      .addStringOption(o => o.setName('emoji').setDescription('Emoji (orn: 🎮)').setRequired(true))
      .addRoleOption(o => o.setName('rol').setDescription('Verilecek rol').setRequired(true)))
    .addSubcommand(sub => sub.setName('kaldir').setDescription('Emoji-rol baglantisini kaldir.')
      .addStringOption(o => o.setName('mesaj-id').setDescription('Mesajin IDsi').setRequired(true))
      .addStringOption(o => o.setName('emoji').setDescription('Emoji').setRequired(true)))
    .addSubcommand(sub => sub.setName('liste').setDescription('Tum emoji-rol baglantilari listele.')),
  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.ManageRoles))
      return interaction.reply({ content: 'Rolleri yonetme yetkiniz yok.', ephemeral: true });

    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guild.id;
    const data = db.emojiRoles.get(guildId) || {};

    if (sub === 'ayarla') {
      const messageId = interaction.options.getString('mesaj-id');
      const emoji = interaction.options.getString('emoji').trim();
      const role = interaction.options.getRole('rol');

      let targetMsg = null;
      for (const channel of interaction.guild.channels.cache.values()) {
        if (channel.type !== ChannelType.GuildText) continue;
        try { targetMsg = await channel.messages.fetch(messageId); break; } catch {}
      }
      if (!targetMsg) return interaction.reply({ content: 'Mesaj bulunamadi. ID dogru mu?', ephemeral: true });

      if (!data[messageId]) data[messageId] = {};
      data[messageId][emoji] = role.id;
      db.emojiRoles.set(guildId, data);

      try { await targetMsg.react(emoji); } catch {
        return interaction.reply({ content: `Rol kaydedildi ama emojiye tepki eklenemedi.\n**Mesaj:** ${targetMsg.url}\n**Emoji:** ${emoji} -> **${role.name}**`, ephemeral: true });
      }
      await interaction.reply({ content: `**${emoji}** emojisine basan kullanicilara **${role.name}** rolü verilecek.\n**Mesaj:** ${targetMsg.url}`, ephemeral: true });

    } else if (sub === 'kaldir') {
      const messageId = interaction.options.getString('mesaj-id');
      const emoji = interaction.options.getString('emoji').trim();
      if (!data[messageId] || !data[messageId][emoji])
        return interaction.reply({ content: 'Bu mesaj-emoji kombinasyonu kayitli degil.', ephemeral: true });
      delete data[messageId][emoji];
      if (Object.keys(data[messageId]).length === 0) delete data[messageId];
      db.emojiRoles.set(guildId, data);
      await interaction.reply({ content: `**${emoji}** emoji-rol baglantisi kaldirildi.`, ephemeral: true });

    } else if (sub === 'liste') {
      const embed = new EmbedBuilder().setTitle('Emoji Rol Listesi').setColor('Purple');
      let count = 0;
      for (const [msgId, emojis] of Object.entries(data)) {
        const lines = [];
        for (const [emoji, roleId] of Object.entries(emojis)) {
          lines.push(`${emoji} -> <@&${roleId}>`);
          count++;
        }
        if (lines.length > 0) embed.addFields({ name: `Mesaj ID: ${msgId}`, value: lines.join('\n') });
      }
      if (count === 0) return interaction.reply({ content: 'Henuz emoji-rol baglantisi yok.', ephemeral: true });
      await interaction.reply({ embeds: [embed], ephemeral: true });
    }
  },
});

// ==================== KOMUTLARI KAYDET ====================
for (const cmd of commands) client.commands.set(cmd.data.name, cmd);

// ==================== İSTATİSTİK KANAL GÜNCELLEME ====================
async function updateStatsChannel(guild) {
  const stats = db.config.get('statsChannels') || {};
  for (const [channelId, type] of Object.entries(stats)) {
    const channel = guild.channels.cache.get(channelId);
    if (!channel) continue;
    try {
      let count = 0;
      switch (type) {
        case 'members': count = guild.memberCount; break;
        case 'bots': count = guild.members.cache.filter(m => m.user.bot).size; break;
        case 'online': count = guild.members.cache.filter(m => m.presence?.status === 'online' || m.presence?.status === 'dnd' || m.presence?.status === 'idle').size; break;
      }
      await channel.setName(`${getTypeName(type)}: ${count}`).catch(() => {});
    } catch {}
  }
}
function getTypeName(type) { return type === 'members' ? '👥 Üye' : type === 'bots' ? '🤖 Bot' : '🟢 Çevrimiçi'; }

// ==================== READY OLAYI (GLOBAL KOMUT YÜKLEME) ====================
client.once('clientReady', async () => {
  console.log(`✅ ${client.user.tag} giriş yaptı!`);
  initSwearFile();

  const TOKEN = process.env.DISCORD_TOKEN;

  if (!TOKEN) {
    console.log('❌ .env dosyasında DISCORD_TOKEN yok!');
    return;
  }

  const rest = new REST({ version: '10' }).setToken(TOKEN);
  const body = commands.map(c => c.data.toJSON());

  try {
    console.log(`⚡ Global slash komutlar kaydediliyor...`);
    await rest.put(
      Routes.applicationCommands(client.user.id),
      { body },
    );
    console.log(`✅ Global slash komutlar başarıyla yüklendi!`);
  } catch (err) {
    console.error('Komut yükleme hatası:', err);
  }

  setInterval(() => client.guilds.cache.forEach(g => updateStatsChannel(g)), 600000);
  client.guilds.cache.forEach(g => updateStatsChannel(g));

  (db.giveaways.get('active') || []).forEach(gw => { if (!gw.ended) scheduleGiveaway(gw); });
  client.user.setActivity('gelişmiş guild yönetimi', { type: 'WATCHING' });
});

// ==================== TEK INTERACTION HANDLER (SADELEŞTİRİLDİ) ====================
client.on('interactionCreate', async (interaction) => {
  if (interaction.isCommand()) {
    const cmd = client.commands.get(interaction.commandName);
    if (!cmd) return;
    try { await cmd.execute(interaction); } catch (err) {
      console.error(err);
      const logCh = interaction.guild?.channels.cache.get(db.config.get('logging')?.moderation);
      if (logCh) logCh.send({ content: `❌ Komut hatası: ${interaction.commandName} - ${err.message}` }).catch(() => {});
      await interaction.reply({ content: '❌ Bir hata oluştu.', ephemeral: true }).catch(() => {});
    }
  } else if (interaction.isButton()) {
    const { customId } = interaction;
    if (customId === 'ticket_create') {
      const modal = new ModalBuilder().setCustomId('ticket_modal').setTitle('Ticket');
      modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('ticket_reason').setLabel('Sebep').setStyle(TextInputStyle.Paragraph).setRequired(true)));
      await interaction.showModal(modal);
    } else if (customId === 'ticket_close') {
      if (!interaction.member.permissions.has(PermissionFlagsBits.ManageChannels)) return interaction.reply({ content: '❌ Yetkiniz yok.', ephemeral: true });
      if (!db.tickets.get(interaction.channel.id)) return interaction.reply({ content: 'Ticket kanalı değil.', ephemeral: true });
      await interaction.reply('Kapatılıyor...');
      setTimeout(() => interaction.channel.delete().catch(() => {}), 5000);
    } else if (customId === 'yedek_onay') {
      if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) return interaction.reply({ content: '❌ Yetkiniz yok.', ephemeral: true });
      const fp = path.join(__dirname, 'backups', 'yedekleme.json');
      if (!fs.existsSync(fp)) return interaction.reply({ content: '❌ Yedek bulunamadı.', ephemeral: true });
      const backup = JSON.parse(fs.readFileSync(fp, 'utf8'));
      const guild = interaction.guild;
      for (const r of guild.roles.cache.filter(r => r.name !== '@everyone' && !r.managed).values()) { try { await r.delete(); } catch {} }
      for (const c of guild.channels.cache.values()) { try { await c.delete(); } catch {} }
      for (const rd of backup.roles.sort((a,b)=>a.position-b.position)) { try { await guild.roles.create({ name: rd.name, color: rd.color, hoist: rd.hoist, mentionable: rd.mentionable, permissions: BigInt(rd.permissions), position: rd.position }); } catch {} }
      const cats = new Map();
      for (const cd of backup.channels.filter(c=>c.type===ChannelType.GuildCategory)) { const created = await guild.channels.create({ name: cd.name, type: ChannelType.GuildCategory }).catch(()=>{}); if (created) cats.set(cd.name, created); }
      for (const cd of backup.channels.filter(c=>c.type!==ChannelType.GuildCategory)) {
        const parent = cd.parent ? cats.get(cd.parent) : null;
        try {
          const created = await guild.channels.create({ name: cd.name, type: cd.type, topic: cd.topic, nsfw: cd.nsfw, parent: parent?.id, position: cd.position });
          for (const perm of cd.permissionOverwrites) { const target = guild.roles.cache.find(r => r.name === (backup.roles.find(r=>r.id===perm.id)?.name)); if (target) await created.permissionOverwrites.create(target, { allow: BigInt(perm.allow), deny: BigInt(perm.deny) }).catch(()=>{}); }
        } catch {}
      }
      await interaction.update({ content: '✅ Geri yüklendi.', components: [] });
    } else if (customId === 'yedek_iptal') {
      await interaction.update({ content: '❌ İptal edildi.', components: [] });
    } else if (customId === 'bj_hit' || customId === 'bj_stand') {
      const game = blackjackGames.get(interaction.user.id);
      if (!game) return interaction.reply({ content: 'Oyun bulunamadı.', ephemeral: true });
      const { playerHand, dealerHand } = game;
      function getCard() { const suits = ['♠','♥','♦','♣']; const values = ['A','2','3','4','5','6','7','8','9','10','J','Q','K']; return { suit: suits[Math.floor(Math.random()*suits.length)], value: values[Math.floor(Math.random()*values.length)] }; }
      function getValue(c) { if (['J','Q','K'].includes(c.value)) return 10; if (c.value==='A') return 11; return parseInt(c.value); }
      function handValue(h) { let t = h.reduce((a,c)=>a+getValue(c),0); let aces = h.filter(c=>c.value==='A').length; while(t>21 && aces>0) { t-=10; aces--; } return t; }
      if (customId === 'bj_hit') {
        playerHand.push(getCard()); const pv = handValue(playerHand);
        if (pv > 21) {
          blackjackGames.delete(interaction.user.id);
          const embed = new EmbedBuilder().setTitle('🃏 Blackjack - BUST!').setColor('Red')
            .addFields({ name: 'Elin', value: `${playerHand.map(c=>`${c.value}${c.suit}`).join(' ')} (${pv})` }, { name: 'Krupiyer', value: `${dealerHand.map(c=>`${c.value}${c.suit}`).join(' ')} (${handValue(dealerHand)})` })
            .setFooter({ text: '21 geçtin, kaybettin!' });
          await interaction.update({ embeds: [embed], components: [] });
          return;
        }
        const embed1 = new EmbedBuilder().setTitle('🃏 Blackjack').setColor('Gold')
          .addFields({ name: 'Elin', value: `${playerHand.map(c=>`${c.value}${c.suit}`).join(' ')} (${pv})` }, { name: 'Krupiyer', value: `${dealerHand[0].value}${dealerHand[0].suit} ?` });
        const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('bj_hit').setLabel('Hit').setStyle(ButtonStyle.Primary), new ButtonBuilder().setCustomId('bj_stand').setLabel('Stand').setStyle(ButtonStyle.Success));
        await interaction.update({ embeds: [embed1], components: [row] });
      } else {
        while (handValue(dealerHand) < 17) dealerHand.push(getCard());
        const pv = handValue(playerHand), dv = handValue(dealerHand);
        let result = dv > 21 || pv > dv ? '🎉 Kazandın!' : pv === dv ? '🤝 Berabere!' : '😞 Kaybettin.';
        blackjackGames.delete(interaction.user.id);
        const embed = new EmbedBuilder().setTitle('🃏 Blackjack - Sonuç').setColor('Blue')
          .addFields({ name: 'Elin', value: `${playerHand.map(c=>`${c.value}${c.suit}`).join(' ')} (${pv})` }, { name: 'Krupiyer', value: `${dealerHand.map(c=>`${c.value}${c.suit}`).join(' ')} (${dv})` })
          .setFooter({ text: result });
        await interaction.update({ embeds: [embed], components: [] });
      }
    }
  } else if (interaction.isModalSubmit() && interaction.customId === 'ticket_modal') {
    const reason = interaction.fields.getTextInputValue('ticket_reason');
    const guild = interaction.guild, member = interaction.member;
    const category = guild.channels.cache.find(c => c.name === 'Tickets' && c.type === ChannelType.GuildCategory);
    const channel = await guild.channels.create({ name: `ticket-${member.user.username}`, type: ChannelType.GuildText, parent: category?.id, permissionOverwrites: [{ id: guild.id, deny: [PermissionFlagsBits.ViewChannel] }, { id: member.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] }] });
    const embed = new EmbedBuilder().setTitle('Yeni Ticket').setDescription(`**Kullanıcı:** ${member}\n**Sebep:** ${reason}`).setColor('Green');
    await channel.send({ embeds: [embed], components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('ticket_close').setLabel('Kapat').setStyle(ButtonStyle.Danger))] });
    db.tickets.set(channel.id, { userId: member.id, reason, createdAt: Date.now() });
    await interaction.reply({ content: `✅ ${channel}`, ephemeral: true });
  }
});

// ==================== !KONTROL KOMUTU ====================
client.on('messageCreate', async (message) => {
  if (message.author.bot || !message.content.startsWith('!')) return;

  const args = message.content.slice(1).trim().split(/ +/);
  const command = args.shift().toLowerCase();

  if (command === 'kontrol') {
    const role = message.mentions.roles.first() || message.guild.roles.cache.get(args[0]);

    if (!role) {
      return message.reply('Lutfen bir rol etiketle veya Rol IDsi gir! Ornek: `!kontrol @Verify`');
    }

    await message.channel.send(`**${role.name}** rolu icin kanallar analiz ediliyor...`);

    let gorebiliyor = [];
    let yazabiliyor = [];

    const textChannels = message.guild.channels.cache.filter(c => c.type === ChannelType.GuildText);

    textChannels.forEach((channel) => {
      const permissions = channel.permissionsFor(role);
      if (permissions) {
        const canView = permissions.has(PermissionFlagsBits.ViewChannel);
        const canSend = permissions.has(PermissionFlagsBits.SendMessages);
        if (canView) {
          gorebiliyor.push(`<#${channel.id}>`);
          if (canSend) yazabiliyor.push(`<#${channel.id}>`);
        }
      }
    });

    let cevap = `**Rol:** ${role} (${role.name})\n\n`;
    cevap += `**Gorebildigi Kanallar (${gorebiliyor.length}):**\n`;
    cevap += gorebiliyor.length > 0 ? gorebiliyor.join(', ') : 'Hicbir kanali goremiyor.';
    cevap += '\n\n';
    cevap += `**Yazabildiği Kanallar (${yazabiliyor.length}):**\n`;
    cevap += yazabiliyor.length > 0 ? yazabiliyor.join(', ') : 'Hicbir kanala yazamiyor.';

    if (cevap.length > 2000) {
      const splitCevap = cevap.match(/[\s\S]{1,1900}/g);
      for (const text of splitCevap) await message.channel.send(text);
    } else {
      await message.channel.send(cevap);
    }
  }
});

// ==================== EMOJİ REACTION ROL ====================
client.on('messageReactionAdd', async (reaction, user) => {
  if (user.bot) return;
  if (reaction.partial) { try { await reaction.fetch(); } catch { return; } }

  const guild = reaction.message.guild;
  if (!guild) return;

  const data = db.emojiRoles.get(guild.id) || {};
  const msgData = data[reaction.message.id];
  if (!msgData) return;

  const emoji = reaction.emoji.id ? `<:${reaction.emoji.name}:${reaction.emoji.id}>` : reaction.emoji.name;
  const roleId = msgData[emoji];
  if (!roleId) return;

  const member = await guild.members.fetch(user.id).catch(() => null);
  if (!member) return;

  const role = guild.roles.cache.get(roleId);
  if (!role) return;

  await member.roles.add(role).catch(() => {});
});

client.on('messageReactionRemove', async (reaction, user) => {
  if (user.bot) return;
  if (reaction.partial) { try { await reaction.fetch(); } catch { return; } }

  const guild = reaction.message.guild;
  if (!guild) return;

  const data = db.emojiRoles.get(guild.id) || {};
  const msgData = data[reaction.message.id];
  if (!msgData) return;

  const emoji = reaction.emoji.id ? `<:${reaction.emoji.name}:${reaction.emoji.id}>` : reaction.emoji.name;
  const roleId = msgData[emoji];
  if (!roleId) return;

  const member = await guild.members.fetch(user.id).catch(() => null);
  if (!member) return;

  const role = guild.roles.cache.get(roleId);
  if (!role) return;

  await member.roles.remove(role).catch(() => {});
});

// ==================== MESAJ İŞLEMLERİ (OTOMOD + AFK + TAG) ====================
client.on('messageCreate', async (message) => {
  if (message.author.bot || !message.guild) return;
  const guild = message.guild, member = message.member;
  const guildId = guild.id;

  const cmds = db.customCommands.get(guildId) || {};
  if (cmds[message.content.toLowerCase()]) return message.channel.send(cmds[message.content.toLowerCase()]).catch(() => {});

  const afk = db.afk.get(guildId) || {};
  if (afk[message.author.id]) { delete afk[message.author.id]; db.afk.set(guildId, afk); message.reply({ content: '✅ Artık AFK değilsin!' }).catch(() => {}); }
  message.mentions.users.forEach(user => { if (afk[user.id]) message.channel.send({ content: `💤 ${user.username} AFK: ${afk[user.id].reason}` }).catch(() => {}); });

  // XP
  const userId = message.author.id;
  const xpGain = Math.floor(Math.random() * 11) + 5;
  const levelKey = `${guildId}_${userId}`;
  let data = db.levels.get(levelKey) || { xp: 0, level: 0 };
  data.xp += xpGain;
  if (data.xp >= (data.level + 1) * 100) {
    data.level++; data.xp = 0;
    const levelRoles = db.config.get('levelRoles') || {};
    const newLevelStr = data.level.toString();
    if (levelRoles[newLevelStr]) {
      const role = guild.roles.cache.get(levelRoles[newLevelStr]);
      if (role) {
        for (const [lvl, roleId] of Object.entries(levelRoles)) if (lvl !== newLevelStr && member.roles.cache.has(roleId)) await member.roles.remove(roleId).catch(() => {});
        await member.roles.add(role).catch(() => {});
      }
    }
    message.channel.send(`🎉 Tebrikler ${message.author}, seviye **${data.level}**!`).catch(() => {});
  }
  db.levels.set(levelKey, data);

  const autoMod = db.config.get('autoMod') || {};
  if (autoMod.muteExemptRole && member.roles.cache.has(autoMod.muteExemptRole)) return;

  // Link engeli
  const linkRegex = /(?:https?:\/\/)?(?:www\.)?[a-zA-Z0-9-]+\.(?:com|net|org|gg|io|xyz|me|co|tk|ml|ga|cf|pw|info|biz|app|dev|xyz|top|click|online|site|store|blog|live|guru|pro|link|club|space|today|website|tech|fun|world|life|news|media|digital|icu|monster|us|uk|de|eu|asia|tr|ru|fr|nl|br|es|it|pl|se|no|fi|dk|ch|at|be|cz|hu|ro|bg|gr|sk|lt|lv|ee|hr|si|pt|ie|is|al|mk|ba|rs|me|ua|by|kz|az|ge|am|il|sa|ae|eg|ma|za|ng|ke|in|cn|jp|kr|tw|hk|sg|my|th|vn|ph|id|au|nz|mx|br|ar|cl|co|pe|ve|ca)\b|discord\.(?:gg|com\/invite)\/[^\s]+/gi;
  if (autoMod.antiLink && linkRegex.test(message.content)) { await message.delete().catch(() => {}); message.author.send('Bu sunucuda link paylaşmak yasaktır!').catch(() => {}); return; }

  // Spam
  if (autoMod.antiSpam?.enabled) {
    const now = Date.now();
    if (!client.cooldowns.has(userId)) client.cooldowns.set(userId, []);
    const stamps = client.cooldowns.get(userId); stamps.push(now);
    const recent = stamps.filter(t => now - t < autoMod.antiSpam.interval); client.cooldowns.set(userId, recent);
    if (recent.length > autoMod.antiSpam.threshold) { await message.delete().catch(() => {}); await member.timeout(60000, 'Spam').catch(() => {}); message.channel.send(`${message.author} spam → 1 dk mute`).then(m => setTimeout(() => m.delete(), 5000)); return; }
  }

  // Küfür
  if (autoMod.antiSwear) {
    const swearWords = getSwearWords();
    if (swearWords.some(word => message.content.toLowerCase().includes(word))) {
      await message.delete().catch(() => {});
      const guildSwears = db.swears.get(guildId) || {};
      const count = (guildSwears[userId] || 0) + 1; guildSwears[userId] = count; db.swears.set(guildId, guildSwears);
      try {
        if (count === 1) { await member.timeout(15*60000, 'Küfür 1'); message.channel.send(`${message.author} 15 dk mute`).then(m => setTimeout(() => m.delete(), 5000)); }
        else if (count === 2) { await member.timeout(2*3600000, 'Küfür 2'); message.channel.send(`${message.author} 2 saat mute`).then(m => setTimeout(() => m.delete(), 5000)); }
        else if (count === 3) { await member.timeout(24*3600000, 'Küfür 3'); message.channel.send(`${message.author} 24 saat mute`).then(m => setTimeout(() => m.delete(), 5000)); }
        else if (count >= 4) { await member.ban({ reason: '4 kez küfür' }); message.channel.send(`${message.author} banlandı!`); }
      } catch (e) { console.error(e); }
    }
  }
});

// ==================== DAVET & ANTI-RAID & KARŞILAMA ====================
client.on('inviteCreate', async (inv) => { const g = client.invitesCache.get(inv.guild.id) || new Collection(); g.set(inv.code, inv.uses); client.invitesCache.set(inv.guild.id, g); });
client.on('inviteDelete', async (inv) => { const g = client.invitesCache.get(inv.guild.id); if (g) g.delete(inv.code); });

client.on('guildMemberAdd', async (member) => {
  const guild = member.guild;
  try {
    const newInv = await guild.invites.fetch(); const old = client.invitesCache.get(guild.id) || new Collection();
    client.invitesCache.set(guild.id, new Collection(newInv.map(i => [i.code, i.uses])));
    const used = newInv.find(i => (old.get(i.code)||0) < i.uses);
    if (used) { const d = db.invites.get(guild.id) || {}; const entry = d[used.inviter.id] || { invites:0, joins:0 }; entry.invites++; entry.joins++; d[used.inviter.id] = entry; db.invites.set(guild.id, d); }
  } catch {}
  const antiRaid = db.config.get('antiRaid');
  if (antiRaid) {
    const now = Date.now(); const key = `raid_${guild.id}`; if (!client.cooldowns.has(key)) client.cooldowns.set(key, []);
    const stamps = client.cooldowns.get(key); stamps.push(now); const recent = stamps.filter(t => now - t < antiRaid.interval*60000); client.cooldowns.set(key, recent);
    if (recent.length >= antiRaid.threshold) {
      try {
        await guild.setVerificationLevel(GuildVerificationLevel.VeryHigh);
        const emb = new EmbedBuilder().setTitle('⚠️ Anti‑Raid').setDescription(`Son ${antiRaid.interval} dk'da ${recent.length} katılım, seviye VeryHigh yapıldı.`).setColor('Red').setTimestamp();
        const logCh = guild.channels.cache.get(db.config.get('logging')?.moderation); if (logCh) logCh.send({ embeds: [emb] }).catch(()=>{}); else guild.channels.cache.find(c=>c.type===ChannelType.GuildText)?.send({ embeds: [emb] }).catch(()=>{});
        client.cooldowns.set(key, []);
      } catch {}
    }
  }
  const autoRole = db.config.get('autoRole'); if (autoRole) { const r = guild.roles.cache.get(autoRole); if (r) await member.roles.add(r).catch(()=>{}); }
  const dmWel = db.config.get('dmWelcome'); if (dmWel?.enabled) member.send(dmWel.message.replace(/{user}/g, member.user.tag).replace(/{sunucu}/g, guild.name)).catch(()=>{});
  const wc = db.config.get('welcome'); if (wc.channel) { const ch = guild.channels.cache.get(wc.channel); if (ch) ch.send({ embeds: [new EmbedBuilder().setColor('Green').setDescription(wc.message.replace(/{user}/g, member.toString()).replace(/{sunucu}/g, guild.name).replace(/{kisisayisi}/g, guild.memberCount)).setThumbnail(member.user.displayAvatarURL({ dynamic: true })).setTimestamp()] }).catch(()=>{}); }
  updateStatsChannel(guild);
});

client.on('guildMemberRemove', async (member) => {
  const gc = db.config.get('goodbye'); if (gc.channel) { const ch = member.guild.channels.cache.get(gc.channel); if (ch) ch.send({ embeds: [new EmbedBuilder().setColor('Red').setDescription(gc.message.replace(/{user}/g, member.user.tag).replace(/{sunucu}/g, member.guild.name).replace(/{kisisayisi}/g, member.guild.memberCount)).setThumbnail(member.user.displayAvatarURL({ dynamic: true })).setTimestamp()] }).catch(()=>{}); }
  updateStatsChannel(member.guild);
});

// ==================== SESLİ ODA (DM SORMADAN OTOMATİK SİL) ====================
client.on('voiceStateUpdate', async (oldState, newState) => {
  const logVoice = db.config.get('logging')?.voice;
  if (logVoice) {
    const guild = oldState.guild || newState.guild;
    const ch = guild.channels.cache.get(logVoice);
    if (ch) {
      if (!oldState.channelId && newState.channelId) ch.send({ embeds: [new EmbedBuilder().setTitle('Sese Katıldı').setColor('Blue').addFields({ name: 'Kullanıcı', value: newState.member.user.tag }, { name: 'Kanal', value: newState.channel.name })] }).catch(()=>{});
      else if (oldState.channelId && !newState.channelId) ch.send({ embeds: [new EmbedBuilder().setTitle('Sesden Ayrıldı').setColor('DarkBlue').addFields({ name: 'Kullanıcı', value: oldState.member.user.tag }, { name: 'Kanal', value: oldState.channel.name })] }).catch(()=>{});
    }
  }

  const createChannelId = db.config.get('voiceCreateChannel');
  if (!createChannelId) return;

  if (newState.channelId === createChannelId) {
    const guild = newState.guild, member = newState.member;
    try {
      const channel = await guild.channels.create({
        name: `🎤 ${member.user.username}`,
        type: ChannelType.GuildVoice,
        parent: newState.channel.parent,
        permissionOverwrites: [
          { id: guild.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect] },
          { id: member.id, allow: [PermissionFlagsBits.Connect, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ViewChannel] },
        ],
      });
      await member.voice.setChannel(channel);
      const temp = db.tempVoice.get(guild.id) || {};
      temp[channel.id] = { owner: member.id, createdAt: Date.now() };
      db.tempVoice.set(guild.id, temp);
    } catch (e) { console.error(e); }
  }

  if (oldState.channelId && oldState.channelId !== createChannelId) {
    const guild = oldState.guild;
    const temp = db.tempVoice.get(guild.id) || {};
    if (temp[oldState.channelId]) {
      const channel = guild.channels.cache.get(oldState.channelId);
      if (channel && channel.members.size === 0) {
        try { await channel.delete(); } catch (e) { console.error('Geçici oda silinemedi:', e); }
        delete temp[oldState.channelId];
        db.tempVoice.set(guild.id, temp);
      }
    }
  }
});

// ==================== LOGLAMA ====================
client.on('messageDelete', async (message) => {
  if (!message.guild || message.author?.bot) return;
  const chId = db.config.get('logging')?.messageDelete;
  if (chId) message.guild.channels.cache.get(chId)?.send({ embeds: [new EmbedBuilder().setTitle('Mesaj Silindi').setColor('Red').addFields({ name: 'Kullanıcı', value: `${message.author.tag} (${message.author.id})`, inline: true }, { name: 'Kanal', value: `${message.channel}`, inline: true }, { name: 'İçerik', value: message.content || '*Yok*' }).setTimestamp()] }).catch(()=>{});
});
client.on('messageUpdate', async (oldM, newM) => {
  if (!oldM.guild || oldM.author?.bot || oldM.content === newM.content) return;
  const chId = db.config.get('logging')?.messageUpdate;
  if (chId) oldM.guild.channels.cache.get(chId)?.send({ embeds: [new EmbedBuilder().setTitle('Mesaj Düzenlendi').setColor('Yellow').addFields({ name: 'Kullanıcı', value: oldM.author.tag, inline: true }, { name: 'Kanal', value: `${oldM.channel}`, inline: true }, { name: 'Eski', value: oldM.content.slice(0,1024) }, { name: 'Yeni', value: newM.content.slice(0,1024) }).setTimestamp()] }).catch(()=>{});
});

// ==================== YARDIMCI FONKSİYONLAR ====================
function logAction(guild, action, mod, target, reason) {
  const config = db.config.get('logging'); if (!config.moderation) return;
  const ch = guild.channels.cache.get(config.moderation); if (!ch) return;
  ch.send({ embeds: [new EmbedBuilder().setTitle(`🛡️ ${action}`).setColor('Red').addFields({ name: 'Yetkili', value: mod.tag, inline: true }, { name: 'Kullanıcı', value: `${target.tag} (${target.id})`, inline: true }, { name: 'Sebep', value: reason || 'Yok' }).setTimestamp()] }).catch(()=>{});
}
function parseDuration(str) {
  const m = str.match(/^(\d+)(s|m|h|d)$/); if (!m) return null;
  const v = parseInt(m[1]); switch (m[2]) { case 's': return v*1000; case 'm': return v*60000; case 'h': return v*3600000; case 'd': return v*86400000; default: return null; }
}
async function endGiveaway(gw) {
  const ch = await client.channels.fetch(gw.channelId).catch(()=>null); if (!ch) return;
  const msg = await ch.messages.fetch(gw.messageId).catch(()=>null); if (!msg) return;
  const reaction = msg.reactions.cache.get('🎉'); let users; try { users = await reaction.users.fetch(); } catch { users = new Collection(); }
  const valid = users.filter(u => !u.bot);
  if (valid.size === 0) ch.send('❌ Katılım yok.').catch(()=>{});
  else { const winners = valid.random(Math.min(gw.winners, valid.size)); ch.send(`🎉 Tebrikler ${winners.map(u=>u.toString()).join(', ')}! **${gw.prize}**`).catch(()=>{}); }
  gw.ended = true; db.giveaways.set('active', (db.giveaways.get('active') || []).filter(g => g.messageId !== gw.messageId));
  if (client.giveawayTimers.has(gw.messageId)) { clearTimeout(client.giveawayTimers.get(gw.messageId)); client.giveawayTimers.delete(gw.messageId); }
}
function scheduleGiveaway(gw) {
  const remaining = gw.endTime - Date.now();
  if (remaining <= 0) { endGiveaway(gw); return; }
  client.giveawayTimers.set(gw.messageId, setTimeout(() => endGiveaway(gw), remaining));
}

const express = require('express');
const app = express();
const port = process.env.PORT || 3000;
app.get('/', (req, res) => res.send('Bot aktif!'));
app.listen(port, () => console.log(`🌐 Web sunucusu ${port} portunda başlatıldı`));

// ==================== BAŞLAT ====================
client.login(process.env.DISCORD_TOKEN);

