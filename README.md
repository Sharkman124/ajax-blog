# Ajax — Open Multi-User Blogging Platform

**Ajax** is an editorial blogging website where **anyone can join for free**, claim a personal author page, and publish stories in Markdown — built with **zero runtime dependencies**.

It runs in **two modes**:
1. **Cloudflare Workers + D1 (\$0/month forever, recommended)** — always-on global edge hosting, no credit card required, 100k requests/day, 5 GB SQLite D1 database, free HTTPS `*.workers.dev` URL, and automatic 7-day Time Travel backups.
2. **Standalone Node.js server (`server.js`)** — great for local editing or Docker/VPS hosting.

## Free Deployment on Cloudflare Workers + D1 (No Credit Card)

1. Sign up for a free account at [dash.cloudflare.com](https://dash.cloudflare.com) (no card needed).
2. Create a D1 database and deploy from your terminal (or let Antigravity do it with a scoped Cloudflare API token):
   ```bash
   cd ajax-blog
   npx wrangler login
   npx wrangler d1 create ajax-db
   # Paste the returned database_id into wrangler.toml
   npm run cf:db:init:remote
   npm run cf:deploy
   ```
3. Optional: lock Admin ownership to your email:
   ```bash
   npx wrangler secret put AJAX_ADMIN_EMAIL
   ```
4. Open your live `https://ajax-blog.<your-subdomain>.workers.dev` URL and click **Join free** to create your **Admin** account!

## Features

- **Free Open Sign-Up & Accounts**: salted PBKDF2-SHA-256 (100k iterations, Web Crypto native on Workers; `scrypt` on Node.js) + SHA-256 hashed session tokens in `HttpOnly`, `SameSite=Lax`, `Secure` cookies.
- **Roles & Ownership**:
  - **Admin** (first account registered, or matching `AJAX_ADMIN_EMAIL`): site settings, feature essays on homepage, full moderation, JSON export/import backups.
  - **Member** (free signup for anyone): write/draft/publish/edit/delete **their own** posts, upload cover images (up to 1.5 MB on D1 free tier, or paste any image URL), customize writer bio, moderate comments on their posts.
- **Public Writers Directory & Author Pages**: `#writers` and `#author/<username>`.
- **Reader Experience**: warm paper light mode & dark mode, `Newsreader` editorial typography, live search (`/` or `Ctrl/Cmd+K`), topic filters & sorting, bookmarks, likes, reader comments, reading progress indicator, and RSS 2.0 feed at `/rss.xml`.
- **Security**: prepared D1 SQL statements everywhere, XSS-escaped Markdown renderer, rate limiting (D1-backed on Workers), security response headers, and `.gitignore` protecting runtime secrets/data.

## Project Structure

```text
ajax-blog/
├── src/worker.js        # Cloudflare Worker API + D1 backend (zero deps)
├── schema.sql           # D1 SQLite schema (users, sessions, posts, comments, uploads, etc.)
├── seed.sql             # Idempotent starter essays & settings
├── wrangler.toml        # Cloudflare Workers + Static Assets + D1 config
├── server.js            # Standalone Node.js server alternative
├── public/              # Frontend SPA (index.html, styles.css, markdown.js, app.js, images/)
├── Dockerfile           # Optional Docker container
├── render.yaml          # Optional Render config
└── railway.json         # Optional Railway config
```

## Local Development

**Test the Cloudflare Worker + local D1 database:**
```bash
npm run cf:db:init:local
npm run cf:dev
```

**Or run the standalone Node.js server:**
```bash
npm start
```
