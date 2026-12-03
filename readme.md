# ⚡ Kyoka Quest

An automated **24/7 Discord Quest runner** with a built-in Render keep-alive web dashboard and persistent database.

> [!CAUTION]
> As of April 7th 2026, Discord has expressed their intent to crack down on automating quest completion.
> Use **Kyoka Quest** at your own risk.

> [!WARNING]
> **Using automation on a user account is prohibited by the [Discord TOS](https://discord.com/terms) and can lead to account suspension.**

---

## ✨ Features

- **Slash (`/`) + Prefix (`k!`) Commands + Modular Help Hub (`src/commands.ts`, `src/prefix.ts`, `src/helpUi.ts`)**
  - Registers **13 Slash commands** AND matching prefix/mention commands (`k!help`, `@Kyoka Quest help`):
    - `/help [command]` *(Modular category dropdown + buttons + per-command details)*
    - `/quests`, `/run`, `/claim`, `/countdown`, `/quest-info`, `/script`, `/rpc`, `/set-token`, `/remove-token`, `/ping`, `/stats`, `/owner`
  - **Rich Presence (RPC) Studio (`src/rpc.ts`):** Integrated Game, Spotify, Twitch, Watching, Competing, Custom Status + 1-click presets (`minecraft`, `dota2`, `terraria`, `gta6`, `gta6_troll` with buttons) + Desktop IPC `/rpc-script` generator.
  - **Owner-Only Admin Panel (`/owner` & `k!prefix`, `k!interval`, `k!runall`, `k!sync`):** Manage dynamic prefix, scan interval (0=pause, >=1m), auto-claim rewards, excluded quests toggle (no quest limits), quest blacklists, user bans, co-owners, and multi-account sweeps.
  - **Auto-Quest-Discord (`src/questCatalog.ts` + `code.js`):** Live quest countdowns, reward detection, 41+ `QUEST_DB` lookup, and `/script` Console fallback.
- **24/7 Render Web Service Ready (`src/server.ts` + `render.yaml`)**
  - Binds automatically to `process.env.PORT` (default `10000`) so Render health checks stay green.
  - Guided Web Control Panel at `/`, JSON endpoints at `/commands`, `/health`, `/api/stats`, Console script at `/script`, and Desktop RPC IPC script at `/rpc-script`.
  - Runs continuous quest cycles automatically on a configurable interval (`QUEST_CHECK_INTERVAL_MINUTES`, default `30` min).
  - Supports external uptime monitors (UptimeRobot / Cron-Job.org hitting `/health`) plus built-in self-ping when `RENDER_EXTERNAL_URL` is configured.
- **Persistent Database Across Restarts (`src/database.ts`)**
  - Zero native compilation failures: uses Node 24+'s built-in `node:sqlite` (`kyoka-quest.db`) with WAL mode plus atomic `.json` snapshot backups.
  - Persists total completed quests, cycle logs, connected account info, and per-quest statuses/errors across restarts.
  - **Render Free-Tier Cloud Persistence (Optional):** Configure `GITHUB_TOKEN` + `DB_GIST_ID` to automatically restore & back up your entire database snapshot across ephemeral Render restarts/redeploys!
- **All Supported Quest Types Preserved (`src/questManager.ts`)**
  - `WATCH_VIDEO`
  - `WATCH_VIDEO_ON_MOBILE`
  - `PLAY_ON_DESKTOP`
  - `PLAY_ON_XBOX`
  - `PLAY_ON_PLAYSTATION`
  - `PLAY_ACTIVITY`
  - `ACHIEVEMENT_IN_ACTIVITY`

---

## 🚀 Deploy 24/7 on Render

1. Push/connect this repository (`ruthupavangoud2009-cmd/Kyoka-quest`) in **Render → New Web Service** (or Blueprint via `render.yaml`).
2. Render build & start settings:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/health`
3. Add **Environment Variables** in Render:
   - `TOKEN` *(Required)* — Discord Bot Token (for `/` slash commands) or Discord User Token (selfbot mode)
   - `USER_TOKEN` *(Optional, recommended in Bot mode)* — Discord User Token for scheduled auto-completion & `/quests` / `/run`
   - `GUILD_ID` *(Optional)* — Register slash commands instantly in one server instead of waiting for global sync
   - `OWNER_ID` *(Optional)* — Your Discord User ID authorized to run shared `USER_TOKEN` commands in servers
   - `WEBHOOK_URL` *(Optional)* — Discord webhook URL for Kyoka Quest completion notifications
   - `QUEST_CHECK_INTERVAL_MINUTES` *(Optional, default `30`)* — Minutes between automatic quest scans
   - `PORT` *(Default `10000`)* — Managed automatically by Render
   - `GITHUB_TOKEN` & `DB_GIST_ID` *(Optional)* — Save/restore DB state on Render Free Tier restarts
4. To prevent Render Free Tier from sleeping after 15 minutes of no incoming HTTP traffic, point an external monitor (like UptimeRobot) to `https://your-app.onrender.com/health` every 5 minutes!

---

## 💻 Local Setup

> **Node.js 24.0.0 or newer is required**

```sh
npm install
cp .env.example .env
# Add your TOKEN inside .env
npm start
```

Run a single cycle and exit:

```sh
npm run once
```

Run automated tests:

```sh
npm test
```

---

## 🙏 Credits

- Original quest engine by [aiko-chan-ai](https://github.com/aiko-chan-ai) & [amia](https://gist.github.com/aamiaa/204cd9d42013ded9faf646fae7f89fbb)
- [Equicord's Questify plugin](https://equicord.org/plugins/Questify)
- [discord.js](https://github.com/discordjs/discord.js)
