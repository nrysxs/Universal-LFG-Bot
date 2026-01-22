// bot.js — Universal LFG Bot (discord.js v14 + ioredis)
// Generic LFG (Looking For Group) system for any Discord community

import 'dotenv/config'
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, Client, EmbedBuilder,
  Events, GatewayIntentBits, ModalBuilder, PermissionFlagsBits, REST, Routes,
  SlashCommandBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle
} from 'discord.js'
import Redis from 'ioredis'
import http from 'http'
import fs from 'fs'

// ===== Load Configuration =====
let config = {
  servers: [],
  categories: [],
  platforms: []
}

try {
  const configData = fs.readFileSync('./config.json', 'utf8')
  config = JSON.parse(configData)
  console.log('✅ Configuration loaded from config.json')
} catch (e) {
  console.warn('⚠️ config.json not found, using defaults. Copy config.example.json to config.json to customize.')
  config = {
    servers: [
      {name:'North America East',value:'NA East'},
      {name:'North America West',value:'NA West'},
      {name:'Europe',value:'Europe'},
      {name:'Asia',value:'Asia'},
      {name:'Oceania',value:'Oceania'}
    ],
    categories: [
      {name:'Casual',value:'Casual'},
      {name:'Competitive',value:'Competitive'},
      {name:'Custom',value:'Custom'}
    ],
    platforms: [
      {name:'PC',value:'PC'},
      {name:'Console',value:'Console'},
      {name:'Mobile',value:'Mobile'}
    ]
  }
}

// ===== Config =====
const COLORS = {
  embed: 0x5865F2,      // Discord blurple (default)
  completed: 0x5a5f73,  // Gray (closed/fulfilled)
  open: 0x57F287,       // Green (3+ slots left)
  filling: 0xFEE75C,    // Yellow (1-2 slots left)
  lastSlot: 0xED4245    // Red (last slot or full)
}
const DEFAULT_TTL = 60*60*4 // 4 hours
const CREATE_COOLDOWN_SEC = 15
const VC_CATEGORY_NAME = process.env.VC_CATEGORY_NAME || 'LFG Voice Channels'
const VC_HUB_CHANNEL_NAME = process.env.VC_HUB_CHANNEL_NAME || '➕ Join to Create'
const LFG_CHANNEL_ID = process.env.LFG_CHANNEL_ID || ''
const HEADER_IMAGE_URL = process.env.HEADER_IMAGE_URL || ''
const LFG_POST_IMAGE_URL = process.env.LFG_POST_IMAGE_URL || ''

// ===== Security & Rate Limiting =====
const MAX_ACTIVE_LFGS_PER_USER = 3 // Max concurrent LFG posts per user
const MAX_VC_CHANNELS_PER_GUILD = 100 // Prevent VC spam
const BUTTON_RATE_LIMIT_SEC = 3 // Cooldown between button clicks
const FILTER_RATE_LIMIT_SEC = 5 // Cooldown for filter button
const VC_CREATE_RATE_LIMIT_SEC = 10 // Cooldown for VC creation per user
const MAX_REDIS_RETRIES = 3 // Max retries for Redis operations
const ALLOWED_SETUP_ROLES = (process.env.ALLOWED_SETUP_ROLES || 'Moderator,Admin,Staff').split(',').map(r=>r.trim())

const creatorToLFG = new Map() // Map creator ID to their active LFG message ID
const buttonRateLimits = new Map() // Track button click rate limits
const vcCreateLimits = new Map() // Track VC creation rate limits

// ===== i18n =====
const I18N = {
  en:{
    rule:'All community members are welcome. Posts must be inclusive and respectful.',
    postCreatedBy:'Request from',
    server:'Server',
    category:'Category',
    platform:'Platform',
    need:'Need',
    members:'Members',
    join:'Join',
    leave:'Leave',
    end:'End',
    createVC:'Create VC',
    voiceChannel:'Voice Channel',
    footerBrand:()=>`Universal LFG Bot`,
    sendLfgRequest:'📝 Send LFG Request',
    selectLanguage:'🌐 Select your language:',
    setupSuccess:'✅ LFG button has been set up in this channel!',
    selectServer:'Select your server/region (you can select multiple)',
    selectCategory:'Select category',
    selectPlatform:'Select platform',
    lfgTitleLabel:'LFG Title (Optional)',
    lfgTitlePlaceholder:'e.g., Looking for teammates!',
    howManyPlayers:'How many players do you need? (1-10)',
    alreadyJoined:'You have already joined this LFG.',
    lfgFull:'This LFG is already full.',
    joinedOk:'You joined the group. Have fun!',
    leftGroup:'You left the group.',
    notInGroup:'You are not in this group.',
    endOk:'LFG ended.',
    onlyCreatorOrMod:'Only the creator or a moderator can end this post.',
    vcCreated:'🎤 Voice channel created and you have been moved to it!',
    vcAlreadyExists:'A voice channel has already been created for this LFG.',
    onlyCreatorVC:'Only the creator can create a voice channel for this LFG.',
    excl:(r)=>`🚫 Your post violates community guidelines. Please rephrase.\n\nRule: ${r}`,
    toxic:'🚫 Your post includes inappropriate language. Please revise.',
    cooldown:(s)=>`⏳ You can create another LFG in ${s}s.`,
  }
}
const T=(loc,k)=>(I18N[loc]??I18N.en)[k]
const Tfmt=(loc,k,...a)=>(I18N[loc]??I18N.en)[k](...a)

// ===== Filters =====
const EXCLUSION_PATTERNS=[
  /\b(1[89]|2[1-9]|[3-9]\d)\s*\+\b/i,/\bunder\s*1?8\b/i,/\b(adults?\s*only|no\s*kids?)\b/i,
  /\b(women|girls|men|boys)\s*only\b/i,/\bno\s*(women|girls|men|boys)\b/i,
  /\b(lgbtq|gay|straight)\s*only\b/i,/\bno\s*(lgbtq|gay|straight)\b/i,
  /\b(white|black|asian|hispanic|latino|arab|indian)s?\s*only\b/i,/\bno\s*(white|black|asian|hispanic|latino|arab|indian)s?\b/i,
  /\bno\s*(republicans|democrats)\b/i,/\b(republicans|democrats)\s*only\b/i
]
const TOXIC_PATTERNS=[
  /\b(f+[\W_]*u+[\W_]*c+[\W_]*k+)\b/i,/\b(s+[\W_]*h+[\W_]*i+[\W_]*t+)\b/i,/\b(b+[\W_]*i+[\W_]*t+[\W_]*c+[\W_]*h+)\b/i,
  /\b(a+[\W_]*s+[\W_]*s+[\W_]*h+[\W_]*o+[\W_]*l+[\W_]*e+)\b/i,/\b(kys|kill\s*yourself|go\s*die)\b/i,
  /n[\W_]*[i1!l][\W_]*[g9]{2}[\W_]*[e3]r?/i,/f[\W_]*[a@][\W_]*g[\W_]*(g|q)[\W_]*(o|0)[\W_]*t/i,/r[\W_]*e[\W_]*t[\W_]*a[\W_]*r[\W_]*d/i
]
const TITLE_MODERATION_PATTERNS=[
  /\b(sex|porn|xxx|hentai|nsfw|nude|naked)\b/i,
  /\b(c+[\W_]*u+[\W_]*m+|d+[\W_]*i+[\W_]*c+[\W_]*k+|p+[\W_]*u+[\W_]*s+[\W_]*s+[\W_]*y+|c+[\W_]*o+[\W_]*c+[\W_]*k+)\b/i,
  /\b(t+[\W_]*i+[\W_]*t+[\W_]*s+|b+[\W_]*o+[\W_]*o+[\W_]*b+[\W_]*s+|a+[\W_]*s+[\W_]*s+)\b/i,
  /n[\W_]*[i1!l][\W_]*[g9]{2}[\W_]*[e3]r?/i,/f[\W_]*[a@][\W_]*g[\W_]*(g|q)[\W_]*(o|0)[\W_]*t/i,/r[\W_]*e[\W_]*t[\W_]*a[\W_]*r[\W_]*d/i,
  /\b(f+[\W_]*u+[\W_]*c+[\W_]*k+)\b/i,/\b(s+[\W_]*h+[\W_]*i+[\W_]*t+)\b/i,/\b(b+[\W_]*i+[\W_]*t+[\W_]*c+[\W_]*h+)\b/i,
  /\b(a+[\W_]*s+[\W_]*s+[\W_]*h+[\W_]*o+[\W_]*l+[\W_]*e+)\b/i,/\b(d+[\W_]*a+[\W_]*m+[\W_]*n+)\b/i,/\b(h+[\W_]*e+[\W_]*l+[\W_]*l+)\b/i,
  /\b(c+[\W_]*r+[\W_]*a+[\W_]*p+)\b/i,
  /\b(kys|kill\s*yourself|go\s*die|kill\s*all)\b/i,
  /\b(hate|hitler|nazi|holocaust)\b/i,
  /\b(weed|marijuana|cocaine|crack|meth|heroin|lsd|acid|molly|ecstasy|xanax|oxy|percocet)\b/i,
  /\b(drug|dealer|selling|buy\s*drugs)\b/i,
  /\b(69|420)\b/,
  /\b(daddy|mommy|kitten|master)\b/i,
  /\b(onlyfans|premium|snapchat\s*premium)\b/i
]

// ===== Env guards =====
;['DISCORD_TOKEN','CLIENT_ID'].forEach(k=>{ if(!process.env[k]){ console.error(`Missing ${k}. Set it in your .env file.`); process.exit(1) }})

if(!LFG_CHANNEL_ID) {
  console.error('Missing LFG_CHANNEL_ID. Set it in your .env file.')
  process.exit(1)
}

