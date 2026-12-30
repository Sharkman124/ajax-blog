# Ajax — Open Multi-User Blogging Platform

**Ajax** is an editorial blogging website where **anyone can join for free**, claim a personal author page, and publish stories in Markdown — with zero external runtime dependencies (Node.js 18+ built-ins only).

## Features

- **Free Open Sign-Up & Accounts**:
  - Anyone can click **Join free** to create an account (name, `@username`, email, password).
  - Passwords are salted & hashed with Node's `crypto.scryptSync` + constant-time verification.
  - Sessions use SHA-256-hashed opaque tokens stored in `HttpOnly`, `SameSite=Lax` (and `Secure` over HTTPS) cookies.
  - The **first account registered** (or any account matching `AJAX_ADMIN_EMAIL`) becomes **Admin**, able to edit global site settings, feature posts on the homepage, moderate any comment/post, and export/import JSON backups.
  - Every other member can write, save drafts, upload cover images, edit/delete **their own** posts, manage their writer bio, and moderate comments on their own posts.
- **Public Writers Directory & Author Profiles**: browse all writers at `#writers` and view each author's bio and stories at `#author/<username>`.
- **Editorial Reader Experience**: featured story, topic filters, sorting (Newest, Most liked, Quick reads), live search (`/` or `Ctrl/Cmd+K`), bookmarks, likes, comments, light/dark themes, and RSS 2.0 feed at `/rss.xml`.
- **Production Hardening**: basic per-IP rate limiting on signup/login/comments/uploads, security response headers, `/healthz` check, atomic JSON writes, and `.gitignore` protecting user data and sessions.

## Run Locally

```bash
cd ajax
npm start
```

Open `http://localhost:3000`. Click **Join free** to create the first (admin) account.

## Going Public (Deployment Guide)

Because Ajax stores posts, user accounts, sessions, and uploaded images on disk under `AJAX_DATA_DIR`, deploy it to a host with a **persistent disk/volume**:

### Option A — Render (uses `render.yaml`)
1. Push the `ajax/` folder to a GitHub repository.
2. In Render, click **New → Blueprint** and select that repository.
3. Set `AJAX_ADMIN_EMAIL` (optional — your email so you always get admin rights).
4. Deploy. Render attaches a persistent disk at `/app/data`, configures HTTPS automatically, and gives you a public URL (`https://ajax-blog.onrender.com`, or connect your custom domain).

### Option B — Railway (uses `railway.json`)
1. Push `ajax/` to GitHub and create a new Railway project from the repo.
2. Add a **Volume** mounted at `/app/data`.
3. Set env var `AJAX_DATA_DIR=/app/data` (and optionally `AJAX_ADMIN_EMAIL`).
4. Generate a public domain in Railway's **Networking** settings.

### Option C — Any VPS with Docker
```bash
docker build -t ajax-blog .
docker run -d --name ajax \
  -p 3000:3000 \
  -v ajax_data:/app/data \
  -e AJAX_ADMIN_EMAIL="you@example.com" \
  --restart unless-stopped \
  ajax-blog
```
Put Caddy or Nginx in front of port `3000` for automatic free HTTPS.

### Post-Launch Checklist
1. Open your live public URL and click **Join free** immediately to claim the **first (Admin) account**.
2. Go to **Writer Studio → Site Settings** to customize the tagline, About page, and footer note.
3. Use **Export JSON backup** periodically to keep a copy of all posts.
