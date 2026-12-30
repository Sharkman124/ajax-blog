'use strict';

const SESSION_COOKIE = 'ajax_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PBKDF2_ITERATIONS = 100000; // Max supported in Cloudflare Workers production Web Crypto
const MAX_UPLOAD_BYTES = 1.5 * 1024 * 1024; // 1.5 MB per uploaded image in D1

const DEFAULT_SETTINGS = {
  siteName: 'Ajax',
  tagline: 'An open publication for essays, field notes, and independent voices.',
  authorName: 'Editorial Desk',
  authorRole: 'Ajax Editors',
  authorBio:
    'Ajax is an open space where anyone can join for free, write in Markdown, and share stories with readers around the world.',
  aboutBody:
    'Ajax was built for writing that deserves room to breathe. Anyone can create a free account and publish essays, notes, and ideas directly alongside other independent writers.\n\n## Open to every writer\n\n- **Join for free** — create an account in seconds and claim your personal author page.\n- **Distraction-free publishing** — write in Markdown with a live preview, cover imagery, and drafts.\n- **Real readership** — share links, collect responses, and keep your writing accessible through RSS.',
  footerNote: 'Written and published by independent voices on Ajax.'
};

const IMAGE_EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif'
};

function securityHeaders() {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin'
  };
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...securityHeaders(),
      ...extraHeaders
    }
  });
}

function textResponse(content, status = 200, contentType = 'text/plain; charset=utf-8', extraHeaders = {}) {
  return new Response(content, {
    status,
    headers: {
      'Content-Type': contentType,
      ...securityHeaders(),
      ...extraHeaders
    }
  });
}

async function readJsonBody(request) {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    const err = new Error('Invalid JSON body.');
    err.status = 400;
    throw err;
  }
}

/* --------------------------------------------------------------------------
   Web Crypto Helpers (PBKDF2 100k, SHA-256 token hashing, timing-safe eq)
   -------------------------------------------------------------------------- */

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