// ===== Redis =====
const redisUrl=process.env.REDIS_URL
if(!redisUrl) console.warn('⚠️ REDIS_URL not set. Using in-memory fallback (NOT for production).')
const redis=redisUrl?new Redis(redisUrl,{lazyConnect:true,enableReadyCheck:true,retryStrategy:(t)=>Math.min(1000*Math.pow(2,t),30_000),reconnectOnError:(e)=>['READONLY','ETIMEDOUT','ECONNRESET'].some(k=>e?.message?.includes(k))}):null
const kHash=id=>`lfg:${id}`, kSet=id=>`lfg:${id}:members`, kCreatorLast=(uid,cid)=>`lfg:creator:${uid}:${cid}`, kCooldown=uid=>`lfg:cooldown:${uid}`, kVCMonitor=vcId=>`lfg:vc:${vcId}`

if(redis){
  redis.defineCommand('lfgJoin',{numberOfKeys:2,lua:`
    local hash=KEYS[1]; local setm=KEYS[2]; local user=ARGV[1]
    local need=tonumber(redis.call('HGET',hash,'need') or '0')
    local fulfilled=tonumber(redis.call('HGET',hash,'fulfilled') or '0')
    if fulfilled==1 then return {need,-2} end
    if redis.call('SISMEMBER',setm,user)==1 then return {need,0} end
    if need<=0 then return {0,-1} end
    redis.call('SADD',setm,user); redis.call('HINCRBY',hash,'need',-1); need=need-1
    if need<=0 then redis.call('HSET',hash,'fulfilled',1) end
    return {need,1}
  `})
  redis.defineCommand('lfgLeave',{numberOfKeys:2,lua:`
    local hash=KEYS[1]; local setm=KEYS[2]; local user=ARGV[1]
    local creatorId=redis.call('HGET',hash,'creatorId')
    if user==creatorId then return {0,-3} end
    if redis.call('SISMEMBER',setm,user)==0 then return {0,0} end
    redis.call('SREM',setm,user); redis.call('HINCRBY',hash,'need',1)
    redis.call('HSET',hash,'fulfilled',0)
    local need=tonumber(redis.call('HGET',hash,'need') or '0')
    return {need,1}
  `})
}

// ===== Security Helper Functions =====

// Rate limiting for buttons
function checkButtonRateLimit(userId, action) {
  const key = `${userId}:${action}`
  const now = Date.now()
  const lastClick = buttonRateLimits.get(key)
  const cooldown = action === 'filter' ? FILTER_RATE_LIMIT_SEC : BUTTON_RATE_LIMIT_SEC

  if (lastClick && (now - lastClick) < cooldown * 1000) {
    const remaining = Math.ceil((cooldown * 1000 - (now - lastClick)) / 1000)
    return { allowed: false, remaining }
  }

  buttonRateLimits.set(key, now)

  // Cleanup old entries to prevent memory leak
  if (buttonRateLimits.size > 10000) {
    const cutoff = now - 60000 // 1 minute ago
    for (const [k, v] of buttonRateLimits.entries()) {
      if (v < cutoff) buttonRateLimits.delete(k)
    }
  }

  return { allowed: true }
}

// VC creation rate limiting
function checkVCCreateRateLimit(userId) {
  const now = Date.now()
  const lastCreate = vcCreateLimits.get(userId)

  if (lastCreate && (now - lastCreate) < VC_CREATE_RATE_LIMIT_SEC * 1000) {
    const remaining = Math.ceil((VC_CREATE_RATE_LIMIT_SEC * 1000 - (now - lastCreate)) / 1000)
    return { allowed: false, remaining }
  }

  vcCreateLimits.set(userId, now)

  // Cleanup old entries
  if (vcCreateLimits.size > 5000) {
    const cutoff = now - 120000 // 2 minutes ago
    for (const [k, v] of vcCreateLimits.entries()) {
      if (v < cutoff) vcCreateLimits.delete(k)
    }
  }

  return { allowed: true }
}

// Check if user has permission to use /setup command
function hasSetupPermission(member) {
  if (!member) return false
  if (member.permissions.has(PermissionFlagsBits.Administrator)) return true
  return member.roles.cache.some(role => ALLOWED_SETUP_ROLES.includes(role.name))
}

// Set channel permissions for LFG channel (read-only for members, prevent all posting)
async function setupLFGChannelPermissions(channel) {
  try {
    await channel.permissionOverwrites.edit(channel.guild.roles.everyone, {
      ViewChannel: true,
      ReadMessageHistory: true,
      AddReactions: true,
      UseExternalEmojis: true,
      UseApplicationCommands: false,
      SendMessages: false,
      SendMessagesInThreads: false,
      CreatePublicThreads: false,
      CreatePrivateThreads: false,
      SendTTSMessages: false,
      SendVoiceMessages: false,
      ManageMessages: false,
      ManageThreads: false,
      EmbedLinks: false,
      AttachFiles: false,
      MentionEveryone: false
    })
    console.log(`✅ Set LFG channel ${channel.name} to read-only (buttons only)`)
  } catch (e) {
    console.error('Failed to set LFG channel permissions:', e)
  }
}

// Count active LFG posts for a user
async function countUserActiveLFGs(userId) {
  if (!redis) return 0
  try {
    const keys = await redis.keys(`lfg:*`)
    let count = 0
    for (const key of keys) {
      if (!key.includes(':members') && !key.includes(':creator:') && !key.includes(':cooldown:') && !key.includes(':vc:')) {
        const creatorId = await redis.hget(key, 'creatorId')
        const fulfilled = await redis.hget(key, 'fulfilled')
        if (creatorId === userId && fulfilled !== '1') {
          count++
        }
      }
    }
    return count
  } catch (e) {
    console.error('Error counting user LFGs:', e)
    return 0
  }
}

// Count voice channels in category
async function countVoiceChannels(guild, categoryName) {
  try {
    const category = guild.channels.cache.find(c => c.name === categoryName && c.type === ChannelType.GuildCategory)
    if (!category) return 0
    return guild.channels.cache.filter(c => c.parentId === category.id && c.type === ChannelType.GuildVoice).size
  } catch (e) {
    console.error('Error counting voice channels:', e)
    return 0
  }
}

// Redis operation with retry logic
async function redisOperationWithRetry(operation, retries = MAX_REDIS_RETRIES) {
  for (let i = 0; i < retries; i++) {
    try {
      return await operation()
    } catch (e) {
      console.error(`Redis operation failed (attempt ${i + 1}/${retries}):`, e.message)
      if (i === retries - 1) throw e
      await new Promise(resolve => setTimeout(resolve, 100 * Math.pow(2, i)))
    }
  }
}

// Cleanup stale data periodically
setInterval(() => {
  const now = Date.now()
  const cutoff = now - DEFAULT_TTL * 1000

  for (const [k, v] of buttonRateLimits.entries()) {
    if (v < cutoff) buttonRateLimits.delete(k)
  }
  for (const [k, v] of vcCreateLimits.entries()) {
    if (v < cutoff) vcCreateLimits.delete(k)
  }

  console.log(`🧹 Cleanup: buttonRateLimits=${buttonRateLimits.size}, vcCreateLimits=${vcCreateLimits.size}, creatorToLFG=${creatorToLFG.size}`)
}, 300000) // Every 5 minutes

// ===== Utils =====
const containsExcl=t=>EXCLUSION_PATTERNS.some(rx=>rx.test(t||''))
const containsToxic=t=>TOXIC_PATTERNS.some(rx=>rx.test(t||''))
const containsInappropriateTitle=t=>TITLE_MODERATION_PATTERNS.some(rx=>rx.test(t||''))
const pendingRefresh=new Map()
const roleSelections=new Map()
async function scheduleRefresh(message,id,delay=300){ if(pendingRefresh.has(id)) return; pendingRefresh.set(id,true); setTimeout(async()=>{ pendingRefresh.delete(id); try{ if(redis) await refreshEmbedFromRedis(message,id) }catch(e){ console.error('Debounced refresh error:',e)} },delay) }

// ===== Discord client =====
const client=new Client({ intents:[GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] })
let healthServer=null
client.once(Events.ClientReady, async c=>{
  console.log(`✅ Logged in as ${c.user.tag}`)
  if(redis){ try{ await redis.connect(); console.log('✅ Redis connected') }catch(e){ console.error('Redis connect failed:',e)} }
  try{ await registerCommands(); console.log('✅ Commands registered') }catch(e){ console.error('Command registration failed:',e) }
  const port=Number(process.env.PORT||3000); healthServer=http.createServer((_,res)=>{res.writeHead(200); res.end('OK')}); healthServer.listen(port,()=>console.log(`🩺 Health server on :${port}`))
})

// ===== Command registration =====
async function registerCommands(){
  const appId=process.env.CLIENT_ID, guildId=(process.env.GUILD_ID||'').trim(), useGuild=!!guildId
  const setupCommand=new SlashCommandBuilder()
    .setName('setup').setDescription('Set up the LFG request button in this channel (Staff only)').setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
  const rest=new REST({version:'10'}).setToken(process.env.DISCORD_TOKEN)
  const commands=[setupCommand.toJSON()]
  if(useGuild) await rest.put(Routes.applicationGuildCommands(appId,guildId),{body:commands})
  else { await rest.put(Routes.applicationCommands(appId),{body:commands}); console.log('ℹ️ Global commands may take time to appear; set GUILD_ID for instant guild registration.') }
}

