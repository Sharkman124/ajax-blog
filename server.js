'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const ADMIN_EMAIL = (process.env.AJAX_ADMIN_EMAIL || '').trim().toLowerCase();
const DATA_DIR = path.resolve(process.env.AJAX_DATA_DIR || path.join(__dirname, 'data'));

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const POSTS_FILE = path.join(DATA_DIR, 'posts.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const SUBSCRIBERS_FILE = path.join(DATA_DIR, 'subscribers.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');

const SESSION_COOKIE = 'ajax_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_JSON_BYTES = 12 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 6 * 1024 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2'
};

const IMAGE_EXTENSIONS = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif'
};

const DEFAULT_SETTINGS = {
  siteName: 'Ajax',
  tagline: 'An open publication for essays, field notes, and independent voices.',
  authorName: 'Editorial Desk',
  authorRole: 'Ajax Editors',
  authorBio: 'Ajax is an open space where anyone can join for free, write in Markdown, and share stories with readers around the world.',
  aboutBody: 'Ajax was built for writing that deserves room to breathe. Anyone can create a free account and publish essays, notes, and ideas directly alongside other independent writers.\n\n## Open to every writer\n\n- **Join for free** — create an account in seconds and claim your personal author page.\n- **Distraction-free publishing** — write in Markdown with a live preview, cover imagery, and drafts.\n- **Real readership** — share links, collect responses, and keep your writing accessible through RSS.\n\n## Community guidelines\n\nBe thoughtful, credit your sources, and treat readers and fellow writers with respect.',
  footerNote: 'Written and published by independent voices on Ajax.'
};

const rateBuckets = new Map();

function checkRateLimit(key, maxHits, windowMs) {
  const now = Date.now();
  const entry = rateBuckets.get(key);
  if (!entry || now > entry.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxHits) return false;
  entry.count += 1;
  return true;
}

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateBuckets.entries()) {
    if (now > entry.resetAt) rateBuckets.delete(key);
  }
}, 5 * 60 * 1000).unref();

function getClientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket.remoteAddress || 'unknown';
}

function ensureStorage() {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  if (!fs.existsSync(POSTS_FILE)) writeJsonAtomic(POSTS_FILE, []);
  if (!fs.existsSync(SETTINGS_FILE)) writeJsonAtomic(SETTINGS_FILE, DEFAULT_SETTINGS);
  if (!fs.existsSync(SUBSCRIBERS_FILE)) writeJsonAtomic(SUBSCRIBERS_FILE, []);
  if (!fs.existsSync(USERS_FILE)) writeJsonAtomic(USERS_FILE, []);
  if (!fs.existsSync(SESSIONS_FILE)) writeJsonAtomic(SESSIONS_FILE, []);
}

function readJson(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function baseSecurityHeaders() {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin'
  };
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...baseSecurityHeaders(),
    ...extraHeaders
  });
  res.end(body);
}

function sendText(res, status, content, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(content),
    ...baseSecurityHeaders()
  });
  res.end(content);
}

function readRequestBody(req, limit = MAX_JSON_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > limit) {
        const err = new Error('Payload too large');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function parseJsonBody(req) {
  const raw = await readRequestBody(req);
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    const err = new Error('Invalid JSON body');
    err.statusCode = 400;
    throw err;
  }
}

