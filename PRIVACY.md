# Privacy Policy — Blitz Football Bot

*Last updated: December 30, 2026*

Blitz Football (**Application ID:** `1586304512287707168`) is an interactive Discord football game bot. This policy explains what data the bot processes, how it is stored, and how users can manage or delete their data.

---

## 1. Data We Collect & Store

When you interact with Blitz Football on Discord, the bot stores only the gameplay, configuration, and diagnostic data required to provide its features:

- **Discord Account Identifiers:** Your Discord User ID, username, and display name (used to identify players on match cards, leaderboards, profiles, economy balances, and inventories).
- **Match & Career Statistics:** Goals, assists, shots, dribbles, passes, possessions won/lost, saves, interceptions, tackles, fouls, MVPs, match ratings, seasonal rank points, tournament stats, and match timeline summaries.
- **Virtual Economy & Progression:** Virtual currency (`BFC` cash & `Tokens`), shop purchases (avatars, banners, celebration GIF links), custom profile bio/designs, badges, daily/weekly quests, claim streaks, cooldown reminders, predictions, and fantasy points.
- **Server & Event Configuration:** Discord Server (Guild) IDs, channel/role configurations (e.g., `/lfmadmin`, `/halloffame`, `/tournament`, custom GIFs/images, staff permissions, and blacklist entries).
- **Operational & Audit Telemetry:** Developer audit logs for server joins/leaves, slash command names and execution errors, match completion summaries, economy/gift/staff changes, shard status updates, and automated spam rate-limit triggers.

---

## 2. Message Content & Sensitive Data

- **No Passive Message Tracking:** Blitz Football primarily operates through **Slash Commands**, **Buttons**, **Modals**, and **Select Menus** and does **not** use Discord's privileged `MessageContent`, `GuildMembers`, or `Presence` intents.
- **Ephemeral Mention Handling:** If the bot is `@mentioned` directly in a reply (such as `@Blitz Football impact`), message text is inspected in memory solely to fulfill that immediate request and is **never logged, tracked, or stored** off-platform.
- **No AI / ML Training:** User data and Discord content are **never** used to train machine learning or AI models.
- **No Data Selling:** Data is never sold, rented, or shared with advertisers or third-party data brokers.

---

## 3. Data Storage & Retention

- Data is stored in managed **PostgreSQL** databases (or local SQLite for self-hosted testing) using TLS-encrypted connections where applicable.
- Gameplay stats, profiles, and economy records are kept as long as needed to maintain global leaderboards and seasonal progression, or until deleted upon request.

---

## 4. Your Rights & Data Deletion

Users or server administrators may request removal of their profile, stats, and economy records (or ask questions about this policy) at any time:

- **Support Server:** [Blitz Football Community](https://discord.gg/JaxNcfbrc4)
- **Bot Owner Contact:** Message the Bot Owner in the official support server (`LORD GOKU` / `478599245276905495`).

Upon verified request, user gameplay records can be cleared from our database. Note that global moderation/anti-abuse blacklist entries may be retained solely to prevent spam or abuse.

---

## 5. Policy Updates

We may update this Privacy Policy as features evolve. Material changes will be reflected in the repository documentation and linked via `/help`.