// ===== Helper Functions =====
function buildModal(loc,userId){
  const modal=new ModalBuilder()
    .setCustomId(`lfg_modal:${userId}`)
    .setTitle('Create LFG Post')
  const titleInput=new TextInputBuilder()
    .setCustomId('lfgTitle')
    .setLabel(T(loc,'lfgTitleLabel'))
    .setPlaceholder(T(loc,'lfgTitlePlaceholder'))
    .setStyle(TextInputStyle.Short)
    .setRequired(false)
    .setMaxLength(100)
  const needInput=new TextInputBuilder()
    .setCustomId('need')
    .setLabel(T(loc,'howManyPlayers'))
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMinLength(1)
    .setMaxLength(2)
  modal.addComponents(
    new ActionRowBuilder().addComponents(titleInput),
    new ActionRowBuilder().addComponents(needInput)
  )
  return modal
}

// ===== Slash commands =====
client.on(Events.InteractionCreate, async (interaction)=>{
  try{
    if(!interaction.isChatInputCommand()) return

    if(interaction.commandName==='setup'){
      if (!hasSetupPermission(interaction.member)) {
        return interaction.reply({
          flags: 64,
          content: '🚫 You do not have permission to use this command. Only staff members with proper roles can set up the LFG system.'
        })
      }

      if (interaction.channel) {
        await setupLFGChannelPermissions(interaction.channel)
      }

      const embed=new EmbedBuilder()
        .setColor(COLORS.embed)
        .setDescription(
          `# ⚡ Find Your Team: LFG System\n\n` +
          `Connect with teammates quickly using our comprehensive LFG system!\n` +
          `Create private voice channels, manage your team, and get started.`
        )

      if(HEADER_IMAGE_URL) embed.setImage(HEADER_IMAGE_URL)

      embed.addFields(
          {
            name: '📝 **Creating an LFG Post**',
            value:
              `**1. Click [Send LFG Request]** to start\n` +
              `**2. Select your language** for better communication\n` +
              `**3. Choose your preferences:**\n` +
              `   • Server/Region (multi-select available)\n` +
              `   • Category (type of activity)\n` +
              `   • Platform (PC, Console, Mobile, etc.)\n` +
              `   • Team size\n` +
              `**4. Use back buttons** to fix mistakes without restarting\n` +
              `**5. Your post appears in** <#${LFG_CHANNEL_ID}>`,
            inline: false
          },
          {
            name: '🎤 **Voice Channels (Auto-Created & Private)**',
            value:
              `**How to create:**\n` +
              `   • Click **[Create VC]** on your LFG post\n` +
              `   • Join the **➕ Join to Create** channel\n` +
              `   • VC is instantly created and you're moved to it\n\n` +
              `**Security features:**\n` +
              `   • Only LFG members can access the VC\n` +
              `   • Joining the LFG grants instant VC access\n` +
              `   • Leaving/kicked = auto-disconnect + access removed\n` +
              `   • VC stays active even after post closes`,
            inline: false
          },
          {
            name: '✏️ **Managing Your LFG Post**',
            value:
              `**Edit Button** - Update your post anytime:\n` +
              `   • Change title, server, platform, or team size\n` +
              `   • Works even if people already joined\n` +
              `   • Creators + Moderators can edit any post\n\n` +
              `**Kick Member Button** - Remove inactive players:\n` +
              `   • Select member from dropdown menu\n` +
              `   • They're removed from LFG + disconnected from VC\n` +
              `   • Only creator/moderators can kick\n\n` +
              `**End Button** - Close when done:\n` +
              `   • Marks post as complete\n` +
              `   • VC stays active for continued activity\n` +
              `   • Get notified when your LFG fills up`,
            inline: false
          },
          {
            name: '🔍 **Finding Teammates**',
            value:
              `**Click [Filter Posts]** to search by:\n` +
              `   • Server/Region\n` +
              `   • Category\n` +
              `   • Platform\n\n` +
              `**To join a post:**\n` +
              `   • Click **[Join]** on any LFG post\n` +
              `   • You'll gain instant VC access (if created)\n` +
              `   • Click **[Leave]** if you change your mind`,
            inline: false
          },
          {
            name: '💡 **Pro Tips**',
            value:
              `• Posts expire in 4 hours automatically\n` +
              `• Use custom titles to stand out\n` +
              `• Back buttons let you fix mistakes easily\n` +
              `• Moderators can help manage any post\n` +
              `• VCs stay active after post closes`,
            inline: false
          }
        )

      const sendButton=new ButtonBuilder()
        .setCustomId('lfg_start')
        .setLabel('📝 Send LFG Request')
        .setStyle(ButtonStyle.Primary)
      const filterButton=new ButtonBuilder()
        .setCustomId('lfg_filter')
        .setLabel('🟢 Filter Posts')
        .setStyle(ButtonStyle.Success)
      const row=new ActionRowBuilder().addComponents(sendButton,filterButton)

      await interaction.reply({embeds:[embed],components:[row]})
      await interaction.followUp({flags:64,content:I18N.en.setupSuccess})
      return
    }
  }catch(e){ console.error('Slash command error:',e); if(interaction.isRepliable()){ try{ await interaction.reply({flags:64,content:'Unexpected error. Please try again.'}) }catch{} } }
})

