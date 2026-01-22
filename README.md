# Universal LFG Bot

A fully-featured, customizable Discord bot for managing "Looking For Group" (LFG) posts in any gaming or community server. This bot helps your members connect, form teams, and coordinate activities with ease.

## 🎯 Purpose

The Universal LFG Bot streamlines team formation in Discord communities by providing:

- **Organized Team Finding**: Members can create structured LFG posts with relevant details (server/region, activity type, platform, team size)
- **Automatic Voice Channels**: Private voice channels are created on-demand for each group
- **Smart Filtering**: Members can search for specific types of groups using filters
- **Rate Limiting & Security**: Built-in protections against spam and abuse
- **Multi-Language Support**: Internationalization ready (currently English)
- **Persistent Data**: Redis integration ensures data survives bot restarts

## ✨ Key Features

### For Members
- **Easy Post Creation**: Interactive button-based flow to create LFG posts
- **Quick Join/Leave**: One-click joining and leaving of groups
- **Voice Channel Integration**: Auto-created private voice channels for each group
- **Filter & Search**: Find the perfect group using server, category, and platform filters
- **Post Management**: Edit or end your posts anytime
- **Member Kick**: Remove inactive or toxic members from your group

### For Server Staff
- **Simple Setup**: Single `/setup` command to initialize the bot in any channel
- **Customizable**: Easy configuration of servers, categories, and platforms
- **Moderation Tools**: Staff can manage any LFG post
- **Read-Only LFG Channel**: Posts channel automatically configured to prevent spam
- **Comprehensive Filtering**: Built-in content moderation for inappropriate language

### Technical Features
- **Redis Persistence**: All LFG data stored in Redis for reliability
- **Rate Limiting**: Prevents spam and abuse
- **Auto-Cleanup**: Voice channels deleted when empty, posts expire after 4 hours
- **Security**: Permission-based access control for voice channels
- **Health Monitoring**: Built-in health check endpoint for hosting platforms

## 📋 Requirements

- Node.js 18+ or Node.js 20+
- Redis server (local or hosted)
- Discord Bot with the following permissions:
  - Manage Channels
  - Manage Roles
  - Send Messages
  - Embed Links
  - Manage Messages
  - Add Reactions
  - Use External Emojis
  - Manage Threads
  - Connect to Voice
  - Move Members

## 🚀 Quick Start

### 1. Clone the Repository

