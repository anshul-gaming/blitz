# ⚡ Blitz Football Bot

An interactive, turn-based tactical Discord football bot supporting **Classic (90m)** and **Knockout (ET + Penalties)** modes, **3v3** and **5v5**, **Casual (shots shown)** and **Tournament (shots hidden + `/tprofile` tracking)**, live `@napi-rs/canvas` cards, Economy/Shop/Quests, and **PostgreSQL (Aiven)** storage with automatic local `node:sqlite` fallback.

---

## ✨ Key Features

- **Match Lobby & Team Controls**
  - `/create mode:<Classic|Knockout> [size:<3v3|5v5>] [type:<Casual|Tournament>]`
  - `/join`, `/leave`, `/kick` (Host/Admin pre-match player or bot slot kick), `/lineup`, `/livescore`, `/tl`, `/ratings`
  - `/swap`, `/cc`, `/ch`, `/ctn`, `/sub`, `/formation`, `/toss`, `/start`, `/yeet`, `/design`
- **Tournaments & Modes**
  - `/tournament add|remove|list` — Bot Owner feeds official tournament names; `/create ... type:Tournament` lets Hosts pick **Casual Match (Hidden Rules)** or an **Official Tournament** (tracks `/tprofile` & `/leaderboard tournament_*`).
  - `/botadmin fillbots` fills remaining lobby slots with smart auto-playing Practice Bots.
- **Economy, Quests, Predictions & Fantasy**
  - **55 Daily + 55 Weekly Quests** (`/quests`, `/questadmin`), rotating **5** per player (IST resets: Daily `00:00 AM IST`, Weekly Sunday `00:00 AM` – Saturday `11:59 PM IST`).
  - `/bal`, `/daily`, `/weekly`, `/monthly`, `/vote`, `/reminders`, `/shop`, `/buy`, `/inv`, `/celebration`, `/predict`, `/fantasy`, `/badges`, `/playercard`, `/profile`, `/stats`, `/leaderboard`
- **Hierarchy & Moderation**
  - `/botadmin grant|revoke|list|clear` — Tiered staff authority (`coins`, `shop`, `gifs`, `images`, `blacklist`, `community`, `moderation`).
  - `/gif`, `/image`, `/shopadmin`, `/econadmin`, `/profileadmin`, `/badgeadmin`, `/questadmin`, `/predictadmin`, `/voteadmin`

---

## ☁️ Deploying on Wispbyte (`wispbyte` Branch)

The **`wispbyte`** branch is pre-configured for zero-build hosting on Wispbyte:
- Includes pre-compiled `dist/` and a root [`index.js`](index.js) entry point so Wispbyte's default `npm install` + `node index.js` startup runs out of the box.
- Lazily loads `node:sqlite` only when `DATABASE_URL` is unset (works on Node 20/22/24 with PostgreSQL / Aiven).
- Bundles open-source `dejavu-fonts-ttf` and registers `sans-serif` via `GlobalFonts` so Canvas cards render cleanly on minimal Linux containers without system fonts.

### Wispbyte Panel Setup
1. Set **GitHub Repository** to `https://github.com/anshul-gaming/blitz.git` and **Branch** to **`wispbyte`** (enable Auto Update if desired).
2. Keep **App File / Main File** as `index.js` (or `dist/index.js`).
3. Create `.env` in Wispbyte's **File Manager** (or configure panel Startup Env Variables) based on [`.env.example`](.env.example):
   - `DISCORD_TOKEN`
   - `DISCORD_CLIENT_ID`
   - `DATABASE_URL` (recommended: your Aiven PostgreSQL URI; if left blank on Node >= 22.5, falls back to `./data/blitz-football.db`)
   - `DATABASE_SSL_REJECT_UNAUTHORIZED=false`
   - `BOT_OWNER_ID` (optional override; auto-detects Discord app owner if blank)
4. Start the server. Global slash commands deploy automatically on startup (`ClientReady`).

---

## 💻 Local Development (`main` Branch)

1. Install dependencies (`Node >= 20`, `pnpm` recommended):
   ```bash
   pnpm install
   ```
2. Configure environment:
   ```bash
   cp .env.example .env
   ```
3. Verify typecheck, file-size rules (`<= 300` lines/file), tests, and build:
   ```bash
   pnpm run typecheck
   pnpm run loc
   pnpm test
   pnpm run build
   ```
4. Run locally:
   ```bash
   pnpm run dev   # watch mode
   pnpm start     # compiled dist/index.js
   ```

For tactical rulebook details, see [docs/SPEC.md](docs/SPEC.md).