// ===== Buttons =====
client.on(Events.InteractionCreate, async (interaction)=>{
  try{
    if(!interaction.isButton()) return
    const msgId=interaction.message.id

    if(interaction.customId==='lfg_filter'){
      const filterRateCheck = checkButtonRateLimit(interaction.user.id, 'filter')
      if (!filterRateCheck.allowed) {
        return interaction.reply({flags:64,content:`⏳ Please wait ${filterRateCheck.remaining} seconds before filtering again.`})
      }

      const langs=[{label:'English',value:'en',emoji:'🇺🇸'}]
      const buttons=langs.map(l=>new ButtonBuilder()
        .setCustomId(`filter_lang:${l.value}`)
        .setLabel(l.label)
        .setEmoji(l.emoji)
        .setStyle(ButtonStyle.Secondary))
      const rows=[new ActionRowBuilder().addComponents(buttons)]
      return interaction.reply({flags:64,content:'🌐 **Select language to filter posts:**',components:rows})
    }

    if(interaction.customId.startsWith('filter_lang:')){
      const loc=interaction.customId.split(':')[1]
      roleSelections.set(`${interaction.user.id}:filterLoc`,loc)

      const filterCategories=[
        {id:'server',emoji:'🌍',label:'Server/Region'},
        {id:'category',emoji:'🎮',label:'Category'},
        {id:'platform',emoji:'🎯',label:'Platform'}
      ]

      const buttons=filterCategories.map(cat=>new ButtonBuilder()
        .setCustomId(`filter_category:${loc}:${cat.id}`)
        .setLabel(cat.label)
        .setEmoji(cat.emoji)
        .setStyle(ButtonStyle.Secondary))

      const closeBtn=new ButtonBuilder()
        .setCustomId('filter_close')
        .setLabel('Close')
        .setEmoji('❌')
        .setStyle(ButtonStyle.Danger)

      const rows=[
        new ActionRowBuilder().addComponents(buttons),
        new ActionRowBuilder().addComponents(closeBtn)
      ]

      return interaction.update({
        content:`🔍 **Filtering posts - Choose filter type:**`,
        components:rows
      })
    }

    if(interaction.customId==='filter_close'){
      return interaction.update({
        content:'✅ Filter menu closed. Click **🟢 Filter Posts** again to search for teammates!',
        components:[]
      })
    }

    if(interaction.customId.startsWith('filter_category:')){
      const parts=interaction.customId.split(':')
      const loc=parts[1]
      const category=parts[2]

      let options=[]
      let content=''
      let customIdPrefix=''

      if(category==='server'){
        content='🌍 **Select Server/Region:**'
        customIdPrefix='filter_select_server'
        options=config.servers.map(s=>({label:s.name,value:s.value}))
      } else if(category==='category'){
        content='🎮 **Select Category:**'
        customIdPrefix='filter_select_category'
        options=config.categories.map(m=>({label:m.name,value:m.value}))
      } else if(category==='platform'){
        content='🎯 **Select Platform:**'
        customIdPrefix='filter_select_platform'
        options=config.platforms.map(p=>({label:p.name,value:p.value}))
      }

      options.unshift({label:'Any',value:'any'})

      const selectMenu=new StringSelectMenuBuilder()
        .setCustomId(`${customIdPrefix}:${loc}`)
        .setPlaceholder('Choose an option...')
        .addOptions(options.slice(0,25))

      const backBtn=new ButtonBuilder()
        .setCustomId(`filter_lang:${loc}`)
        .setLabel('◀️ Back')
        .setStyle(ButtonStyle.Secondary)

      const rows=[
        new ActionRowBuilder().addComponents(selectMenu),
        new ActionRowBuilder().addComponents(backBtn)
      ]

      return interaction.update({content,components:rows})
    }

    if(interaction.customId==='lfg_start'){
      const langs=[{label:'English',value:'en',emoji:'🇺🇸'}]
      const buttons=langs.map(l=>new ButtonBuilder().setCustomId(`lfg_lang:${l.value}`).setLabel(l.label).setEmoji(l.emoji).setStyle(ButtonStyle.Secondary))
      const rows=[new ActionRowBuilder().addComponents(buttons)]
      return interaction.reply({flags:64,content:I18N.en.selectLanguage,components:rows})
    }

    if(interaction.customId.startsWith('lfg_lang:')){
      const loc=interaction.customId.split(':')[1]
      roleSelections.set(`${interaction.user.id}:servers`,'')
      roleSelections.set(`${interaction.user.id}:loc`,loc)

      const servers=(roleSelections.get(`${interaction.user.id}:servers`)||'').split('|').filter(Boolean)
      const buttons=config.servers.map(s=>new ButtonBuilder()
        .setCustomId(`lfg_server_toggle:${loc}:${s.value}`)
        .setLabel(s.name)
        .setStyle(servers.includes(s.value)?ButtonStyle.Primary:ButtonStyle.Secondary))

      const backBtn=new ButtonBuilder()
        .setCustomId('lfg_back_to_language')
        .setLabel('◀️ Back')
        .setStyle(ButtonStyle.Secondary)
      const continueBtn=new ButtonBuilder()
        .setCustomId(`lfg_server_continue:${loc}`)
        .setLabel('Next')
        .setStyle(ButtonStyle.Success)

      const rows=[]
      for(let i=0;i<buttons.length;i+=5){
        rows.push(new ActionRowBuilder().addComponents(buttons.slice(i,i+5)))
      }
      rows.push(new ActionRowBuilder().addComponents(backBtn,continueBtn))

      return interaction.update({content:T(loc,'selectServer'),components:rows})
    }

    if(interaction.customId.startsWith('lfg_server_toggle:')){
      const parts=interaction.customId.split(':')
      const loc=parts[1]
      const server=parts[2]

      const key=`${interaction.user.id}:servers`
      const current=(roleSelections.get(key)||'').split('|').filter(Boolean)
      const index=current.indexOf(server)
      if(index>-1) current.splice(index,1)
      else current.push(server)
      roleSelections.set(key,current.join('|'))

      const buttons=config.servers.map(s=>new ButtonBuilder()
        .setCustomId(`lfg_server_toggle:${loc}:${s.value}`)
        .setLabel(s.name)
        .setStyle(current.includes(s.value)?ButtonStyle.Primary:ButtonStyle.Secondary))

      const backBtn=new ButtonBuilder()
        .setCustomId('lfg_back_to_language')
        .setLabel('◀️ Back')
        .setStyle(ButtonStyle.Secondary)
      const continueBtn=new ButtonBuilder()
        .setCustomId(`lfg_server_continue:${loc}`)
        .setLabel('Next')
        .setStyle(ButtonStyle.Success)

      const rows=[]
      for(let i=0;i<buttons.length;i+=5){
        rows.push(new ActionRowBuilder().addComponents(buttons.slice(i,i+5)))
      }
      rows.push(new ActionRowBuilder().addComponents(backBtn,continueBtn))

      return interaction.update({content:T(loc,'selectServer'),components:rows})
    }

    if(interaction.customId.startsWith('lfg_server_continue:')){
      const loc=interaction.customId.split(':')[1]
      const servers=roleSelections.get(`${interaction.user.id}:servers`)||''
      if(!servers) return interaction.reply({flags:64,content:'Please select at least one server.'})

      const selectedCategory=roleSelections.get(`${interaction.user.id}:category`)||''
      const buttons=config.categories.map(m=>new ButtonBuilder()
        .setCustomId(`lfg_category_select:${loc}:${servers}:${m.value}`)
        .setLabel(m.name)
        .setStyle(selectedCategory===m.value?ButtonStyle.Primary:ButtonStyle.Secondary))
      const backBtn=new ButtonBuilder()
        .setCustomId(`lfg_back_to_server:${loc}`)
        .setLabel('◀️ Back')
        .setStyle(ButtonStyle.Secondary)
      const rows=[
        new ActionRowBuilder().addComponents(buttons),
        new ActionRowBuilder().addComponents(backBtn)
      ]
      return interaction.update({content:T(loc,'selectCategory'),components:rows})
    }

    if(interaction.customId.startsWith('quick_join:')){
      const targetMsgId=interaction.customId.split(':')[1]

      const rateCheck = checkButtonRateLimit(interaction.user.id, 'join')
      if (!rateCheck.allowed) {
        return interaction.reply({flags:64,content:`⏳ Please wait ${rateCheck.remaining} seconds before joining another LFG.`})
      }

      if(!redis) return interaction.reply({flags:64,content:'LFG data unavailable.'})

      const lfgChannel=await interaction.client.channels.fetch(LFG_CHANNEL_ID).catch(()=>null)
      if(!lfgChannel) return interaction.reply({flags:64,content:'❌ LFG channel not found.'})
      const lfgMessage=await lfgChannel.messages.fetch(targetMsgId).catch(()=>null)
      if(!lfgMessage) return interaction.reply({flags:64,content:'❌ LFG post not found. It may have been deleted.'})

      const [needLeftRaw,codeRaw]=await redis.lfgJoin(kHash(targetMsgId),kSet(targetMsgId),interaction.user.id)
      const needLeft=Number(needLeftRaw||0), code=Number(codeRaw||0)
      const loc=(await redis.hget(kHash(targetMsgId),'loc'))||'en'
      if(code===0) return interaction.reply({flags:64,content:I18N[loc]?.alreadyJoined||I18N.en.alreadyJoined})
      if(code<0)   return interaction.reply({flags:64,content:I18N[loc]?.lfgFull||I18N.en.lfgFull})
      await redis.expire(kHash(targetMsgId),DEFAULT_TTL); await redis.expire(kSet(targetMsgId),DEFAULT_TTL)
      await scheduleRefresh(lfgMessage,targetMsgId)

      const vcId=await redis.hget(kHash(targetMsgId),'vcId')
      if(vcId){
        const vc=await interaction.guild.channels.fetch(vcId).catch(()=>null)
        if(vc){
          await vc.permissionOverwrites.edit(interaction.user.id,{
            ViewChannel:true,
            Connect:true,
            Speak:true,
            UseVAD:true
          }).catch(e=>console.error('Failed to add VC permissions:',e))
        }
      }

      if(needLeft<=0){
        const creatorId=await redis.hget(kHash(targetMsgId),'creatorId')
        if(creatorId && creatorId !== interaction.user.id){
          try{
            await lfgChannel.send({content:`<@${creatorId}> 🎉 Your LFG post is now full! You can edit or end it anytime.`}).then(msg => {
              setTimeout(() => msg.delete().catch(()=>{}), 10000)
            })
          }catch(e){
            console.error('Failed to notify creator:',e)
          }
        }
      }

      return interaction.reply({flags:64,content:(I18N[loc]?.joinedOk||I18N.en.joinedOk)+`\n[View LFG Post](${lfgMessage.url})`})
    }

    if(interaction.customId==='lfg_join'){
      const rateCheck = checkButtonRateLimit(interaction.user.id, 'join')
      if (!rateCheck.allowed) {
        return interaction.reply({flags:64,content:`⏳ Please wait ${rateCheck.remaining} seconds before joining another LFG.`})
      }

      if(!redis) return interaction.reply({flags:64,content:'LFG data unavailable.'})
      const [needLeftRaw,codeRaw]=await redis.lfgJoin(kHash(msgId),kSet(msgId),interaction.user.id)
      const needLeft=Number(needLeftRaw||0), code=Number(codeRaw||0)
      const loc=(await redis.hget(kHash(msgId),'loc'))||'en'
      if(code===0) return interaction.reply({flags:64,content:I18N[loc]?.alreadyJoined||I18N.en.alreadyJoined})
      if(code<0)   return interaction.reply({flags:64,content:I18N[loc]?.lfgFull||I18N.en.lfgFull})
      await redis.expire(kHash(msgId),DEFAULT_TTL); await redis.expire(kSet(msgId),DEFAULT_TTL)
      await scheduleRefresh(interaction.message,msgId)

      const vcId=await redis.hget(kHash(msgId),'vcId')
      if(vcId){
        const vc=await interaction.guild.channels.fetch(vcId).catch(()=>null)
        if(vc){
          await vc.permissionOverwrites.edit(interaction.user.id,{
            ViewChannel:true,
            Connect:true,
            Speak:true,
            UseVAD:true
          }).catch(e=>console.error('Failed to add VC permissions:',e))
        }
      }

      if(needLeft<=0){
        const creatorId=await redis.hget(kHash(msgId),'creatorId')
        if(creatorId && creatorId !== interaction.user.id){
          try{
            await interaction.channel.send({content:`<@${creatorId}> 🎉 Your LFG post is now full! You can edit or end it anytime.`}).then(msg => {
              setTimeout(() => msg.delete().catch(()=>{}), 10000)
            })
          }catch(e){
            console.error('Failed to notify creator:',e)
          }
        }
      }

      return interaction.reply({flags:64,content:I18N[loc]?.joinedOk||I18N.en.joinedOk})
    }

    if(interaction.customId==='lfg_leave'){
      const rateCheck = checkButtonRateLimit(interaction.user.id, 'leave')
      if (!rateCheck.allowed) {
        return interaction.reply({flags:64,content:`⏳ Please wait ${rateCheck.remaining} seconds before leaving another LFG.`})
      }

      if(!redis) return interaction.reply({flags:64,content:'LFG data unavailable.'})
      const [needLeftRaw,codeRaw]=await redis.lfgLeave(kHash(msgId),kSet(msgId),interaction.user.id)
      const needLeft=Number(needLeftRaw||0), code=Number(codeRaw||0)
      const loc=(await redis.hget(kHash(msgId),'loc'))||'en'
      if(code===0) return interaction.reply({flags:64,content:I18N[loc]?.notInGroup||I18N.en.notInGroup})
      if(code===-3) return interaction.reply({flags:64,content:'The creator cannot leave their own LFG. Use the End button instead.'})
      await redis.expire(kHash(msgId),DEFAULT_TTL); await redis.expire(kSet(msgId),DEFAULT_TTL)
      await scheduleRefresh(interaction.message,msgId)

      const vcId=await redis.hget(kHash(msgId),'vcId')
      if(vcId){
        const vc=await interaction.guild.channels.fetch(vcId).catch(()=>null)
        if(vc){
          await vc.permissionOverwrites.delete(interaction.user.id).catch(e=>console.error('Failed to remove VC permissions:',e))
          const member=await interaction.guild.members.fetch(interaction.user.id).catch(()=>null)
          if(member && member.voice.channelId===vcId){
            await member.voice.disconnect('Left the LFG group').catch(e=>console.error('Failed to disconnect user:',e))
          }
        }
      }

      return interaction.reply({flags:64,content:I18N[loc]?.leftGroup||I18N.en.leftGroup})
    }

    if(interaction.customId==='lfg_create_vc'){
      const vcRateCheck = checkVCCreateRateLimit(interaction.user.id)
      if (!vcRateCheck.allowed) {
        return interaction.reply({flags:64,content:`⏳ Please wait ${vcRateCheck.remaining} seconds before creating another voice channel.`})
      }

      const vcCount = await countVoiceChannels(interaction.guild, VC_CATEGORY_NAME)
      if (vcCount >= MAX_VC_CHANNELS_PER_GUILD) {
        return interaction.reply({flags:64,content:`⚠️ Maximum voice channel limit reached (${MAX_VC_CHANNELS_PER_GUILD}). Please wait for some channels to clear up or contact a moderator.`})
      }

      if(!redis) return interaction.reply({flags:64,content:'LFG data unavailable.'})
      const f=await redis.hgetall(kHash(msgId))
      const loc=f.loc||'en'
      if(interaction.user.id!==f.creatorId) return interaction.reply({flags:64,content:I18N[loc]?.onlyCreatorVC||I18N.en.onlyCreatorVC})
      if(f.vcId) return interaction.reply({flags:64,content:I18N[loc]?.vcAlreadyExists||I18N.en.vcAlreadyExists})

      let category=interaction.guild.channels.cache.find(c=>c.type===ChannelType.GuildCategory && c.name===VC_CATEGORY_NAME)
      if(!category) category=await interaction.guild.channels.create({name:VC_CATEGORY_NAME,type:ChannelType.GuildCategory})

      let hubChannel=interaction.guild.channels.cache.find(c=>c.type===ChannelType.GuildVoice && c.name===VC_HUB_CHANNEL_NAME)
      if(!hubChannel){
        hubChannel=await interaction.guild.channels.create({
          name:VC_HUB_CHANNEL_NAME,
          type:ChannelType.GuildVoice,
          parent:category.id,
          userLimit:99,
          permissionOverwrites:[
            {id:interaction.guild.id,allow:[PermissionFlagsBits.Connect,PermissionFlagsBits.Speak,PermissionFlagsBits.UseVAD]}
          ]
        })
      }

      return interaction.reply({flags:64,content:`🎤 **Ready to create your voice channel?**\n\n👉 Join <#${hubChannel.id}> now!\n✨ Your channel will be created automatically\n📝 It will use your LFG title as the channel name\n\n**Note:** Once you join, you'll be moved to your new channel instantly.`})
    }

    if(interaction.customId==='lfg_edit'){
      if(!redis) return interaction.reply({flags:64,content:'LFG data unavailable.'})
      const f=await redis.hgetall(kHash(msgId))
      const loc=f.loc||'en'

      const isCreator = interaction.user.id === f.creatorId
      const isMod = interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages) ||
                    interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) ||
                    interaction.member.roles.cache.some(role => ALLOWED_SETUP_ROLES.includes(role.name))

      if(!isCreator && !isMod) {
        return interaction.reply({flags:64,content:'❌ Only the creator or server moderators can edit this LFG post.'})
      }

      if(f.fulfilled==='1') return interaction.reply({flags:64,content:'❌ Cannot edit a closed LFG post.'})

      const members=await redis.smembers(kSet(msgId))
      const memberCount=members.length

      const modal=new ModalBuilder()
        .setCustomId(`lfg_edit_modal:${msgId}`)
        .setTitle('✏️ Edit Your LFG Post')

      const titleInput=new TextInputBuilder()
        .setCustomId('lfgTitle')
        .setLabel('Custom Title (Optional)')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('e.g., "Chill Session"')
        .setRequired(false)
        .setValue(f.lfgTitle||'')
        .setMaxLength(100)

      const needInput=new TextInputBuilder()
        .setCustomId('need')
        .setLabel(`How many more players? (Current: ${memberCount}/${Number(f.need||0)+1})`)
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('1-10')
        .setRequired(true)
        .setValue(f.need||'')
        .setMaxLength(2)

      const serverInput=new TextInputBuilder()
        .setCustomId('server')
        .setLabel('Server(s) - separate multiple with |')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('e.g., NA East|NA West')
        .setRequired(true)
        .setValue(f.server||'')
        .setMaxLength(200)

      modal.addComponents(
        new ActionRowBuilder().addComponents(titleInput),
        new ActionRowBuilder().addComponents(needInput),
        new ActionRowBuilder().addComponents(serverInput)
      )

      return interaction.showModal(modal)
    }

    if(interaction.customId==='lfg_end'){
      if(!redis) return interaction.reply({flags:64,content:'LFG data unavailable.'})
      const creatorId=await redis.hget(kHash(msgId),'creatorId')
      const loc=(await redis.hget(kHash(msgId),'loc'))||'en'
      const canEnd=(interaction.user.id===creatorId)||interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)
      if(!canEnd) return interaction.reply({flags:64,content:I18N[loc]?.onlyCreatorOrMod||I18N.en.onlyCreatorOrMod})
      await redis.hset(kHash(msgId),'fulfilled',1)
      await markFulfilledFromRedis(interaction.message)
      creatorToLFG.delete(creatorId)
      return interaction.reply({flags:64,content:`✅ **LFG post ended!**\n\n🎉 Your team is complete\n🎤 Your voice channel will remain active\n📝 Create a new post anytime with **[Send LFG Request]**`})
    }

    if(interaction.customId==='lfg_kick'){
      if(!redis) return interaction.reply({flags:64,content:'LFG data unavailable.'})
      const creatorId=await redis.hget(kHash(msgId),'creatorId')
      const loc=(await redis.hget(kHash(msgId),'loc'))||'en'

      const isCreator = interaction.user.id === creatorId
      const isMod = interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages) ||
                    interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) ||
                    interaction.member.roles.cache.some(role => ALLOWED_SETUP_ROLES.includes(role.name))

      if(!isCreator && !isMod) {
        return interaction.reply({flags:64,content:'❌ Only the creator or server moderators can kick members.'})
      }

      const allMembers=await redis.smembers(kSet(msgId))
      const kickableMembers=allMembers.filter(id=>id!==creatorId)

      if(kickableMembers.length===0){
        return interaction.reply({flags:64,content:'❌ No members to kick. Only the creator is in this LFG.'})
      }

      const options=[]
      for(const memberId of kickableMembers){
        try{
          const member=await interaction.guild.members.fetch(memberId).catch(()=>null)
          if(member){
            options.push({
              label:member.user.username,
              description:`${member.user.tag}`,
              value:memberId
            })
          }
        }catch(e){
          console.error('Failed to fetch member:',e)
        }
      }

      if(options.length===0){
        return interaction.reply({flags:64,content:'❌ No valid members found to kick.'})
      }

      const selectMenu=new StringSelectMenuBuilder()
        .setCustomId(`lfg_kick_select:${msgId}`)
        .setPlaceholder('Select a member to kick')
        .addOptions(options.slice(0,25))

      const row=new ActionRowBuilder().addComponents(selectMenu)
      return interaction.reply({flags:64,content:'👢 **Select a member to remove from this LFG:**',components:[row]})
    }

    if(interaction.customId==='lfg_back_to_language'){
      const langs=[{label:'English',value:'en',emoji:'🇺🇸'}]
      const buttons=langs.map(l=>new ButtonBuilder().setCustomId(`lfg_lang:${l.value}`).setLabel(l.label).setEmoji(l.emoji).setStyle(ButtonStyle.Secondary))
      const rows=[new ActionRowBuilder().addComponents(buttons)]
      return interaction.update({content:I18N.en.selectLanguage,components:rows})
    }

    if(interaction.customId.startsWith('lfg_back_to_server:')){
      const loc=interaction.customId.split(':')[1]
      const servers=(roleSelections.get(`${interaction.user.id}:servers`)||'').split('|').filter(Boolean)
      const buttons=config.servers.map(s=>new ButtonBuilder()
        .setCustomId(`lfg_server_toggle:${loc}:${s.value}`)
        .setLabel(s.name)
        .setStyle(servers.includes(s.value)?ButtonStyle.Primary:ButtonStyle.Secondary))

      const backBtn=new ButtonBuilder()
        .setCustomId('lfg_back_to_language')
        .setLabel('◀️ Back')
        .setStyle(ButtonStyle.Secondary)
      const continueBtn=new ButtonBuilder()
        .setCustomId(`lfg_server_continue:${loc}`)
        .setLabel('Next')
        .setStyle(ButtonStyle.Success)

      const rows=[]
      for(let i=0;i<buttons.length;i+=5){
        rows.push(new ActionRowBuilder().addComponents(buttons.slice(i,i+5)))
      }
      rows.push(new ActionRowBuilder().addComponents(backBtn,continueBtn))

      return interaction.update({content:T(loc,'selectServer'),components:rows})
    }

    if(interaction.customId.startsWith('lfg_back_to_category:')){
      const parts=interaction.customId.split(':')
      const loc=parts[1]
      const servers=parts.slice(2).join(':')
      const selectedCategory=roleSelections.get(`${interaction.user.id}:category`)||''
      const buttons=config.categories.map(m=>new ButtonBuilder()
        .setCustomId(`lfg_category_select:${loc}:${servers}:${m.value}`)
        .setLabel(m.name)
        .setStyle(selectedCategory===m.value?ButtonStyle.Primary:ButtonStyle.Secondary))
      const backBtn=new ButtonBuilder()
        .setCustomId(`lfg_back_to_server:${loc}`)
        .setLabel('◀️ Back')
        .setStyle(ButtonStyle.Secondary)
      const rows=[
        new ActionRowBuilder().addComponents(buttons),
        new ActionRowBuilder().addComponents(backBtn)
      ]
      return interaction.update({content:T(loc,'selectCategory'),components:rows})
    }

    if(interaction.customId.startsWith('lfg_back_to_platform:')){
      const parts=interaction.customId.split(':')
      const loc=parts[1]
      const servers=parts.slice(2,parts.length-1).join(':')
      const category=parts[parts.length-1]
      const selectedPlatform=roleSelections.get(`${interaction.user.id}:platform`)||''
      const buttons=config.platforms.map(p=>new ButtonBuilder()
        .setCustomId(`lfg_platform_select:${loc}:${servers}:${category}:${p.value}`)
        .setLabel(p.name)
        .setStyle(selectedPlatform===p.value?ButtonStyle.Primary:ButtonStyle.Secondary))
      const backBtn=new ButtonBuilder()
        .setCustomId(`lfg_back_to_category:${loc}:${servers}`)
        .setLabel('◀️ Back')
        .setStyle(ButtonStyle.Secondary)
      const rows=[
        new ActionRowBuilder().addComponents(buttons),
        new ActionRowBuilder().addComponents(backBtn)
      ]
      return interaction.update({content:T(loc,'selectPlatform'),components:rows})
    }

    if(interaction.customId.startsWith('lfg_category_select:')){
      const parts=interaction.customId.split(':')
      const loc=parts[1]
      const category=parts[parts.length-1]
      const servers=parts.slice(2,parts.length-1).join(':')

      roleSelections.set(`${interaction.user.id}:category`,category)

      const selectedPlatform=roleSelections.get(`${interaction.user.id}:platform`)||''
      const buttons=config.platforms.map(p=>new ButtonBuilder()
        .setCustomId(`lfg_platform_select:${loc}:${servers}:${category}:${p.value}`)
        .setLabel(p.name)
        .setStyle(selectedPlatform===p.value?ButtonStyle.Primary:ButtonStyle.Secondary))
      const backBtn=new ButtonBuilder()
        .setCustomId(`lfg_back_to_category:${loc}:${servers}`)
        .setLabel('◀️ Back')
        .setStyle(ButtonStyle.Secondary)
      const rows=[
        new ActionRowBuilder().addComponents(buttons),
        new ActionRowBuilder().addComponents(backBtn)
      ]
      return interaction.update({content:T(loc,'selectPlatform'),components:rows})
    }

    if(interaction.customId.startsWith('lfg_platform_select:')){
      const parts=interaction.customId.split(':')
      const loc=parts[1]
      const platform=parts[parts.length-1]
      const category=parts[parts.length-2]
      const servers=parts.slice(2,parts.length-2).join(':')

      roleSelections.set(`${interaction.user.id}:platform`,platform)
      roleSelections.set(`${interaction.user.id}:modalData`,JSON.stringify({loc,servers,category,platform}))

      const modal=buildModal(loc,interaction.user.id)
      return interaction.showModal(modal)
    }
  }catch(e){ console.error('Button error:',e); if(interaction.isRepliable()){ try{ await interaction.reply({flags:64,content:'Unexpected error. Please try again.'}) }catch{} } }
})