/* --------------------------------------------------------------------------
   Authentication & Users
   -------------------------------------------------------------------------- */

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, salt, storedHash) {
  if (!salt || !storedHash) return false;
  const candidate = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(storedHash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function parseCookies(req) {
  const header = String(req.headers.cookie || '');
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function isHttpsRequest(req) {
  return String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

function makeSessionCookie(req, token, maxAgeSeconds = Math.floor(SESSION_TTL_MS / 1000)) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`
  ];
  if (isHttpsRequest(req)) parts.push('Secure');
  return parts.join('; ');
}

function pruneSessions(sessions) {
  const now = Date.now();
  return sessions.filter((s) => s && s.expiresAt > now);
}

function createSession(userId) {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const sessions = pruneSessions(readJson(SESSIONS_FILE, []));
  sessions.push({
    tokenHash: hashToken(rawToken),
    userId,
    createdAt: Date.now(),
    expiresAt: Date.now() + SESSION_TTL_MS
  });
  writeJsonAtomic(SESSIONS_FILE, sessions);
  return rawToken;
}

function destroySession(rawToken) {
  if (!rawToken) return;
  const target = hashToken(rawToken);
  const sessions = readJson(SESSIONS_FILE, []).filter((s) => s.tokenHash !== target);
  writeJsonAtomic(SESSIONS_FILE, sessions);
}

function getCurrentUser(req) {
  const cookies = parseCookies(req);
  const rawToken = cookies[SESSION_COOKIE];
  if (!rawToken) return null;
  const target = hashToken(rawToken);
  const sessions = readJson(SESSIONS_FILE, []);
  const session = sessions.find((s) => s.tokenHash === target && s.expiresAt > Date.now());
  if (!session) return null;
  const users = readJson(USERS_FILE, []);
  return users.find((u) => u.id === session.userId) || null;
}

function sanitizeSelfUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    email: user.email,
    bio: user.bio || '',
    role: user.role || 'member',
    createdAt: user.createdAt
  };
}

function sanitizePublicAuthor(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    bio: user.bio || '',
    role: user.role || 'member',
    createdAt: user.createdAt
  };
}

function requireUser(req, res) {
  const user = getCurrentUser(req);
  if (!user) {
    sendJson(res, 401, { error: 'Please sign in to continue.', authRequired: true });
    return null;
  }
  return user;
}

function requireAdmin(req, res) {
  const user = requireUser(req, res);
  if (!user) return null;
  if (user.role !== 'admin') {
    sendJson(res, 403, { error: 'Admin access required.' });
    return null;
  }
  return user;
}

function normalizeUsername(raw) {
  return String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 24);
}

function isValidUsername(username) {
  return /^[a-z0-9][a-z0-9_-]{2,23}$/.test(username);
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

/* --------------------------------------------------------------------------
   Post Helpers
   -------------------------------------------------------------------------- */

function slugify(value) {
  const cleaned = String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  return cleaned || `post-${Date.now()}`;
}

function ensureUniqueSlug(posts, desired, ignoreId = null) {
  const base = slugify(desired);
  let candidate = base;
  let counter = 2;
  while (posts.some((p) => p.slug === candidate && p.id !== ignoreId)) {
    candidate = `${base}-${counter++}`;
  }
  return candidate;
}

function computeReadTime(markdown) {
  const plain = String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`~\[\]()!-]/g, ' ')
    .trim();
  const words = plain ? plain.split(/\s+/).length : 0;
  return Math.max(1, Math.round(words / 220));
}

function sanitizeExcerpt(text, content) {
  const provided = String(text || '').trim();
  if (provided) return provided.slice(0, 320);
  const plain = String(content || '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > 180 ? `${plain.slice(0, 177).trim()}...` : plain;
}

function sanitizeImageUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  if (raw.startsWith('/') && !raw.startsWith('//')) return raw;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(raw)) return raw;
  return '';
}

function normalizeTags(tags, category) {
  let list = [];
  if (Array.isArray(tags)) list = tags;
  else if (typeof tags === 'string') list = tags.split(',');
  const cleaned = list
    .map((t) => String(t || '').trim())
    .filter(Boolean)
    .slice(0, 8);
  const unique = [...new Set(cleaned)];
  if (category && !unique.includes(category)) unique.unshift(category);
  return unique.length ? unique : ['Essays'];
}

function sortPosts(posts) {
  return [...posts].sort((a, b) => {
    const aTime = Date.parse(a.publishedAt || a.updatedAt || a.createdAt || 0);
    const bTime = Date.parse(b.publishedAt || b.updatedAt || b.createdAt || 0);
    return bTime - aTime;
  });
}

function canManagePost(user, post) {
  if (!user || !post) return false;
  if (user.role === 'admin') return true;
  return Boolean(post.authorId && post.authorId === user.id);
}