function hexToBytes(hex) {
  const arr = new Uint8Array(hex.length / 2);
  for (let i = 0; i < arr.length; i++) arr[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return arr;
}

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function timingSafeEqualHex(aHex, bHex) {
  if (typeof aHex !== 'string' || typeof bHex !== 'string' || aHex.length !== bHex.length) return false;
  let diff = 0;
  for (let i = 0; i < aHex.length; i++) diff |= aHex.charCodeAt(i) ^ bHex.charCodeAt(i);
  return diff === 0;
}

async function sha256Hex(value) {
  const data = new TextEncoder().encode(String(value));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

async function derivePbkdf2Hex(password, saltBytes, iterations = PBKDF2_ITERATIONS) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(password)),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations,
      hash: 'SHA-256'
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

async function hashPassword(password) {
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const hash = await derivePbkdf2Hex(password, saltBytes, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToHex(saltBytes)}$${hash}`;
}

async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Math.min(PBKDF2_ITERATIONS, Number(parts[1]) || 0);
  if (!iterations) return false;
  const saltBytes = hexToBytes(parts[2]);
  const derived = await derivePbkdf2Hex(password, saltBytes, iterations);
  return timingSafeEqualHex(derived, parts[3]);
}

function randomId(prefix, byteLen = 6) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return `${prefix}-${bytesToHex(bytes)}`;
}

/* --------------------------------------------------------------------------
   Cookies & Sessions
   -------------------------------------------------------------------------- */

function parseCookies(request) {
  const header = request.headers.get('Cookie') || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

function buildSessionCookie(request, token, maxAgeSeconds = Math.floor(SESSION_TTL_MS / 1000)) {
  const url = new URL(request.url);
  const isHttps = url.protocol === 'https:' || request.headers.get('X-Forwarded-Proto') === 'https';
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

async function createSession(db, userId) {
  const rawBytes = new Uint8Array(32);
  crypto.getRandomValues(rawBytes);
  const token = bytesToBase64Url(rawBytes);
  const tokenHash = await sha256Hex(token);
  const now = Date.now();
  await db
    .prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(tokenHash, userId, now, now + SESSION_TTL_MS)
    .run();
  return token;
}

async function getCurrentUser(request, db) {
  const token = parseCookies(request)[SESSION_COOKIE];
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await db
    .prepare(
      `SELECT u.id, u.name, u.username, u.email, u.bio, u.role, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`
    )
    .bind(tokenHash, Date.now())
    .first();
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    username: row.username,
    email: row.email,
    bio: row.bio || '',
    role: row.role || 'member',
    createdAt: row.created_at
  };
}

function sanitizePublicAuthor(row) {
  return {
    id: row.id,
    name: row.name,
    username: row.username,
    bio: row.bio || '',
    role: row.role || 'member',
    createdAt: row.created_at || row.createdAt,
    postCount: Number(row.post_count ?? row.postCount ?? 0)
  };
}

/* --------------------------------------------------------------------------
   Rate Limiting (D1-backed)
   -------------------------------------------------------------------------- */

async function checkRateLimit(db, bucket, maxHits, windowMs) {
  const now = Date.now();
  const row = await db.prepare('SELECT count, reset_at FROM rate_limits WHERE bucket = ?').bind(bucket).first();
  if (!row || now > row.reset_at) {
    await db
      .prepare(
        'INSERT INTO rate_limits (bucket, count, reset_at) VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET count = 1, reset_at = excluded.reset_at'
      )
      .bind(bucket, now + windowMs)
      .run();
    return true;
  }
  if (row.count >= maxHits) return false;
  await db.prepare('UPDATE rate_limits SET count = count + 1 WHERE bucket = ?').bind(bucket).run();
  return true;
}

function getClientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim() ||
    'unknown'
  );
}

/* --------------------------------------------------------------------------
   Validation & Post Helpers
   -------------------------------------------------------------------------- */

function normalizeUsername(raw) {
  return String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 24);
}

function isValidUsername(u) {
  return /^[a-z0-9][a-z0-9_-]{2,23}$/.test(u);
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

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

async function ensureUniqueSlug(db, desired, ignoreId = null) {
  const base = slugify(desired);
  let candidate = base;
  let counter = 2;
  while (true) {
    const existing = ignoreId
      ? await db.prepare('SELECT id FROM posts WHERE slug = ? AND id != ?').bind(candidate, ignoreId).first()
      : await db.prepare('SELECT id FROM posts WHERE slug = ?').bind(candidate).first();
    if (!existing) return candidate;
    candidate = `${base}-${counter++}`;
  }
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
  const cleaned = list.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 8);
  const unique = [...new Set(cleaned)];
  if (category && !unique.includes(category)) unique.unshift(category);
  return unique.length ? unique : ['Essays'];
}

function canManagePost(user, post) {
  if (!user || !post) return false;
  if (user.role === 'admin') return true;
  return Boolean(post.authorId && post.authorId === user.id);
}

function mapPostRow(row, comments = []) {
  let tags = ['Essays'];
  try {
    const parsed = JSON.parse(row.tags_json || '[]');
    if (Array.isArray(parsed) && parsed.length) tags = parsed;
  } catch {
    tags = [row.category || 'Essays'];
  }
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    subtitle: row.subtitle || '',
    excerpt: row.excerpt || '',
    category: row.category || 'Essays',
    tags,
    author: row.author_name || 'Editorial Desk',
    authorId: row.author_id || null,
    authorUsername: row.author_username || 'editorial',
    coverImage: row.cover_image || '',
    coverCaption: row.cover_caption || '',
    content: row.content || '',
    status: row.status === 'published' ? 'published' : 'draft',
    featured: Boolean(row.featured),
    likes: Number(row.likes) || 0,
    readTime: Number(row.read_time) || 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at || null,
    comments
  };
}

function mapCommentRow(row) {
  return {
    id: row.id,
    author: row.author,
    authorId: row.author_id || null,
    authorUsername: row.author_username || null,
    body: row.body,
    createdAt: row.created_at
  };
}

async function fetchCommentsForPost(db, postId) {
  const { results } = await db
    .prepare('SELECT id, author, author_id, author_username, body, created_at FROM comments WHERE post_id = ? ORDER BY created_at ASC')
    .bind(postId)
    .all();
  return (results || []).map(mapCommentRow);
}

async function fetchSettings(db) {
  const { results } = await db.prepare('SELECT key, value FROM settings').all();
  const out = { ...DEFAULT_SETTINGS };
  for (const row of results || []) {
    if (row.key in out) out[row.key] = row.value;
  }
  return out;
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildRssXml(origin, settings, posts) {
  const items = posts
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

/* --------------------------------------------------------------------------
   API Handler
   -------------------------------------------------------------------------- */

async function handleApi(request, env, url) {
  const db = env.DB;
  const pathname = url.pathname;
  const method = request.method;
  const ip = getClientIp(request);
  const adminEmail = String(env.AJAX_ADMIN_EMAIL || '').trim().toLowerCase();

  if (pathname === '/api/status' && method === 'GET') {
    const [user, countRow] = await Promise.all([
      getCurrentUser(request, db),
      db.prepare('SELECT COUNT(*) AS count FROM users').first()
    ]);
    return jsonResponse({
      mode: 'server',
      runtime: 'cloudflare-workers-d1',
      multiUser: true,
      allowSignup: true,
      userCount: Number(countRow?.count || 0),
      user,
      version: '2.0.0'
    });
  }

  /* --- Auth --- */
  if (pathname === '/api/auth/me' && method === 'GET') {
    return jsonResponse({ user: await getCurrentUser(request, db) });
  }

  if (pathname === '/api/auth/register' && method === 'POST') {
    if (!(await checkRateLimit(db, `reg:${ip}`, 10, 15 * 60 * 1000))) {
      return jsonResponse({ error: 'Too many signup attempts. Please wait a few minutes.' }, 429);
    }
    const body = await readJsonBody(request);
    const name = String(body.name || '').trim().slice(0, 60);
    const username = normalizeUsername(body.username);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const bio = String(body.bio || '').trim().slice(0, 400);

    if (name.length < 2) return jsonResponse({ error: 'Please enter your display name (at least 2 characters).' }, 400);
    if (!isValidUsername(username)) {
      return jsonResponse({ error: 'Username must be 3–24 characters using letters, numbers, dashes, or underscores.' }, 400);
    }
    if (username === 'editorial' || username === 'admin' || username === 'ajax') {
      return jsonResponse({ error: 'That username is reserved. Please pick another.' }, 400);
    }
    if (!isValidEmail(email)) return jsonResponse({ error: 'Please enter a valid email address.' }, 400);
    if (password.length < 8) return jsonResponse({ error: 'Password must be at least 8 characters long.' }, 400);

    const existingEmail = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
    if (existingEmail) return jsonResponse({ error: 'An account with this email already exists. Try signing in.' }, 409);

    const existingUser = await db.prepare('SELECT id FROM users WHERE username = ?').bind(username).first();
    if (existingUser) return jsonResponse({ error: 'That username is already taken. Please choose another.' }, 409);

    const countRow = await db.prepare('SELECT COUNT(*) AS count FROM users').first();
    const isAdmin = Number(countRow?.count || 0) === 0 || (Boolean(adminEmail) && email === adminEmail);

    const id = randomId('usr');
    const role = isAdmin ? 'admin' : 'member';
    const createdAt = new Date().toISOString();
    const passwordHash = await hashPassword(password);

    await db
      .prepare(
        'INSERT INTO users (id, name, username, email, password_hash, bio, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(id, name, username, email, passwordHash, bio, role, createdAt)
      .run();

    const token = await createSession(db, id);
    return jsonResponse(
      { user: { id, name, username, email, bio, role, createdAt } },
      201,
      { 'Set-Cookie': buildSessionCookie(request, token) }
    );
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    if (!(await checkRateLimit(db, `login:${ip}`, 15, 15 * 60 * 1000))) {
      return jsonResponse({ error: 'Too many login attempts. Please wait a few minutes.' }, 429);
    }
    const body = await readJsonBody(request);
    const identifier = String(body.email || body.identifier || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!identifier || !password) {
      return jsonResponse({ error: 'Please enter your email/username and password.' }, 400);
    }

    const user = await db
      .prepare('SELECT id, name, username, email, password_hash, bio, role, created_at FROM users WHERE email = ? OR username = ?')
      .bind(identifier, identifier)
      .first();

    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return jsonResponse({ error: 'Invalid email/username or password.' }, 401);
    }

    const token = await createSession(db, user.id);
    return jsonResponse(
      {
        user: {
          id: user.id,
          name: user.name,
          username: user.username,
          email: user.email,
          bio: user.bio || '',
          role: user.role || 'member',
          createdAt: user.created_at
        }
      },
      200,
      { 'Set-Cookie': buildSessionCookie(request, token) }
    );
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    const token = parseCookies(request)[SESSION_COOKIE];
    if (token) {
      const tokenHash = await sha256Hex(token);
      await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    }
    return jsonResponse({ ok: true }, 200, { 'Set-Cookie': buildSessionCookie(request, '', 0) });
  }

  if (pathname === '/api/auth/profile' && method === 'PUT') {
    const user = await getCurrentUser(request, db);
    if (!user) return jsonResponse({ error: 'Please sign in to continue.', authRequired: true }, 401);
    const body = await readJsonBody(request);
    const name = String(body.name ?? user.name).trim().slice(0, 60);
    const bio = String(body.bio ?? user.bio ?? '').trim().slice(0, 400);
    if (name.length < 2) return jsonResponse({ error: 'Display name must be at least 2 characters.' }, 400);

    await db.batch([
      db.prepare('UPDATE users SET name = ?, bio = ? WHERE id = ?').bind(name, bio, user.id),
      db.prepare('UPDATE posts SET author_name = ? WHERE author_id = ?').bind(name, user.id)
    ]);

    return jsonResponse({ user: { ...user, name, bio } });
  }

  /* --- Authors --- */
  if (pathname === '/api/authors' && method === 'GET') {
    const { results } = await db
      .prepare(
        `SELECT u.id, u.name, u.username, u.bio, u.role, u.created_at,
                COUNT(p.id) AS post_count
         FROM users u
         LEFT JOIN posts p ON p.author_id = u.id AND p.status = 'published'
         GROUP BY u.id
         ORDER BY post_count DESC, u.name ASC`
      )
      .all();
    return jsonResponse({ authors: (results || []).map(sanitizePublicAuthor) });
  }

  const authorMatch = pathname.match(/^\/api\/authors\/([^/]+)$/);
  if (authorMatch && method === 'GET') {
    const username = decodeURIComponent(authorMatch[1]).toLowerCase();
    if (username === 'editorial') {
      const [settings, postsRes] = await Promise.all([
        fetchSettings(db),
        db
          .prepare(
            "SELECT * FROM posts WHERE status = 'published' AND (author_id IS NULL OR author_username = 'editorial') ORDER BY COALESCE(published_at, updated_at) DESC"
          )
          .all()
      ]);
      const posts = (postsRes.results || []).map((r) => mapPostRow(r));
      return jsonResponse({
        author: {
          id: 'editorial',
          name: settings.authorName || 'Editorial Desk',
          username: 'editorial',
          bio: settings.authorBio || '',
          role: 'admin',
          postCount: posts.length
        },
        posts
      });
    }

    const found = await db
      .prepare('SELECT id, name, username, bio, role, created_at FROM users WHERE username = ?')
      .bind(username)
      .first();
    if (!found) return jsonResponse({ error: 'Writer not found.' }, 404);

    const { results } = await db
      .prepare(
        "SELECT * FROM posts WHERE status = 'published' AND author_id = ? ORDER BY COALESCE(published_at, updated_at) DESC"
      )
      .bind(found.id)
      .all();
    const posts = (results || []).map((r) => mapPostRow(r));
    return jsonResponse({ author: sanitizePublicAuthor({ ...found, post_count: posts.length }), posts });
  }

  /* --- Settings --- */
  if (pathname === '/api/settings' && method === 'GET') {
    return jsonResponse(await fetchSettings(db));
  }

  if (pathname === '/api/settings' && method === 'PUT') {
    const user = await getCurrentUser(request, db);
    if (!user) return jsonResponse({ error: 'Please sign in to continue.', authRequired: true }, 401);
    if (user.role !== 'admin') return jsonResponse({ error: 'Admin access required.' }, 403);

    const body = await readJsonBody(request);
    const current = await fetchSettings(db);
    const updated = {
      siteName: String(body.siteName ?? current.siteName).trim().slice(0, 80) || 'Ajax',
      tagline: String(body.tagline ?? current.tagline).trim().slice(0, 220),
      authorName: String(body.authorName ?? current.authorName).trim().slice(0, 80) || 'Editorial Desk',
      authorRole: String(body.authorRole ?? current.authorRole).trim().slice(0, 80),
      authorBio: String(body.authorBio ?? current.authorBio).trim().slice(0, 600),
      aboutBody: String(body.aboutBody ?? current.aboutBody).trim().slice(0, 8000),
      footerNote: String(body.footerNote ?? current.footerNote).trim().slice(0, 220)
    };

    await db.batch(
      Object.entries(updated).map(([key, value]) =>
        db
          .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
          .bind(key, String(value))
      )
    );
    return jsonResponse(updated);
  }

  /* --- Posts --- */
  if (pathname === '/api/posts' && method === 'GET') {
    const user = await getCurrentUser(request, db);
    const mine = url.searchParams.get('mine') === '1';
    let stmt;

    if (mine) {
      if (!user) return jsonResponse({ error: 'Please sign in to view your posts.', authRequired: true }, 401);
      stmt =
        user.role === 'admin'
          ? db.prepare('SELECT * FROM posts ORDER BY COALESCE(published_at, updated_at) DESC')
          : db
              .prepare('SELECT * FROM posts WHERE author_id = ? ORDER BY COALESCE(published_at, updated_at) DESC')
              .bind(user.id);
    } else {
      stmt = db.prepare("SELECT * FROM posts WHERE status = 'published' ORDER BY COALESCE(published_at, updated_at) DESC");
    }

    const { results } = await stmt.all();
    let posts = (results || []).map((r) => mapPostRow(r));

    const authorParam = (url.searchParams.get('author') || '').trim().toLowerCase();
    if (authorParam) {
      posts = posts.filter((p) => (p.authorUsername || 'editorial').toLowerCase() === authorParam);
    }
    const tag = (url.searchParams.get('tag') || '').trim().toLowerCase();
    if (tag && tag !== 'all') {
      posts = posts.filter(
        (p) =>
          p.category.toLowerCase() === tag || p.tags.some((t) => String(t).toLowerCase() === tag)
      );
    }
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    if (q) {
      posts = posts.filter((p) =>
        [p.title, p.subtitle, p.excerpt, p.category, p.author, p.content, ...(p.tags || [])]
          .join(' ')
          .toLowerCase()
          .includes(q)
      );
    }
    return jsonResponse({ posts });
  }

  if (pathname === '/api/posts' && method === 'POST') {
    const user = await getCurrentUser(request, db);
    if (!user) return jsonResponse({ error: 'Please sign in to publish.', authRequired: true }, 401);

    const body = await readJsonBody(request);
    const title = String(body.title || '').trim();
    const content = String(body.content || '').trim();
    if (!title) return jsonResponse({ error: 'A post title is required.' }, 400);
    if (!content) return jsonResponse({ error: 'Post content cannot be empty.' }, 400);

    const status = body.status === 'draft' ? 'draft' : 'published';
    const featured = user.role === 'admin' && Boolean(body.featured) ? 1 : 0;
    const now = new Date().toISOString();
    const id = randomId('post');
    const slug = await ensureUniqueSlug(db, body.slug || title);
    const category = String(body.category || 'Essays').trim().slice(0, 40) || 'Essays';
    const tags = normalizeTags(body.tags, category);
    const subtitle = String(body.subtitle || '').trim().slice(0, 300);
    const excerpt = sanitizeExcerpt(body.excerpt, content);
    const coverImage = sanitizeImageUrl(body.coverImage);
    const coverCaption = String(body.coverCaption || '').trim().slice(0, 220);
    const readTime = computeReadTime(content);
    const publishedAt = status === 'published' ? now : null;

    const stmts = [];
    if (featured) stmts.push(db.prepare('UPDATE posts SET featured = 0'));
    stmts.push(
      db
        .prepare(
          `INSERT INTO posts (
            id, slug, title, subtitle, excerpt, category, tags_json,
            author_name, author_id, author_username, cover_image, cover_caption,
            content, status, featured, likes, read_time, created_at, updated_at, published_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
        )
        .bind(
          id,
          slug,
          title.slice(0, 180),
          subtitle,
          excerpt,
          category,
          JSON.stringify(tags),
          user.name,
          user.id,
          user.username,
          coverImage,
          coverCaption,
          content,
          status,
          featured,
          readTime,
          now,
          now,
          publishedAt
        )
    );
    await db.batch(stmts);

    const created = await db.prepare('SELECT * FROM posts WHERE id = ?').bind(id).first();
    return jsonResponse({ post: mapPostRow(created, []) }, 201);
  }

  const postMatch = pathname.match(/^\/api\/posts\/([^/]+)$/);
  if (postMatch) {
    const identifier = decodeURIComponent(postMatch[1]);
    const row = await db.prepare('SELECT * FROM posts WHERE id = ? OR slug = ?').bind(identifier, identifier).first();
    const user = await getCurrentUser(request, db);

    if (method === 'GET') {
      if (!row) return jsonResponse({ error: 'Post not found.' }, 404);
      const post = mapPostRow(row);
      if (post.status !== 'published' && !canManagePost(user, post)) {
        return jsonResponse({ error: 'Post not found.' }, 404);
      }
      post.comments = await fetchCommentsForPost(db, row.id);
      return jsonResponse({ post });
    }

    if (method === 'PUT') {
      if (!user) return jsonResponse({ error: 'Please sign in to edit posts.', authRequired: true }, 401);
      if (!row) return jsonResponse({ error: 'Post not found.' }, 404);
      const current = mapPostRow(row);
      if (!canManagePost(user, current)) return jsonResponse({ error: 'You can only edit your own posts.' }, 403);

      const body = await readJsonBody(request);
      const title = String(body.title ?? current.title).trim();
      const content = String(body.content ?? current.content).trim();
      if (!title) return jsonResponse({ error: 'A post title is required.' }, 400);
      if (!content) return jsonResponse({ error: 'Post content cannot be empty.' }, 400);

      const status = body.status === 'draft' ? 'draft' : body.status === 'published' ? 'published' : current.status;
      const featured =
        user.role === 'admin'
          ? (body.featured === undefined ? current.featured : Boolean(body.featured))
            ? 1
            : 0
          : current.featured
            ? 1
            : 0;
      const category = String(body.category ?? current.category ?? 'Essays').trim().slice(0, 40) || 'Essays';
      const tags = body.tags !== undefined ? normalizeTags(body.tags, category) : current.tags;
      const nextSlug =
        body.slug && String(body.slug).trim() ? await ensureUniqueSlug(db, body.slug, current.id) : current.slug;
      const now = new Date().toISOString();
      const publishedAt = status === 'published' ? current.publishedAt || now : null;

      const stmts = [];
      if (featured) stmts.push(db.prepare('UPDATE posts SET featured = 0 WHERE id != ?').bind(current.id));
      stmts.push(
        db
          .prepare(
            `UPDATE posts SET
              slug = ?, title = ?, subtitle = ?, excerpt = ?, category = ?, tags_json = ?,
              cover_image = ?, cover_caption = ?, content = ?, status = ?, featured = ?,
              read_time = ?, updated_at = ?, published_at = ?
             WHERE id = ?`
          )
          .bind(
            nextSlug,
            title.slice(0, 180),
            String(body.subtitle ?? current.subtitle).trim().slice(0, 300),
            sanitizeExcerpt(body.excerpt, content),
            category,
            JSON.stringify(tags),
            body.coverImage !== undefined ? sanitizeImageUrl(body.coverImage) : current.coverImage,
            String(body.coverCaption ?? current.coverCaption).trim().slice(0, 220),
            content,
            status,
            featured,
            computeReadTime(content),
            now,
            publishedAt,
            current.id
          )
      );
      await db.batch(stmts);
      const updated = await db.prepare('SELECT * FROM posts WHERE id = ?').bind(current.id).first();
      return jsonResponse({ post: mapPostRow(updated, await fetchCommentsForPost(db, current.id)) });
    }

    if (method === 'DELETE') {
      if (!user) return jsonResponse({ error: 'Please sign in to delete posts.', authRequired: true }, 401);
      if (!row) return jsonResponse({ error: 'Post not found.' }, 404);
      const current = mapPostRow(row);
      if (!canManagePost(user, current)) return jsonResponse({ error: 'You can only delete your own posts.' }, 403);
      await db.batch([
        db.prepare('DELETE FROM comments WHERE post_id = ?').bind(row.id),
        db.prepare('DELETE FROM posts WHERE id = ?').bind(row.id)
      ]);
      return jsonResponse({ deleted: row.id });
    }
  }

  const likeMatch = pathname.match(/^\/api\/posts\/([^/]+)\/like$/);
  if (likeMatch && method === 'POST') {
    const identifier = decodeURIComponent(likeMatch[1]);
    const body = await readJsonBody(request);
    const delta = body.action === 'unlike' ? -1 : 1;
    const row = await db
      .prepare("SELECT id FROM posts WHERE (id = ? OR slug = ?) AND status = 'published'")
      .bind(identifier, identifier)
      .first();
    if (!row) return jsonResponse({ error: 'Post not found.' }, 404);
    const updated = await db
      .prepare('UPDATE posts SET likes = MAX(0, likes + ?) WHERE id = ? RETURNING likes')
      .bind(delta, row.id)
      .first();
    return jsonResponse({ likes: Number(updated?.likes || 0) });
  }

  const commentListMatch = pathname.match(/^\/api\/posts\/([^/]+)\/comments$/);
  if (commentListMatch && method === 'POST') {
    if (!(await checkRateLimit(db, `cmt:${ip}`, 20, 10 * 60 * 1000))) {
      return jsonResponse({ error: 'Too many responses sent recently. Please pause a moment.' }, 429);
    }
    const identifier = decodeURIComponent(commentListMatch[1]);
    const row = await db
      .prepare("SELECT id FROM posts WHERE (id = ? OR slug = ?) AND status = 'published'")
      .bind(identifier, identifier)
      .first();
    if (!row) return jsonResponse({ error: 'Post not found.' }, 404);

    const body = await readJsonBody(request);
    const currentUser = await getCurrentUser(request, db);
    const author = (currentUser ? currentUser.name : String(body.author || '').trim()).slice(0, 60);
    const text = String(body.body || '').trim().slice(0, 1500);
    if (!author) return jsonResponse({ error: 'Please share your name.' }, 400);
    if (!text) return jsonResponse({ error: 'Comment cannot be empty.' }, 400);

    const commentId = randomId('cmt', 5);
    const createdAt = new Date().toISOString();
    await db
      .prepare('INSERT INTO comments (id, post_id, author, author_id, author_username, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(commentId, row.id, author, currentUser ? currentUser.id : null, currentUser ? currentUser.username : null, text, createdAt)
      .run();

    const comments = await fetchCommentsForPost(db, row.id);
    const comment = comments.find((c) => c.id === commentId);
    return jsonResponse({ comment, comments }, 201);
  }

  const commentDelMatch = pathname.match(/^\/api\/posts\/([^/]+)\/comments\/([^/]+)$/);
  if (commentDelMatch && method === 'DELETE') {
    const user = await getCurrentUser(request, db);
    if (!user) return jsonResponse({ error: 'Please sign in to continue.', authRequired: true }, 401);
    const identifier = decodeURIComponent(commentDelMatch[1]);
    const commentId = decodeURIComponent(commentDelMatch[2]);
    const postRow = await db.prepare('SELECT id, author_id FROM posts WHERE id = ? OR slug = ?').bind(identifier, identifier).first();
    if (!postRow) return jsonResponse({ error: 'Post not found.' }, 404);
    const cmtRow = await db.prepare('SELECT id, author_id FROM comments WHERE id = ? AND post_id = ?').bind(commentId, postRow.id).first();
    if (!cmtRow) return jsonResponse({ error: 'Comment not found.' }, 404);
    if (user.role !== 'admin' && postRow.author_id !== user.id && cmtRow.author_id !== user.id) {
      return jsonResponse({ error: 'You cannot remove this comment.' }, 403);
    }
    await db.prepare('DELETE FROM comments WHERE id = ?').bind(commentId).run();
    return jsonResponse({ ok: true, comments: await fetchCommentsForPost(db, postRow.id) });
  }

  /* --- Cover Image Uploads (stored in D1, card-free!) --- */
  if (pathname === '/api/upload' && method === 'POST') {
    const user = await getCurrentUser(request, db);
    if (!user) return jsonResponse({ error: 'Please sign in to upload images.', authRequired: true }, 401);
    if (!(await checkRateLimit(db, `up:${user.id}`, 20, 15 * 60 * 1000))) {
      return jsonResponse({ error: 'Upload limit reached. Please wait a few minutes.' }, 429);
    }
    const body = await readJsonBody(request);
    const dataUrl = String(body.dataUrl || '');
    const match = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return jsonResponse({ error: 'Please upload a valid JPG, PNG, WebP, or GIF image.' }, 400);
    const approxBytes = Math.floor((match[2].length * 3) / 4);
    if (approxBytes > MAX_UPLOAD_BYTES) {
      return jsonResponse({ error: 'On the free tier, uploaded images must be under 1.5 MB (or paste an image URL).' }, 413);
    }
    const ext = IMAGE_EXTENSIONS[match[1]];
    const id = `${Date.now()}-${randomId('img', 4)}.${ext}`;
    await db
      .prepare('INSERT INTO uploads (id, mime_type, data_base64, user_id, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(id, match[1], match[2], user.id, new Date().toISOString())
      .run();
    return jsonResponse({ url: `/uploads/${id}` }, 201);
  }

  /* --- Newsletter --- */
  if (pathname === '/api/subscribe' && method === 'POST') {
    if (!(await checkRateLimit(db, `sub:${ip}`, 10, 15 * 60 * 1000))) {
      return jsonResponse({ error: 'Too many requests. Please try again shortly.' }, 429);
    }
    const body = await readJsonBody(request);
    const email = String(body.email || '').trim().toLowerCase();
    if (!isValidEmail(email)) return jsonResponse({ error: 'Please enter a valid email address.' }, 400);
    await db
      .prepare('INSERT OR IGNORE INTO subscribers (email, subscribed_at) VALUES (?, ?)')
      .bind(email, new Date().toISOString())
      .run();
    const countRow = await db.prepare('SELECT COUNT(*) AS count FROM subscribers').first();
    return jsonResponse({ ok: true, count: Number(countRow?.count || 0) }, 201);
  }

  if (pathname === '/api/subscribers' && method === 'GET') {
    const user = await getCurrentUser(request, db);
    if (!user) return jsonResponse({ error: 'Please sign in.', authRequired: true }, 401);
    if (user.role !== 'admin') return jsonResponse({ error: 'Admin access required.' }, 403);
    const { results } = await db.prepare('SELECT email, subscribed_at FROM subscribers ORDER BY subscribed_at DESC').all();
    return jsonResponse({ count: (results || []).length, subscribers: results || [] });
  }

  /* --- Admin Backup / Restore --- */
  if (pathname === '/api/export' && method === 'GET') {
    const user = await getCurrentUser(request, db);
    if (!user) return jsonResponse({ error: 'Please sign in.', authRequired: true }, 401);
    if (user.role !== 'admin') return jsonResponse({ error: 'Admin access required.' }, 403);
    const [settings, postsRes, commentsRes] = await Promise.all([
      fetchSettings(db),
      db.prepare('SELECT * FROM posts ORDER BY COALESCE(published_at, updated_at) DESC').all(),
      db.prepare('SELECT * FROM comments ORDER BY created_at ASC').all()
    ]);
    const commentsByPost = new Map();
    for (const c of commentsRes.results || []) {
      const list = commentsByPost.get(c.post_id) || [];
      list.push(mapCommentRow(c));
      commentsByPost.set(c.post_id, list);
    }
    const posts = (postsRes.results || []).map((r) => mapPostRow(r, commentsByPost.get(r.id) || []));
    return new Response(JSON.stringify({ exportedAt: new Date().toISOString(), settings, posts }, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="ajax-blog-backup.json"',
        ...securityHeaders()
      }
    });
  }

  if (pathname === '/api/import' && method === 'POST') {
    const user = await getCurrentUser(request, db);
    if (!user) return jsonResponse({ error: 'Please sign in.', authRequired: true }, 401);
    if (user.role !== 'admin') return jsonResponse({ error: 'Admin access required.' }, 403);
    const body = await readJsonBody(request);
    if (!Array.isArray(body.posts)) return jsonResponse({ error: 'Backup file must contain a posts array.' }, 400);

    let imported = 0;
    for (const raw of body.posts) {
      if (!raw || !raw.title || !raw.content) continue;
      const id = String(raw.id || randomId('post'));
      const slug = await ensureUniqueSlug(db, raw.slug || raw.title, id);
      const category = String(raw.category || 'Essays').trim().slice(0, 40) || 'Essays';
      const now = new Date().toISOString();
      const status = raw.status === 'draft' ? 'draft' : 'published';
      await db
        .prepare(
          `INSERT INTO posts (
            id, slug, title, subtitle, excerpt, category, tags_json,
            author_name, author_id, author_username, cover_image, cover_caption,
            content, status, featured, likes, read_time, created_at, updated_at, published_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            slug=excluded.slug, title=excluded.title, subtitle=excluded.subtitle,
            excerpt=excluded.excerpt, category=excluded.category, tags_json=excluded.tags_json,
            cover_image=excluded.cover_image, cover_caption=excluded.cover_caption,
            content=excluded.content, status=excluded.status, featured=excluded.featured,
            read_time=excluded.read_time, updated_at=excluded.updated_at, published_at=excluded.published_at`
        )
        .bind(
          id,
          slug,
          String(raw.title).trim().slice(0, 180),
          String(raw.subtitle || '').trim().slice(0, 300),
          sanitizeExcerpt(raw.excerpt, raw.content),
          category,
          JSON.stringify(normalizeTags(raw.tags, category)),
          String(raw.author || user.name).trim().slice(0, 80),
          raw.authorId || user.id,
          raw.authorUsername || user.username,
          sanitizeImageUrl(raw.coverImage),
          String(raw.coverCaption || '').trim().slice(0, 220),
          String(raw.content),
          status,
          raw.featured ? 1 : 0,
          Math.max(0, Number(raw.likes) || 0),
          computeReadTime(raw.content),
          raw.createdAt || now,
          raw.updatedAt || now,
          status === 'draft' ? null : raw.publishedAt || now
        )
        .run();
      imported += 1;
    }
    const countRow = await db.prepare('SELECT COUNT(*) AS count FROM posts').first();
    return jsonResponse({ imported, total: Number(countRow?.count || 0) });
  }

  return jsonResponse({ error: 'API endpoint not found.' }, 404);
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const pathname = url.pathname;

      if (pathname === '/healthz') {
        return jsonResponse({ ok: true, runtime: 'cloudflare-workers-d1' });
      }

      if (pathname.startsWith('/api/')) {
        return await handleApi(request, env, url);
      }

      if (pathname === '/rss.xml') {
        const [settings, postsRes] = await Promise.all([
          fetchSettings(env.DB),
          env.DB
            .prepare("SELECT * FROM posts WHERE status = 'published' ORDER BY COALESCE(published_at, updated_at) DESC LIMIT 40")
            .all()
        ]);
        const posts = (postsRes.results || []).map((r) => mapPostRow(r));
        return textResponse(buildRssXml(url.origin, settings, posts), 200, 'application/rss+xml; charset=utf-8');
      }

      if (pathname.startsWith('/uploads/')) {
        const id = decodeURIComponent(pathname.slice('/uploads/'.length));
        const row = await env.DB.prepare('SELECT mime_type, data_base64 FROM uploads WHERE id = ?').bind(id).first();
        if (!row) return textResponse('Not Found', 404);
        const bytes = base64ToBytes(row.data_base64);
        return new Response(bytes, {
          status: 200,
          headers: {
            'Content-Type': row.mime_type,
            'Cache-Control': 'public, max-age=31536000, immutable',
            ...securityHeaders()
          }
        });
      }

      return env.ASSETS.fetch(request);
    } catch (err) {
      const status = err && err.status ? err.status : 500;
      console.error('[Ajax Worker Error]', err);
      return jsonResponse({ error: status >= 500 ? 'Internal server error.' : err.message }, status);
    }
  }
};