// ===== Filter Select Menus =====
client.on(Events.InteractionCreate, async (interaction)=>{
  try{
    if(!interaction.isStringSelectMenu()) return
    if(!redis) return

    if(interaction.customId.startsWith('filter_select_')){
      const parts=interaction.customId.split(':')
      const filterType=parts[0].replace('filter_select_','')
      const loc=parts[1]
      const value=interaction.values[0]

      if(!roleSelections.has(`${interaction.user.id}:filters`)){
        roleSelections.set(`${interaction.user.id}:filters`,{})
      }
      const filters=roleSelections.get(`${interaction.user.id}:filters`)
      filters[filterType]=value==='any'?null:value
      roleSelections.set(`${interaction.user.id}:filters`,filters)

      const lfgChannel=await interaction.client.channels.fetch(LFG_CHANNEL_ID).catch(()=>null)
      if(!lfgChannel) return interaction.update({content:'❌ LFG channel not found.'})

      const messages=await lfgChannel.messages.fetch({limit:100})
      const matchingPosts=[]

      for(const [,msg] of messages){
        if(!msg.embeds[0] || !msg.embeds[0].title?.includes('LFG')) continue

        const f=await redis.hgetall(kHash(msg.id))
        if(!f || !f.creatorId || f.fulfilled==='1') continue

        if(f.loc!==loc) continue

        let matches=true
        if(filters.server && !f.server.includes(filters.server)) matches=false
        if(filters.category && f.category!==filters.category) matches=false
        if(filters.platform && f.platform!==filters.platform) matches=false

        if(matches){
          const members=await redis.smembers(kSet(msg.id))
          const totalSlots=Number(f.need||0)+1
          const filledSlots=members.length
          const slotsLeft=totalSlots-filledSlots

          let statusEmoji='🟢'
          if(slotsLeft<=0) statusEmoji='🔴'
          else if(slotsLeft<=2) statusEmoji='🟡'

          const vcId=f.vcId
          let vcExists=false
          if(vcId){
            const vc=await interaction.guild.channels.fetch(vcId).catch(()=>null)
            vcExists=!!vc
          }

          matchingPosts.push({
            id:msg.id,
            url:msg.url,
            creator:f.creatorId,
            server:f.server,
            category:f.category,
            platform:f.platform,
            need:f.need,
            title:f.lfgTitle,
            timestamp:f.createdTs,
            filledSlots,
            totalSlots,
            statusEmoji,
            vcExists
          })
        }
      }

      const filterDesc=[]
      if(filters.server) filterDesc.push(`🌍 Server: ${filters.server}`)
      if(filters.category) filterDesc.push(`🎮 Category: ${filters.category}`)
      if(filters.platform) filterDesc.push(`🎯 Platform: ${filters.platform}`)

      const timeAgo=(timestamp)=>{
        const now=Math.floor(Date.now()/1000)
        const diff=now-Number(timestamp||now)
        if(diff<60) return 'just now'
        if(diff<3600) return `${Math.floor(diff/60)}m ago`
        if(diff<86400) return `${Math.floor(diff/3600)}h ago`
        return `${Math.floor(diff/86400)}d ago`
      }

      const resultEmbed=new EmbedBuilder()
        .setColor(COLORS.embed)
        .setTitle(`🔍 Filter Results`)
        .setDescription(
          `**Active Filters:**\n${filterDesc.length?filterDesc.join('\n'):'None (showing all posts)'}\n\n` +
          `**Found ${matchingPosts.length} matching LFG post(s):**\n\n` +
          (matchingPosts.length>0?
            matchingPosts.slice(0,5).map((p,i)=>{
              const title=p.title||`${p.server.split('|')[0]} (${p.platform}) - ${p.category}`
              const vcStatus=p.vcExists?'🎤 ✅':'🎤 ❌'
              return `**${i+1}.** ${p.statusEmoji} ${title}\n` +
                     `   👤 <@${p.creator}> • 📊 [${p.filledSlots}/${p.totalSlots} Slots] • ${vcStatus}\n` +
                     `   🕒 ${timeAgo(p.timestamp)} • [View Post](${p.url})`
            }).join('\n\n')+
            (matchingPosts.length>5?`\n\n_Showing first 5 of ${matchingPosts.length} results_`:'')
            :'No posts match your filters. Try adjusting your criteria!')
        )

      const components=[]
      if(matchingPosts.length>0){
        const quickJoinButtons=matchingPosts.slice(0,5).map((p,i)=>
          new ButtonBuilder()
            .setCustomId(`quick_join:${p.id}`)
            .setLabel(`Quick Join #${i+1}`)
            .setEmoji(p.statusEmoji)
            .setStyle(p.statusEmoji==='🔴'?ButtonStyle.Danger:p.statusEmoji==='🟡'?ButtonStyle.Primary:ButtonStyle.Success)
        )
        for(let i=0;i<quickJoinButtons.length;i+=5){
          components.push(new ActionRowBuilder().addComponents(quickJoinButtons.slice(i,i+5)))
        }
      }

      const clearButton=new ButtonBuilder()
        .setCustomId('filter_clear')
        .setLabel('Clear Filters')
        .setStyle(ButtonStyle.Secondary)
      const backButton=new ButtonBuilder()
        .setCustomId(`filter_lang:${loc}`)
        .setLabel('◀️ Back to Filters')
        .setStyle(ButtonStyle.Secondary)
      components.push(new ActionRowBuilder().addComponents(backButton,clearButton))

      return interaction.update({content:null,embeds:[resultEmbed],components})
    }

    if(interaction.customId==='filter_clear'){
      roleSelections.delete(`${interaction.user.id}:filters`)
      return interaction.update({
        content:'✅ Filters cleared! Click **🟢 Filter Posts** again to start a new search.',
        embeds:[],
        components:[]
      })
    }

    if(interaction.customId.startsWith('lfg_kick_select:')){
      const msgId=interaction.customId.split(':')[1]
      const kickedUserId=interaction.values[0]

      const f=await redis.hgetall(kHash(msgId))
      const loc=f.loc||'en'

      const isCreator = interaction.user.id === f.creatorId
      const isMod = interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages) ||
                    interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) ||
                    interaction.member.roles.cache.some(role => ALLOWED_SETUP_ROLES.includes(role.name))

      if(!isCreator && !isMod) {
        return interaction.update({content:'❌ Only the creator or server moderators can kick members.',components:[]})
      }

      await redis.srem(kSet(msgId),kickedUserId)

      const vcId=f.vcId
      if(vcId){
        const vc=await interaction.guild.channels.fetch(vcId).catch(()=>null)
        if(vc){
          await vc.permissionOverwrites.delete(kickedUserId).catch(e=>console.error('Failed to remove VC permissions:',e))
          const kickedMember=await interaction.guild.members.fetch(kickedUserId).catch(()=>null)
          if(kickedMember && kickedMember.voice.channelId===vcId){
            await kickedMember.voice.disconnect('Kicked from LFG group').catch(e=>console.error('Failed to disconnect user:',e))
          }
        }
      }

      const lfgChannel=await interaction.client.channels.fetch(LFG_CHANNEL_ID).catch(()=>null)
      if(lfgChannel){
        const lfgMessage=await lfgChannel.messages.fetch(msgId).catch(()=>null)
        if(lfgMessage) await refreshEmbedFromRedis(lfgMessage,msgId)
      }

      const kickedMember=await interaction.guild.members.fetch(kickedUserId).catch(()=>null)
      const kickedName=kickedMember ? kickedMember.user.tag : kickedUserId

      return interaction.update({
        content:`✅ Successfully removed **${kickedName}** from the LFG group.\n${vcId ? '🎤 They have been disconnected from the voice channel and lost access.' : ''}`,
        components:[]
      })
    }
  }catch(e){ console.error('Filter error:',e) }
})