function enrichPost(post) {
  return {
    ...post,
    author: post.author || 'Editorial Desk',
    authorUsername: post.authorUsername || 'editorial'
  };
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildRssXml(req, settings, posts) {
  const proto = req.headers['x-forwarded-proto'] || 'http';
  const host = req.headers.host || `localhost:${PORT}`;
  const origin = `${proto}://${host}`;
  const published = sortPosts(posts.filter((p) => p.status === 'published')).slice(0, 40);

  const items = published
    .map((p) => {
      const link = `${origin}/#post/${encodeURIComponent(p.slug)}`;
      const pubDate = new Date(p.publishedAt || p.createdAt).toUTCString();
      return [
        '    <item>',
        `      <title>${escapeXml(p.title)}</title>`,
        `      <link>${escapeXml(link)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
        `      <pubDate>${escapeXml(pubDate)}</pubDate>`,
        `      <category>${escapeXml(p.category || 'Essays')}</category>`,
        `      <description>${escapeXml(p.excerpt || p.subtitle || '')}</description>`,
        '    </item>'
      ].join('\n');
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    '  <channel>',
    `    <title>${escapeXml(settings.siteName || 'Ajax')}</title>`,
    `    <link>${escapeXml(origin)}</link>`,
    `    <description>${escapeXml(settings.tagline || 'Independent essays and stories.')}</description>`,
    items,
    '  </channel>',
    '</rss>'
  ].join('\n');
}

function serveStaticFile(req, res, baseDir, relPath) {
  const decoded = decodeURIComponent(relPath.split('?')[0]);
  const safePath = path.resolve(baseDir, `.${decoded.startsWith('/') ? decoded : `/${decoded}`}`);
  const resolvedBase = path.resolve(baseDir);

  if (safePath !== resolvedBase && !safePath.startsWith(`${resolvedBase}${path.sep}`)) {
    sendText(res, 403, 'Forbidden');
    return true;
  }

  let target = safePath;
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
    target = path.join(target, 'index.html');
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    return false;
  }

  const ext = path.extname(target).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const stat = fs.statSync(target);
  const isImage = contentType.startsWith('image/');

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'Cache-Control': isImage ? 'public, max-age=86400' : 'no-cache',
    ...baseSecurityHeaders()
  });

  if (req.method === 'HEAD') {
    res.end();
    return true;
  }
  fs.createReadStream(target).pipe(res);
  return true;
}

/* --------------------------------------------------------------------------
   API Router
   -------------------------------------------------------------------------- */

async function handleApi(req, res, urlObj) {
  const pathname = urlObj.pathname;
  const method = req.method;
  const ip = getClientIp(req);

  if (pathname === '/api/status' && method === 'GET') {
    const user = getCurrentUser(req);
    const users = readJson(USERS_FILE, []);
    return sendJson(res, 200, {
      mode: 'server',
      multiUser: true,
      allowSignup: true,
      userCount: users.length,
      user: sanitizeSelfUser(user),
      version: '2.0.0'
    });
  }

  /* --- Auth --- */
  if (pathname === '/api/auth/me' && method === 'GET') {
    const user = getCurrentUser(req);
    return sendJson(res, 200, { user: sanitizeSelfUser(user) });
  }

  if (pathname === '/api/auth/register' && method === 'POST') {
    if (!checkRateLimit(`reg:${ip}`, 10, 15 * 60 * 1000)) {
      return sendJson(res, 429, { error: 'Too many signup attempts. Please wait a few minutes.' });
    }
    const body = await parseJsonBody(req);
    const name = String(body.name || '').trim().slice(0, 60);
    const username = normalizeUsername(body.username);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const bio = String(body.bio || '').trim().slice(0, 400);

    if (name.length < 2) return sendJson(res, 400, { error: 'Please enter your display name (at least 2 characters).' });
    if (!isValidUsername(username)) {
      return sendJson(res, 400, { error: 'Username must be 3–24 characters using letters, numbers, dashes, or underscores.' });
    }
    if (username === 'editorial' || username === 'admin' || username === 'ajax') {
      return sendJson(res, 400, { error: 'That username is reserved. Please pick another.' });
    }
    if (!isValidEmail(email)) return sendJson(res, 400, { error: 'Please enter a valid email address.' });
    if (password.length < 8) return sendJson(res, 400, { error: 'Password must be at least 8 characters long.' });

    const users = readJson(USERS_FILE, []);
    if (users.some((u) => u.email === email)) {
      return sendJson(res, 409, { error: 'An account with this email already exists. Try signing in.' });
    }
    if (users.some((u) => u.username === username)) {
      return sendJson(res, 409, { error: 'That username is already taken. Please choose another.' });
    }

    const { salt, hash } = hashPassword(password);
    const isAdmin = users.length === 0 || (ADMIN_EMAIL && email === ADMIN_EMAIL);
    const newUser = {
      id: `usr-${crypto.randomBytes(6).toString('hex')}`,
      name,
      username,
      email,
      passwordHash: hash,
      salt,
      bio,
      role: isAdmin ? 'admin' : 'member',
      createdAt: new Date().toISOString()
    };

    users.push(newUser);
    writeJsonAtomic(USERS_FILE, users);

    const token = createSession(newUser.id);
    return sendJson(
      res,
      201,
      { user: sanitizeSelfUser(newUser) },
      { 'Set-Cookie': makeSessionCookie(req, token) }
    );
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    if (!checkRateLimit(`login:${ip}`, 15, 15 * 60 * 1000)) {
      return sendJson(res, 429, { error: 'Too many login attempts. Please wait a few minutes.' });
    }
    const body = await parseJsonBody(req);
    const identifier = String(body.email || body.identifier || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!identifier || !password) {
      return sendJson(res, 400, { error: 'Please enter your email/username and password.' });
    }

    const users = readJson(USERS_FILE, []);
    const user = users.find((u) => u.email === identifier || u.username === identifier);
    if (!user || !verifyPassword(password, user.salt, user.passwordHash)) {
      return sendJson(res, 401, { error: 'Invalid email/username or password.' });
    }

    const token = createSession(user.id);
    return sendJson(
      res,
      200,
      { user: sanitizeSelfUser(user) },
      { 'Set-Cookie': makeSessionCookie(req, token) }
    );
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    const cookies = parseCookies(req);
    destroySession(cookies[SESSION_COOKIE]);
    return sendJson(
      res,
      200,
      { ok: true },
      { 'Set-Cookie': makeSessionCookie(req, '', 0) }
    );
  }

  if (pathname === '/api/auth/profile' && method === 'PUT') {
    const user = requireUser(req, res);
    if (!user) return;
    const body = await parseJsonBody(req);
    const name = String(body.name ?? user.name).trim().slice(0, 60);
    const bio = String(body.bio ?? user.bio ?? '').trim().slice(0, 400);
    if (name.length < 2) return sendJson(res, 400, { error: 'Display name must be at least 2 characters.' });

    const users = readJson(USERS_FILE, []);
    const idx = users.findIndex((u) => u.id === user.id);
    if (idx === -1) return sendJson(res, 404, { error: 'Account not found.' });
    users[idx] = { ...users[idx], name, bio };
    writeJsonAtomic(USERS_FILE, users);

    // Keep author display name in sync on that user's posts
    const posts = readJson(POSTS_FILE, []);
    let changed = false;
    for (const p of posts) {
      if (p.authorId === user.id && p.author !== name) {
        p.author = name;
        changed = true;
      }
    }
    if (changed) writeJsonAtomic(POSTS_FILE, posts);

    return sendJson(res, 200, { user: sanitizeSelfUser(users[idx]) });
  }

  /* --- Public Authors --- */
  if (pathname === '/api/authors' && method === 'GET') {
    const users = readJson(USERS_FILE, []);
    const posts = readJson(POSTS_FILE, []).filter((p) => p.status === 'published');
    const authors = users
      .map((u) => {
        const pubCount = posts.filter((p) => p.authorId === u.id).length;
        return { ...sanitizePublicAuthor(u), postCount: pubCount };
      })
      .sort((a, b) => b.postCount - a.postCount || a.name.localeCompare(b.name));
    return sendJson(res, 200, { authors });
  }

  const authorMatch = pathname.match(/^\/api\/authors\/([^/]+)$/);
  if (authorMatch && method === 'GET') {
    const username = decodeURIComponent(authorMatch[1]).toLowerCase();
    const posts = readJson(POSTS_FILE, []).filter((p) => p.status === 'published');

    if (username === 'editorial') {
      const settings = { ...DEFAULT_SETTINGS, ...readJson(SETTINGS_FILE, {}) };
      const editorialPosts = sortPosts(
        posts.filter((p) => !p.authorId || p.authorUsername === 'editorial')
      ).map(enrichPost);
      return sendJson(res, 200, {
        author: {
          id: 'editorial',
          name: settings.authorName || 'Editorial Desk',
          username: 'editorial',
          bio: settings.authorBio || '',
          role: 'admin',
          postCount: editorialPosts.length
        },
        posts: editorialPosts
      });
    }

    const users = readJson(USERS_FILE, []);
    const found = users.find((u) => u.username === username);
    if (!found) return sendJson(res, 404, { error: 'Writer not found.' });
    const authorPosts = sortPosts(posts.filter((p) => p.authorId === found.id)).map(enrichPost);
    return sendJson(res, 200, {
      author: { ...sanitizePublicAuthor(found), postCount: authorPosts.length },
      posts: authorPosts
    });
  }

  /* --- Site Settings --- */
  if (pathname === '/api/settings' && method === 'GET') {
    const settings = { ...DEFAULT_SETTINGS, ...readJson(SETTINGS_FILE, {}) };
    return sendJson(res, 200, settings);
  }

  if (pathname === '/api/settings' && method === 'PUT') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const body = await parseJsonBody(req);
    const current = { ...DEFAULT_SETTINGS, ...readJson(SETTINGS_FILE, {}) };
    const updated = {
      siteName: String(body.siteName ?? current.siteName).trim().slice(0, 80) || 'Ajax',
      tagline: String(body.tagline ?? current.tagline).trim().slice(0, 220),
      authorName: String(body.authorName ?? current.authorName).trim().slice(0, 80) || 'Editorial Desk',
      authorRole: String(body.authorRole ?? current.authorRole).trim().slice(0, 80),
      authorBio: String(body.authorBio ?? current.authorBio).trim().slice(0, 600),
      aboutBody: String(body.aboutBody ?? current.aboutBody).trim().slice(0, 8000),
      footerNote: String(body.footerNote ?? current.footerNote).trim().slice(0, 220)
    };
    writeJsonAtomic(SETTINGS_FILE, updated);
    return sendJson(res, 200, updated);
  }

  /* --- Posts --- */
  if (pathname === '/api/posts' && method === 'GET') {
    const user = getCurrentUser(req);
    let posts = readJson(POSTS_FILE, []).map(enrichPost);
    const mine = urlObj.searchParams.get('mine') === '1';

    if (mine) {
      if (!user) return sendJson(res, 401, { error: 'Please sign in to view your posts.', authRequired: true });
      posts = user.role === 'admin' ? posts : posts.filter((p) => p.authorId === user.id);
    } else {
      posts = posts.filter((p) => p.status === 'published');
    }

    const authorParam = (urlObj.searchParams.get('author') || '').trim().toLowerCase();
    if (authorParam) {
      posts = posts.filter((p) => (p.authorUsername || 'editorial').toLowerCase() === authorParam);
    }
    const tag = (urlObj.searchParams.get('tag') || '').trim().toLowerCase();
    if (tag && tag !== 'all') {
      posts = posts.filter(
        (p) =>
          String(p.category || '').toLowerCase() === tag ||
          (Array.isArray(p.tags) && p.tags.some((t) => t.toLowerCase() === tag))
      );
    }
    const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
    if (q) {
      posts = posts.filter((p) =>
        [p.title, p.subtitle, p.excerpt, p.category, p.author, p.content, ...(p.tags || [])]
          .join(' ')
          .toLowerCase()
          .includes(q)
      );
    }
    return sendJson(res, 200, { posts: sortPosts(posts) });
  }

  if (pathname === '/api/posts' && method === 'POST') {
    const user = requireUser(req, res);
    if (!user) return;
    const body = await parseJsonBody(req);
    const title = String(body.title || '').trim();
    const content = String(body.content || '').trim();
    if (!title) return sendJson(res, 400, { error: 'A post title is required.' });
    if (!content) return sendJson(res, 400, { error: 'Post content cannot be empty.' });

    const posts = readJson(POSTS_FILE, []);
    const status = body.status === 'draft' ? 'draft' : 'published';
    const featured = user.role === 'admin' && Boolean(body.featured);
    const now = new Date().toISOString();
    const id = `post-${crypto.randomBytes(6).toString('hex')}`;
    const slug = ensureUniqueSlug(posts, body.slug || title);
    const category = String(body.category || 'Essays').trim().slice(0, 40) || 'Essays';

    if (featured) {
      posts.forEach((p) => { p.featured = false; });
    }

    const post = {
      id,
      slug,
      title: title.slice(0, 180),
      subtitle: String(body.subtitle || '').trim().slice(0, 300),
      excerpt: sanitizeExcerpt(body.excerpt, content),
      category,
      tags: normalizeTags(body.tags, category),
      author: user.name,
      authorId: user.id,
      authorUsername: user.username,
      coverImage: sanitizeImageUrl(body.coverImage),
      coverCaption: String(body.coverCaption || '').trim().slice(0, 220),
      content,
      status,
      featured,
      likes: 0,
      readTime: computeReadTime(content),
      createdAt: now,
      updatedAt: now,
      publishedAt: status === 'published' ? now : null,
      comments: []
    };

    posts.unshift(post);
    writeJsonAtomic(POSTS_FILE, posts);
    return sendJson(res, 201, { post });
  }

  const postMatch = pathname.match(/^\/api\/posts\/([^/]+)$/);
  if (postMatch) {
    const identifier = decodeURIComponent(postMatch[1]);
    const posts = readJson(POSTS_FILE, []);
    const index = posts.findIndex((p) => p.id === identifier || p.slug === identifier);
    const user = getCurrentUser(req);

    if (method === 'GET') {
      if (index === -1) return sendJson(res, 404, { error: 'Post not found.' });
      const post = enrichPost(posts[index]);
      if (post.status !== 'published' && !canManagePost(user, post)) {
        return sendJson(res, 404, { error: 'Post not found.' });
      }
      return sendJson(res, 200, { post });
    }

    if (method === 'PUT') {
      if (!user) return sendJson(res, 401, { error: 'Please sign in to edit posts.', authRequired: true });
      if (index === -1) return sendJson(res, 404, { error: 'Post not found.' });
      const current = posts[index];
      if (!canManagePost(user, current)) {
        return sendJson(res, 403, { error: 'You can only edit your own posts.' });
      }

      const body = await parseJsonBody(req);
      const title = String(body.title ?? current.title).trim();
      const content = String(body.content ?? current.content).trim();
      if (!title) return sendJson(res, 400, { error: 'A post title is required.' });
      if (!content) return sendJson(res, 400, { error: 'Post content cannot be empty.' });

      const status = body.status === 'draft' ? 'draft' : body.status === 'published' ? 'published' : current.status;
      const featured =
        user.role === 'admin'
          ? body.featured === undefined ? current.featured : Boolean(body.featured)
          : current.featured;
      const category = String(body.category ?? current.category ?? 'Essays').trim().slice(0, 40) || 'Essays';
      const now = new Date().toISOString();

      if (featured) {
        posts.forEach((p, idx) => {
          if (idx !== index) p.featured = false;
        });
      }

      const nextSlug =
        body.slug && String(body.slug).trim()
          ? ensureUniqueSlug(posts, body.slug, current.id)
          : current.slug;

      const updated = {
        ...current,
        slug: nextSlug,
        title: title.slice(0, 180),
        subtitle: String(body.subtitle ?? current.subtitle ?? '').trim().slice(0, 300),
        excerpt: sanitizeExcerpt(body.excerpt, content),
        category,
        tags: body.tags !== undefined ? normalizeTags(body.tags, category) : current.tags,
        coverImage: body.coverImage !== undefined ? sanitizeImageUrl(body.coverImage) : current.coverImage,
        coverCaption: String(body.coverCaption ?? current.coverCaption ?? '').trim().slice(0, 220),
        content,
        status,
        featured,
        readTime: computeReadTime(content),
        updatedAt: now,
        publishedAt: status === 'published' ? current.publishedAt || now : null
      };

      posts[index] = updated;
      writeJsonAtomic(POSTS_FILE, posts);
      return sendJson(res, 200, { post: enrichPost(updated) });
    }

    if (method === 'DELETE') {
      if (!user) return sendJson(res, 401, { error: 'Please sign in to delete posts.', authRequired: true });
      if (index === -1) return sendJson(res, 404, { error: 'Post not found.' });
      if (!canManagePost(user, posts[index])) {
        return sendJson(res, 403, { error: 'You can only delete your own posts.' });
      }
      const [removed] = posts.splice(index, 1);
      writeJsonAtomic(POSTS_FILE, posts);
      return sendJson(res, 200, { deleted: removed.id });
    }
  }

  const likeMatch = pathname.match(/^\/api\/posts\/([^/]+)\/like$/);
  if (likeMatch && method === 'POST') {
    const identifier = decodeURIComponent(likeMatch[1]);
    const body = await parseJsonBody(req);
    const delta = body.action === 'unlike' ? -1 : 1;
    const posts = readJson(POSTS_FILE, []);
    const post = posts.find((p) => p.id === identifier || p.slug === identifier);
    if (!post || post.status !== 'published') return sendJson(res, 404, { error: 'Post not found.' });
    post.likes = Math.max(0, (Number(post.likes) || 0) + delta);
    writeJsonAtomic(POSTS_FILE, posts);
    return sendJson(res, 200, { likes: post.likes });
  }

  const commentListMatch = pathname.match(/^\/api\/posts\/([^/]+)\/comments$/);
  if (commentListMatch && method === 'POST') {
    if (!checkRateLimit(`cmt:${ip}`, 20, 10 * 60 * 1000)) {
      return sendJson(res, 429, { error: 'Too many responses sent recently. Please pause a moment.' });
    }
    const identifier = decodeURIComponent(commentListMatch[1]);
    const body = await parseJsonBody(req);
    const currentUser = getCurrentUser(req);
    const author = (currentUser ? currentUser.name : String(body.author || '').trim()).slice(0, 60);
    const text = String(body.body || '').trim().slice(0, 1500);
    if (!author) return sendJson(res, 400, { error: 'Please share your name.' });
    if (!text) return sendJson(res, 400, { error: 'Comment cannot be empty.' });

    const posts = readJson(POSTS_FILE, []);
    const post = posts.find((p) => p.id === identifier || p.slug === identifier);
    if (!post || post.status !== 'published') return sendJson(res, 404, { error: 'Post not found.' });

    const comment = {
      id: `cmt-${crypto.randomBytes(5).toString('hex')}`,
      author,
      authorId: currentUser ? currentUser.id : null,
      authorUsername: currentUser ? currentUser.username : null,
      body: text,
      createdAt: new Date().toISOString()
    };
    post.comments = Array.isArray(post.comments) ? post.comments : [];
    post.comments.push(comment);
    writeJsonAtomic(POSTS_FILE, posts);
    return sendJson(res, 201, { comment, comments: post.comments });
  }

  const commentDeleteMatch = pathname.match(/^\/api\/posts\/([^/]+)\/comments\/([^/]+)$/);
  if (commentDeleteMatch && method === 'DELETE') {
    const user = requireUser(req, res);
    if (!user) return;
    const identifier = decodeURIComponent(commentDeleteMatch[1]);
    const commentId = decodeURIComponent(commentDeleteMatch[2]);
    const posts = readJson(POSTS_FILE, []);
    const post = posts.find((p) => p.id === identifier || p.slug === identifier);
    if (!post) return sendJson(res, 404, { error: 'Post not found.' });
    const target = (post.comments || []).find((c) => c.id === commentId);
    if (!target) return sendJson(res, 404, { error: 'Comment not found.' });
    if (!canManagePost(user, post) && target.authorId !== user.id) {
      return sendJson(res, 403, { error: 'You cannot remove this comment.' });
    }
    post.comments = (post.comments || []).filter((c) => c.id !== commentId);
    writeJsonAtomic(POSTS_FILE, posts);
    return sendJson(res, 200, { ok: true, comments: post.comments });
  }

  /* --- Cover Image Upload --- */
  if (pathname === '/api/upload' && method === 'POST') {
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkRateLimit(`upload:${user.id}`, 20, 15 * 60 * 1000)) {
      return sendJson(res, 429, { error: 'Upload limit reached. Please wait a few minutes.' });
    }
    const body = await parseJsonBody(req);
    const dataUrl = String(body.dataUrl || '');
    const match = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return sendJson(res, 400, { error: 'Please upload a valid JPG, PNG, WebP, or GIF image.' });
    const ext = IMAGE_EXTENSIONS[match[1]];
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > MAX_UPLOAD_BYTES) return sendJson(res, 413, { error: 'Image must be smaller than 6 MB.' });
    const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
    fs.writeFileSync(path.join(UPLOADS_DIR, filename), buffer);
    return sendJson(res, 201, { url: `/uploads/${filename}` });
  }

  /* --- Newsletter --- */
  if (pathname === '/api/subscribe' && method === 'POST') {
    if (!checkRateLimit(`sub:${ip}`, 10, 15 * 60 * 1000)) {
      return sendJson(res, 429, { error: 'Too many requests. Please try again shortly.' });
    }
    const body = await parseJsonBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    if (!isValidEmail(email)) return sendJson(res, 400, { error: 'Please enter a valid email address.' });
    const subscribers = readJson(SUBSCRIBERS_FILE, []);
    if (!subscribers.some((s) => s.email === email)) {
      subscribers.push({ email, subscribedAt: new Date().toISOString() });
      writeJsonAtomic(SUBSCRIBERS_FILE, subscribers);
    }
    return sendJson(res, 201, { ok: true, count: subscribers.length });
  }

  if (pathname === '/api/subscribers' && method === 'GET') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const subscribers = readJson(SUBSCRIBERS_FILE, []);
    return sendJson(res, 200, { count: subscribers.length, subscribers });
  }

  /* --- Admin Backup / Restore --- */
  if (pathname === '/api/export' && method === 'GET') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      settings: { ...DEFAULT_SETTINGS, ...readJson(SETTINGS_FILE, {}) },
      posts: readJson(POSTS_FILE, [])
    };
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="ajax-blog-backup.json"',
      ...baseSecurityHeaders()
    });
    res.end(JSON.stringify(payload, null, 2));
    return;
  }

  if (pathname === '/api/import' && method === 'POST') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const body = await parseJsonBody(req);
    if (!Array.isArray(body.posts)) {
      return sendJson(res, 400, { error: 'Backup file must contain a posts array.' });
    }
    const existing = readJson(POSTS_FILE, []);
    const mergedMap = new Map(existing.map((p) => [p.id, p]));
    let importedCount = 0;

    for (const raw of body.posts) {
      if (!raw || !raw.title || !raw.content) continue;
      const id = String(raw.id || `post-${crypto.randomBytes(6).toString('hex')}`);
      const slug = ensureUniqueSlug([...mergedMap.values()], raw.slug || raw.title, id);
      const category = String(raw.category || 'Essays').trim().slice(0, 40) || 'Essays';
      const now = new Date().toISOString();
      mergedMap.set(id, {
        id,
        slug,
        title: String(raw.title).trim().slice(0, 180),
        subtitle: String(raw.subtitle || '').trim().slice(0, 300),
        excerpt: sanitizeExcerpt(raw.excerpt, raw.content),
        category,
        tags: normalizeTags(raw.tags, category),
        author: String(raw.author || admin.name).trim().slice(0, 80),
        authorId: raw.authorId || admin.id,
        authorUsername: raw.authorUsername || admin.username,
        coverImage: sanitizeImageUrl(raw.coverImage),
        coverCaption: String(raw.coverCaption || '').trim().slice(0, 220),
        content: String(raw.content),
        status: raw.status === 'draft' ? 'draft' : 'published',
        featured: Boolean(raw.featured),
        likes: Math.max(0, Number(raw.likes) || 0),
        readTime: computeReadTime(raw.content),
        createdAt: raw.createdAt || now,
        updatedAt: raw.updatedAt || now,
        publishedAt: raw.status === 'draft' ? null : raw.publishedAt || now,
        comments: Array.isArray(raw.comments) ? raw.comments : []
      });
      importedCount += 1;
    }

    const updatedPosts = sortPosts([...mergedMap.values()]);
    writeJsonAtomic(POSTS_FILE, updatedPosts);
    return sendJson(res, 200, { imported: importedCount, total: updatedPosts.length });
  }

  return sendJson(res, 404, { error: 'API endpoint not found.' });
}

ensureStorage();

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    if (pathname === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) {
      return sendJson(res, 200, { ok: true });
    }

    if (pathname.startsWith('/api/')) {
      return await handleApi(req, res, urlObj);
    }

    if (pathname === '/rss.xml' && (req.method === 'GET' || req.method === 'HEAD')) {
      const settings = { ...DEFAULT_SETTINGS, ...readJson(SETTINGS_FILE, {}) };
      const posts = readJson(POSTS_FILE, []);
      return sendText(res, 200, buildRssXml(req, settings, posts), 'application/rss+xml; charset=utf-8');
    }

    if (pathname.startsWith('/uploads/') && (req.method === 'GET' || req.method === 'HEAD')) {
      const rel = pathname.slice('/uploads/'.length);
      if (serveStaticFile(req, res, UPLOADS_DIR, rel)) return;
      return sendText(res, 404, 'Not Found');
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      if (serveStaticFile(req, res, PUBLIC_DIR, pathname === '/' ? '/index.html' : pathname)) {
        return;
      }
      if (!path.extname(pathname) && serveStaticFile(req, res, PUBLIC_DIR, '/index.html')) {
        return;
      }
    }

    return sendText(res, 404, 'Not Found');
  } catch (err) {
    const status = err.statusCode || 500;
    console.error('[Ajax Server Error]', err);
    if (!res.headersSent) {
      return sendJson(res, status, { error: status >= 500 ? 'Internal server error.' : err.message });
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Ajax community blog running at http://localhost:${PORT}`);
  console.log(`Data directory: ${DATA_DIR}`);
  console.log('Open free signup: ENABLED (first account becomes admin)');
});