```bash
git clone https://github.com/yourusername/Universal-LFG-Bot.git
cd Universal-LFG-Bot
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

```bash
cp .env.example .env
```

Edit `.env` and fill in your values:

```env
DISCORD_TOKEN=your_bot_token_here
CLIENT_ID=your_client_id_here
LFG_CHANNEL_ID=your_lfg_channel_id_here
REDIS_URL=redis://localhost:6379
ALLOWED_SETUP_ROLES=Moderator,Admin,Staff
```

### 4. Customize Configuration (Optional)

```bash
cp config.example.json config.json
```

Edit `config.json` to customize servers, categories, and platforms for your community:

```json
{
  "servers": [
    {"name": "North America East", "value": "NA East"},
    {"name": "Europe", "value": "Europe"}
  ],
  "categories": [
    {"name": "Ranked", "value": "Ranked"},
    {"name": "Casual", "value": "Casual"}
  ],
  "platforms": [
    {"name": "PC", "value": "PC"},
    {"name": "PlayStation", "value": "PlayStation"}
  ]
}
```

### 5. Start the Bot

```bash
npm start
```

Or for development with auto-restart:

```bash
npm run dev
```

## ⚙️ Configuration Guide

### Environment Variables

| Variable | Required | Description | Default |
|----------|----------|-------------|---------|
| `DISCORD_TOKEN` | ✅ | Your Discord bot token | - |
| `CLIENT_ID` | ✅ | Your Discord application client ID | - |
| `LFG_CHANNEL_ID` | ✅ | Channel ID where LFG posts will be sent | - |
| `REDIS_URL` | ✅ | Redis connection URL | - |
| `ALLOWED_SETUP_ROLES` | ❌ | Comma-separated role names allowed to use `/setup` | `Moderator,Admin,Staff` |
| `GUILD_ID` | ❌ | Guild ID for instant command registration (dev) | - |
| `VC_CATEGORY_NAME` | ❌ | Name of the voice channel category | `LFG Voice Channels` |
| `VC_HUB_CHANNEL_NAME` | ❌ | Name of the hub channel to create VCs | `➕ Join to Create` |
| `HEADER_IMAGE_URL` | ❌ | Image URL for setup embed header | - |
| `LFG_POST_IMAGE_URL` | ❌ | Image URL for LFG post embeds | - |
| `PORT` | ❌ | Health check server port | `3000` |

### Customizing Servers, Categories, and Platforms

The `config.json` file allows you to fully customize the options available to your members:

**Servers/Regions**: Geographic regions or game servers
```json
{
  "servers": [
    {"name": "Display Name", "value": "internal_value"}
  ]
}
```

**Categories**: Types of activities (game modes, event types, etc.)
```json
{
  "categories": [
    {"name": "Ranked Match", "value": "Ranked"},
    {"name": "Practice", "value": "Practice"}
  ]
}
```

**Platforms**: Gaming platforms or device types
```json
{
  "platforms": [
    {"name": "PC", "value": "PC"},
    {"name": "Xbox", "value": "Xbox"}
  ]
}
```

## 🎮 Usage

### For Server Administrators

1. **Initial Setup**
   ```
   /setup
   ```
   Run this command in the channel where you want the LFG system to appear. The bot will:
   - Create a setup message with instructions
   - Add "Send LFG Request" and "Filter Posts" buttons
   - Configure channel permissions (read-only for members)

2. **Staff Roles**
   - Configure `ALLOWED_SETUP_ROLES` in `.env` to control who can run `/setup`
   - Default roles: `Moderator`, `Admin`, `Staff`
   - Server Administrators always have permission

### For Members

1. **Creating an LFG Post**
   - Click **[📝 Send LFG Request]**
   - Select your language
   - Choose server/region (can select multiple)
   - Select category (activity type)
   - Choose platform
   - Enter team size and optional custom title
   - Your post appears in the LFG channel

2. **Finding Groups**
   - Click **[🟢 Filter Posts]**
   - Apply filters (server, category, platform)
   - Browse matching posts
   - Quick join directly from filter results

3. **Managing Your Post**
   - **Edit**: Update title, server, or team size
   - **Kick**: Remove inactive members
   - **End**: Close your post when done
   - **Create VC**: Generate a private voice channel

4. **Voice Channels**
   - Click **[🎤 Create VC]** on your post
   - Join the **➕ Join to Create** channel
   - Bot automatically creates a private VC and moves you there
   - Only LFG members can access the voice channel

## 🛡️ Security Features

- **Rate Limiting**: Prevents button spam and rapid post creation
- **Content Moderation**: Filters inappropriate language and exclusionary content
- **Permission Controls**: Voice channels restricted to group members only
- **Max Post Limits**: Users limited to 3 active LFG posts
- **Channel Limits**: Maximum 100 voice channels per server
- **Auto-Cleanup**: Stale data removed automatically

## 🔧 Hosting

### Railway.app (Recommended)

1. Create a new project on Railway
2. Add Redis plugin
3. Connect your GitHub repository
4. Add environment variables in Railway dashboard
5. Deploy!

### Heroku

1. Create a new Heroku app
2. Add Heroku Redis addon
3. Set config vars (environment variables)
4. Connect GitHub repo and deploy

### Docker

```dockerfile
FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --production
COPY . .
CMD ["npm", "start"]
```

```bash
docker build -t lfg-bot .
docker run -d --env-file .env lfg-bot
```

### VPS (Self-Hosted)

1. Install Node.js 18+ and Redis
2. Clone repository
3. Configure `.env`
4. Install PM2: `npm install -g pm2`
5. Start bot: `pm2 start bot.js --name lfg-bot`
6. Setup auto-restart: `pm2 startup && pm2 save`

## 📊 Redis Data Structure

```
lfg:{messageId}              # Hash - LFG post metadata
lfg:{messageId}:members      # Set - Member user IDs
lfg:creator:{userId}:{channelId}  # String - Last LFG message ID
lfg:cooldown:{userId}        # String - Cooldown flag
lfg:vc:{vcId}                # String - LFG message ID for VC
```

## 🤝 Contributing

Contributions are welcome! Please feel free to submit a Pull Request. For major changes, please open an issue first to discuss what you would like to change.

## 📝 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🆘 Support

- Create an issue on GitHub for bug reports or feature requests
- Check existing issues before creating a new one
- Provide detailed information (logs, screenshots, steps to reproduce)

## 🙏 Credits

Created as a generic, community-focused LFG bot that any Discord server can use and customize for their specific needs.

## 📈 Roadmap

- [ ] Additional languages (Spanish, French, German, etc.)
- [ ] Scheduled events/raids
- [ ] Persistent team roles
- [ ] Statistics dashboard
- [ ] Web dashboard for configuration
- [ ] Auto-role assignment for LFG posts
- [ ] Integration with external calendars

## ⚠️ Important Notes

1. **Redis is Required**: The bot will not work properly without Redis in production
2. **Bot Permissions**: Ensure your bot has all required permissions listed above
3. **Channel IDs**: Use Developer Mode in Discord to copy channel IDs
4. **Rate Limits**: Discord has API rate limits - the bot handles these automatically
5. **Voice Channel Cleanup**: Empty voice channels are deleted immediately to prevent clutter

## 🎨 Customization Ideas

- **Gaming Communities**: Configure servers as game servers/regions, categories as game modes
- **Study Groups**: Servers as subjects, categories as study types (homework help, exam prep)
- **Creative Projects**: Servers as project types, categories as roles needed (artist, writer, musician)
- **Sports Teams**: Servers as locations, categories as sports/activities
- **Event Planning**: Servers as event types, categories as planning stages

---

**Made with ❤️ for Discord communities everywhere**