// ===== Modal Submission =====
client.on(Events.InteractionCreate, async (interaction)=>{
  try{
    if(!interaction.isModalSubmit()) return

    if(interaction.customId.startsWith('lfg_edit_modal:')){
      if(!redis) return interaction.reply({flags:64,content:'⚠️ Redis is not configured.'})

      const msgId=interaction.customId.split(':')[1]
      const f=await redis.hgetall(kHash(msgId))

      if(interaction.user.id!==f.creatorId) return interaction.reply({flags:64,content:'❌ Only the creator can edit this post.'})

      const lfgTitle=interaction.fields.getTextInputValue('lfgTitle')||''
      const needStr=interaction.fields.getTextInputValue('need')
      const server=interaction.fields.getTextInputValue('server')

      const need=parseInt(needStr)
      if(isNaN(need) || need<1 || need>10) return interaction.reply({flags:64,content:'❌ Need must be between 1 and 10.'})

      if(lfgTitle && containsInappropriateTitle(lfgTitle)){
        return interaction.reply({flags:64,content:'🚫 Your LFG title contains inappropriate content. Please choose a different title and try again.'})
      }

      const members=await redis.smembers(kSet(msgId))
      const memberCount=members.length

      if(need < memberCount - 1) {
        return interaction.reply({flags:64,content:`❌ Cannot set "Need" to ${need} because you already have ${memberCount} member(s). Minimum need: ${memberCount - 1}`})
      }

      await redis.hset(kHash(msgId), {
        lfgTitle,
        need: String(need),
        server
      })

      let vcUpdated = false
      if(f.vcId){
        const vc=await interaction.guild.channels.fetch(f.vcId).catch(()=>null)
        if(vc){
          const servers=server.split('|')[0]
          const vcName=lfgTitle || `${servers} (${f.platform}) - ${f.category}`
          await vc.setName(vcName).catch(e=>console.error('Failed to update VC name:',e))
          vcUpdated = true
        } else {
          await redis.hset(kHash(msgId), 'vcId', '')
        }
      }

      await refreshEmbedFromRedis(interaction.message, msgId)

      return interaction.reply({flags:64,content:`✏️ **LFG post updated!**\n\n✨ Your changes have been saved\n👥 Current members: ${memberCount}/${need + 1}\n${vcUpdated ? '🎤 Voice channel name updated' : ''}\n\n💡 You can edit again anytime before ending the post`})
    }

    if(interaction.customId.startsWith('lfg_modal:')){
      if(!redis) return interaction.reply({flags:64,content:'⚠️ Redis is not configured.'})

      const userId=interaction.customId.split(':')[1]
      const modalDataStr=roleSelections.get(`${userId}:modalData`)
      if(!modalDataStr) return interaction.reply({flags:64,content:'Session expired. Please start over.'})

      const {loc,servers,category,platform}=JSON.parse(modalDataStr)

      roleSelections.delete(`${userId}:modalData`)

      const needStr=interaction.fields.getTextInputValue('need')
      const need=parseInt(needStr)
      const lfgTitle=interaction.fields.getTextInputValue('lfgTitle')||''

      if(isNaN(need) || need<1 || need>10) return interaction.reply({flags:64,content:'Need must be between 1 and 10.'})

      if(lfgTitle && containsInappropriateTitle(lfgTitle)){
        return interaction.reply({flags:64,content:'🚫 Your LFG title contains inappropriate content. Please choose a different title and try again.'})
      }

      const activeLFGCount = await countUserActiveLFGs(interaction.user.id)
      if (activeLFGCount >= MAX_ACTIVE_LFGS_PER_USER) {
        return interaction.reply({flags:64,content:`⚠️ You have reached the maximum of ${MAX_ACTIVE_LFGS_PER_USER} active LFG posts. Please complete or end one of your existing posts before creating a new one.`})
      }

      const cdKey=kCooldown(interaction.user.id)
      if(await redis.exists(cdKey)){ const ttl=await redis.ttl(cdKey); return interaction.reply({flags:64,content:Tfmt(loc,'cooldown',Math.max(ttl,1))}) }

      const joined=`${servers} ${category} ${platform}`
      if(containsExcl(joined)) return interaction.reply({flags:64,content:Tfmt(loc,'excl',T(loc,'rule'))})
      if(containsToxic(joined)) return interaction.reply({flags:64,content:T(loc,'toxic')})

      const createdTs=Math.floor(Date.now()/1000)
      const serverList=servers.split('|').join(', ')

      let description = lfgTitle
        ? `**${lfgTitle}**\n\n${T(loc,'postCreatedBy')} <@${interaction.user.id}> (<t:${createdTs}:R>)`
        : `${T(loc,'postCreatedBy')} <@${interaction.user.id}> (<t:${createdTs}:R>)`

      const fields = []
      fields.push({name:'Server',value:serverList,inline:false})
      fields.push({name:'Category',value:category,inline:true})
      fields.push({name:'Platform',value:platform,inline:true})
      fields.push({name:'Need',value:String(need),inline:true})
      fields.push({name:'Members',value:`<@${interaction.user.id}>`,inline:false})

      const totalSlots=need+1
      const filledSlots=1
      const title=`🟢 LFG [${filledSlots}/${totalSlots} Slots]`

      const descriptionWithVC = lfgTitle
        ? `**${lfgTitle}**\n\n${T(loc,'postCreatedBy')} <@${interaction.user.id}> (<t:${createdTs}:R>)\n🎤 ❌`
        : `${T(loc,'postCreatedBy')} <@${interaction.user.id}> (<t:${createdTs}:R>)\n🎤 ❌`

      const embed=new EmbedBuilder()
        .setColor(COLORS.open)
        .setTitle(title)
        .setDescription(descriptionWithVC)
        .addFields(fields)
      if(LFG_POST_IMAGE_URL) embed.setImage(LFG_POST_IMAGE_URL)

      const joinBtn=new ButtonBuilder().setCustomId('lfg_join').setEmoji('✅').setLabel(T(loc,'join')).setStyle(ButtonStyle.Success)
      const leaveBtn=new ButtonBuilder().setCustomId('lfg_leave').setEmoji('👋').setLabel(T(loc,'leave')).setStyle(ButtonStyle.Secondary)
      const vcBtn=new ButtonBuilder().setCustomId('lfg_create_vc').setEmoji('🎤').setLabel(T(loc,'createVC')).setStyle(ButtonStyle.Primary)
      const editBtn=new ButtonBuilder().setCustomId('lfg_edit').setEmoji('✏️').setLabel('Edit').setStyle(ButtonStyle.Secondary)
      const kickBtn=new ButtonBuilder().setCustomId('lfg_kick').setEmoji('👢').setLabel('Kick').setStyle(ButtonStyle.Danger)
      const endBtn=new ButtonBuilder().setCustomId('lfg_end').setEmoji('🛑').setLabel(T(loc,'end')).setStyle(ButtonStyle.Danger)

      const row1=new ActionRowBuilder().addComponents(joinBtn,leaveBtn,vcBtn)
      const row2=new ActionRowBuilder().addComponents(editBtn,kickBtn,endBtn)

      const lfgChannel=await client.channels.fetch(LFG_CHANNEL_ID).catch(()=>null)
      if(!lfgChannel) return interaction.reply({flags:64,content:'⚠️ LFG channel not found. Please contact a server administrator.'})

      await setupLFGChannelPermissions(lfgChannel)

      const msg=await lfgChannel.send({embeds:[embed],components:[row1,row2]})

      creatorToLFG.set(interaction.user.id, msg.id)
      setTimeout(()=>creatorToLFG.delete(interaction.user.id), DEFAULT_TTL*1000)

      await interaction.reply({flags:64,content:`✅ **Your LFG post has been created!**\n\n📍 View your post in <#${LFG_CHANNEL_ID}>\n👥 Current slots: 1/${need + 1}\n🎤 Need voice? Click **[Create VC]** on your post\n✏️ Made a mistake? Use **[Edit]** to update it\n🛑 All done? Click **[End]** to close the post\n\n💡 Tip: Your post expires in 4 hours or when filled\n⚠️ Ending your post will require creating a new one`})

      const h=kHash(msg.id), s=kSet(msg.id)
      await redis.hset(h,{creatorId:interaction.user.id,need:String(need),fulfilled:'0',server:servers,category,platform,loc,createdTs:String(createdTs),vcId:'',lfgTitle})
      await redis.sadd(s,interaction.user.id)
      await redis.expire(h,DEFAULT_TTL); await redis.expire(s,DEFAULT_TTL)
      await redis.set(kCreatorLast(interaction.user.id,lfgChannel.id),msg.id,'EX',DEFAULT_TTL)
      await redis.set(cdKey,'1','EX',CREATE_COOLDOWN_SEC)
    }
  }catch(e){ console.error('Modal error:',e); if(interaction.isRepliable()){ try{ await interaction.reply({flags:64,content:'Unexpected error. Please try again.'}) }catch{} } }
})

// ===== Voice State Monitor =====
client.on(Events.VoiceStateUpdate, async (oldState,newState)=>{
  try{
    if(!redis) return

    if(newState.channelId && newState.channel){
      if(newState.channel.name===VC_HUB_CHANNEL_NAME){
        const lfgMsgId=creatorToLFG.get(newState.member.id)

        if(lfgMsgId){
          const f=await redis.hgetall(kHash(lfgMsgId))

          if(f && f.creatorId===newState.member.id && !f.vcId){
            const servers=f.server.split('|')[0]
            const vcName=f.lfgTitle || `${servers} (${f.platform}) - ${f.category}`
            const totalSlots=Number(f.need||0)+1

            const category=newState.channel.parent

            const lfgMembers=await redis.smembers(kSet(lfgMsgId))

            const permissionOverwrites=[
              {id:newState.guild.id,deny:[PermissionFlagsBits.Connect]},
              {id:newState.client.user.id,allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.Connect,PermissionFlagsBits.ManageChannels,PermissionFlagsBits.MoveMembers]}
            ]

            for(const memberId of lfgMembers){
              permissionOverwrites.push({
                id:memberId,
                allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.Connect,PermissionFlagsBits.Speak,PermissionFlagsBits.UseVAD]
              })
            }

            const vc=await newState.guild.channels.create({
              name:vcName,
              type:ChannelType.GuildVoice,
              parent:category.id,
              userLimit:totalSlots,
              permissionOverwrites
            })

            await redis.hset(kHash(lfgMsgId),'vcId',vc.id)
            await redis.set(kVCMonitor(vc.id),lfgMsgId,'EX',DEFAULT_TTL)

            const lfgChannel=await newState.client.channels.fetch(LFG_CHANNEL_ID).catch(()=>null)
            if(lfgChannel){
              const lfgMessage=await lfgChannel.messages.fetch(lfgMsgId).catch(()=>null)
              if(lfgMessage) await refreshEmbedFromRedis(lfgMessage,lfgMsgId)
            }

            await newState.member.voice.setChannel(vc.id).catch(e=>console.error('Failed to move creator to VC:',e))
            return
          } else if(f.vcId){
            await newState.member.voice.setChannel(f.vcId).catch(e=>console.error('Failed to move to existing VC:',e))
            return
          }
        }
      }
    }

    const vcId=oldState.channelId||newState.channelId
    if(!vcId) return

    const msgId=await redis.get(kVCMonitor(vcId))
    if(!msgId) return

    const vc=await client.channels.fetch(vcId).catch(()=>null)
    if(!vc) return

    const isEmpty=vc.members.size===0

    if(isEmpty){
      await vc.delete().catch(e=>console.error('VC delete error:',e))

      await redis.hset(kHash(msgId), 'vcId', '')
      await redis.del(kVCMonitor(vcId))

      const lfgChannel=await client.channels.fetch(LFG_CHANNEL_ID).catch(()=>null)
      if(lfgChannel){
        const lfgMessage=await lfgChannel.messages.fetch(msgId).catch(()=>null)
        if(lfgMessage) await refreshEmbedFromRedis(lfgMessage,msgId)
      }
    }
  }catch(e){ console.error('Voice state error:',e) }
})

// ===== Helpers =====
async function refreshEmbedFromRedis(message,id){
  const f=await redis.hgetall(kHash(id)); const members=await redis.smembers(kSet(id))
  const loc=f.loc||'en'; const ts=Number(f.createdTs||Math.floor(Date.now()/1000))
  const serverList=(f.server||'').split('|').join(', ')

  const need=Number(f.need||0)
  const totalSlots=need+1
  const filledSlots=members.length
  const slotsLeft=totalSlots-filledSlots

  let statusEmoji='🟢'
  let embedColor=COLORS.open
  if(f.fulfilled==='1'){
    statusEmoji='⚪'
    embedColor=COLORS.completed
  } else if(slotsLeft<=0){
    statusEmoji='🔴'
    embedColor=COLORS.lastSlot
  } else if(slotsLeft<=2){
    statusEmoji='🟡'
    embedColor=COLORS.filling
  }

  let vcStatus='🎤 ❌'
  if(f.vcId){
    const vcExists = await message.guild.channels.fetch(f.vcId).catch(()=>null)
    if(vcExists){
      vcStatus='🎤 ✅'
    } else {
      await redis.hset(kHash(id), 'vcId', '')
    }
  }

  const title=`${statusEmoji} LFG [${filledSlots}/${totalSlots} Slots]`

  let description = f.lfgTitle
    ? `**${f.lfgTitle}**\n\n${T(loc,'postCreatedBy')} <@${f.creatorId||'—'}> (<t:${ts}:R>)\n${vcStatus}`
    : `${T(loc,'postCreatedBy')} <@${f.creatorId||'—'}> (<t:${ts}:R>)\n${vcStatus}`

  const fields = []
  fields.push({name:'Server',value:serverList||'—',inline:false})
  fields.push({name:'Category',value:f.category||'—',inline:true})
  fields.push({name:'Platform',value:f.platform||'—',inline:true})
  fields.push({name:'Need',value:String(f.need||'0'),inline:true})

  if(f.vcId){
    const vcExists = await message.guild.channels.fetch(f.vcId).catch(()=>null)
    if(vcExists){
      fields.push({name:'Voice Channel',value:`<#${f.vcId}>`,inline:false})
    }
  }

  const memberList = members.map(x=>`<@${x}>`).join(', ')||'—'
  fields.push({name:'Members',value:memberList,inline:false})

  const embed=new EmbedBuilder()
    .setColor(embedColor)
    .setTitle(title)
    .setDescription(description)
    .addFields(fields)
  if(LFG_POST_IMAGE_URL) embed.setImage(LFG_POST_IMAGE_URL)

  const joinBtn=new ButtonBuilder().setCustomId('lfg_join').setEmoji('✅').setLabel(T(loc,'join')).setStyle(ButtonStyle.Success)
  const leaveBtn=new ButtonBuilder().setCustomId('lfg_leave').setEmoji('👋').setLabel(T(loc,'leave')).setStyle(ButtonStyle.Secondary)
  const vcBtn=new ButtonBuilder().setCustomId('lfg_create_vc').setEmoji('🎤').setLabel(T(loc,'createVC')).setStyle(ButtonStyle.Primary)
  const editBtn=new ButtonBuilder().setCustomId('lfg_edit').setEmoji('✏️').setLabel('Edit').setStyle(ButtonStyle.Secondary)
  const kickBtn=new ButtonBuilder().setCustomId('lfg_kick').setEmoji('👢').setLabel('Kick').setStyle(ButtonStyle.Danger)
  const endBtn=new ButtonBuilder().setCustomId('lfg_end').setEmoji('🛑').setLabel(T(loc,'end')).setStyle(ButtonStyle.Danger)

  const row1=new ActionRowBuilder().addComponents(joinBtn,leaveBtn,vcBtn)
  const row2=new ActionRowBuilder().addComponents(editBtn,kickBtn,endBtn)

  await message.edit({embeds:[embed],components:[row1,row2]})
}

async function markFulfilledFromRedis(message){
  const f=await redis.hgetall(kHash(message.id)); const loc=f.loc||'en'; const ts=Number(f.createdTs||Math.floor(Date.now()/1000))
  const old=message.embeds?.[0]
  const joinBtn=new ButtonBuilder().setCustomId('lfg_join').setEmoji('✅').setLabel(T(loc,'join')).setStyle(ButtonStyle.Success).setDisabled(true)
  const leaveBtn=new ButtonBuilder().setCustomId('lfg_leave').setEmoji('👋').setLabel(T(loc,'leave')).setStyle(ButtonStyle.Secondary).setDisabled(true)
  const vcBtn=new ButtonBuilder().setCustomId('lfg_create_vc').setEmoji('🎤').setLabel(T(loc,'createVC')).setStyle(ButtonStyle.Primary).setDisabled(true)
  const editBtn=new ButtonBuilder().setCustomId('lfg_edit').setEmoji('✏️').setLabel('Edit').setStyle(ButtonStyle.Secondary).setDisabled(true)
  const kickBtn=new ButtonBuilder().setCustomId('lfg_kick').setEmoji('👢').setLabel('Kick').setStyle(ButtonStyle.Danger).setDisabled(true)
  const endBtn=new ButtonBuilder().setCustomId('lfg_end').setEmoji('🛑').setLabel(T(loc,'end')).setStyle(ButtonStyle.Danger).setDisabled(true)

  const row1=new ActionRowBuilder().addComponents(joinBtn,leaveBtn,vcBtn)
  const row2=new ActionRowBuilder().addComponents(editBtn,kickBtn,endBtn)

  const embed=EmbedBuilder.from(old??new EmbedBuilder()).setColor(COLORS.completed)
    .setTimestamp(new Date(ts*1000))
  if(LFG_POST_IMAGE_URL) embed.setImage(LFG_POST_IMAGE_URL)
  await message.edit({embeds:[embed],components:[row1,row2]})
  await redis.expire(kHash(message.id),DEFAULT_TTL); await redis.expire(kSet(message.id),DEFAULT_TTL)
}

// ===== Health & shutdown =====
function shutdown(code=0){ console.log('Shutting down...'); if(healthServer) healthServer.close(()=>console.log('Health server closed')); client.destroy(); if(redis) redis.disconnect(); process.exit(code) }
process.on('SIGTERM',()=>shutdown(0)); process.on('SIGINT',()=>shutdown(0))
process.on('unhandledRejection',e=>console.error('UnhandledRejection:',e))
process.on('uncaughtException',e=>{ console.error('UncaughtException:',e); shutdown(1) })

client.login(process.env.DISCORD_TOKEN)
