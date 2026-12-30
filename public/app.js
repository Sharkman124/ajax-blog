/* Ajax — Multi-User Editorial Blogging Client */
(function () {
  'use strict';

  const STORAGE_KEYS = {
    theme: 'ajax_theme',
    bookmarks: 'ajax_bookmarks',
    likes: 'ajax_likes',
    fallbackPosts: 'ajax_local_posts',
    fallbackSettings: 'ajax_local_settings'
  };

  const COVER_PRESETS = [
    { label: 'Sunlit Desk', url: '/images/hero-studio.jpg' },
    { label: 'Desert Dunes', url: '/images/desert-light.jpg' },
    { label: 'Print Journals', url: '/images/print-journals.jpg' },
    { label: 'Foggy Coast', url: '/images/coastal-morning.jpg' }
  ];

  const DEFAULT_SETTINGS = {
    siteName: 'Ajax',
    tagline: 'An open publication for essays, field notes, and independent voices.',
    authorName: 'Editorial Desk',
    authorRole: 'Ajax Editors',
    authorBio: 'Ajax is an open space where anyone can join for free, write in Markdown, and share stories with readers around the world.',
    aboutBody: 'Welcome to Ajax — an open publication built for writing that deserves room to breathe.',
    footerNote: 'Written and published by independent voices on Ajax.'
  };

  const esc = (s) => window.AjaxMarkdown.escapeHtml(s);
  const renderMd = (s) => window.AjaxMarkdown.render(s);

  const state = {
    serverMode: false,
    user: null,
    userCount: 0,
    settings: { ...DEFAULT_SETTINGS },
    posts: [],
    studioPosts: [],
    activeTopic: 'All',
    sortBy: 'newest',
    bookmarks: readStorageJson(STORAGE_KEYS.bookmarks, []),
    likedIds: readStorageJson(STORAGE_KEYS.likes, []),
    editorMode: 'split',
    studioManageFilter: 'all',
    editingPostId: null,
    currentRoute: 'home'
  };

  function readStorageJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeStorageJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore storage quota errors
    }
  }

  function getEl(id) {
    return document.getElementById(id);
  }

  function showToast(message, isError = false) {
    const region = getEl('toast-region');
    if (!region) return;
    const toast = document.createElement('div');
    toast.className = `toast${isError ? ' is-error' : ''}`;
    toast.textContent = message;
    region.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.2s ease';
      setTimeout(() => toast.remove(), 220);
    }, 3000);
  }

  function formatDate(iso) {
    if (!iso) return 'Unpublished';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return 'Recently';
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  }

  function estimateReadTime(text) {
    const plain = String(text || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[#>*_`~\[\]()!-]/g, ' ')
      .trim();
    const words = plain ? plain.split(/\s+/).length : 0;
    return { words, minutes: Math.max(1, Math.round(words / 220)) };
  }

  function getInitial(name) {
    const trimmed = String(name || 'A').trim();
    return trimmed ? trimmed[0].toUpperCase() : 'A';
  }

  function sanitizeImageUrl(url) {
    const raw = String(url || '').trim();
    if (!raw) return '';
    if (raw.startsWith('/') && !raw.startsWith('//')) return raw;
    if (/^https?:\/\//i.test(raw)) return raw;
    if (/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(raw)) return raw;
    return '';
  }

  function sortPosts(list, mode = 'newest') {
    const copy = [...list];
    if (mode === 'likes') return copy.sort((a, b) => (b.likes || 0) - (a.likes || 0));
    if (mode === 'quick') return copy.sort((a, b) => (a.readTime || 1) - (b.readTime || 1));
    return copy.sort((a, b) => {
      const aTime = Date.parse(a.publishedAt || a.updatedAt || a.createdAt || 0);
      const bTime = Date.parse(b.publishedAt || b.updatedAt || b.createdAt || 0);
      return bTime - aTime;
    });
  }

  function isAdmin() {
    return Boolean(state.user && state.user.role === 'admin');
  }

  function canEditPost(post) {
    if (!state.user || !post) return false;
    if (isAdmin()) return true;
    return Boolean(post.authorId && post.authorId === state.user.id);
  }

  /* --------------------------------------------------------------------------
     Theme
     -------------------------------------------------------------------------- */
  function initTheme() {
    const stored = localStorage.getItem(STORAGE_KEYS.theme);
    const preferred = stored || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', preferred);
  }

  function toggleTheme() {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(STORAGE_KEYS.theme, next);
  }

  /* --------------------------------------------------------------------------
     API Wrapper
     -------------------------------------------------------------------------- */
  async function apiFetch(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    const response = await fetch(url, {
      ...options,
      credentials: 'same-origin',
      headers
    });
    const contentType = response.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await response.json() : null;
    if (!response.ok) {
      const err = new Error((data && data.error) || `Request failed (${response.status})`);
      err.status = response.status;
      err.authRequired = Boolean(data && data.authRequired);
      throw err;
    }
    return data;
  }

  async function bootstrapData() {
    try {
      const status = await apiFetch('/api/status');
      state.serverMode = status.mode === 'server';
      state.user = status.user || null;
      state.userCount = Number(status.userCount) || 0;

      const [settings, postsRes] = await Promise.all([
        apiFetch('/api/settings'),
        apiFetch('/api/posts')
      ]);
      state.settings = { ...DEFAULT_SETTINGS, ...settings };
      state.posts = postsRes.posts || [];
      if (state.user) {
        const mineRes = await apiFetch('/api/posts?mine=1');
        state.studioPosts = mineRes.posts || [];
      } else {
        state.studioPosts = [];
      }
    } catch {
      state.serverMode = false;
      state.settings = { ...DEFAULT_SETTINGS, ...readStorageJson(STORAGE_KEYS.fallbackSettings, {}) };
      const local = readStorageJson(STORAGE_KEYS.fallbackPosts, []);
      state.studioPosts = Array.isArray(local) ? local : [];
      state.posts = sortPosts(state.studioPosts.filter((p) => p.status === 'published'));
    }

    applyBrandSettings();
    renderAccountActions();
    updateSavedCounter();
  }

  async function refreshPosts() {
    if (state.serverMode) {
      const pubRes = await apiFetch('/api/posts');
      state.posts = pubRes.posts || [];
      if (state.user) {
        const mineRes = await apiFetch('/api/posts?mine=1');
        state.studioPosts = mineRes.posts || [];
      } else {
        state.studioPosts = [];
      }
    } else {
      state.posts = sortPosts(state.studioPosts.filter((p) => p.status === 'published'));
      writeStorageJson(STORAGE_KEYS.fallbackPosts, state.studioPosts);
    }
    updateSavedCounter();
  }

  function applyBrandSettings() {
    const name = state.settings.siteName || 'Ajax';
    getEl('brand-wordmark').textContent = name;
    getEl('footer-wordmark').textContent = name;
    getEl('footer-note').textContent = state.settings.footerNote || `Written and published by independent voices on ${name}.`;
    getEl('footer-copyright').textContent = `© ${new Date().getFullYear()} ${name}`;
    getEl('footer-mode').textContent = state.serverMode ? 'Open Community Publication' : 'Local Preview Mode';
    document.title = `${name} — Essays, Notes & Independent Voices`;
  }

  function renderAccountActions() {
    const box = getEl('account-actions');
    if (!box) return;

    if (state.user) {
      box.innerHTML = `
        <a href="#studio" class="btn btn-primary btn-sm" id="nav-write-btn">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 20h9"></path>
            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"></path>
          </svg>
          <span>Write</span>
        </a>
        <a href="#studio/profile" class="account-chip" title="${esc(state.user.name)} (@${esc(state.user.username)})">
          <span class="account-chip-avatar">${esc(getInitial(state.user.name))}</span>
          <span class="account-chip-name">${esc(state.user.name.split(' ')[0])}</span>
        </a>
      `;
    } else {
      box.innerHTML = `
        <button type="button" class="btn btn-ghost btn-sm" id="nav-signin-btn">Sign in</button>
        <button type="button" class="btn btn-primary btn-sm" id="nav-join-btn">Join free</button>
      `;
      getEl('nav-signin-btn').addEventListener('click', () => openAuthModal('login'));
      getEl('nav-join-btn').addEventListener('click', () => openAuthModal('register'));
    }
  }

  function updateSavedCounter() {
    const valid = state.bookmarks.filter((id) => state.posts.some((p) => p.id === id));
    const badge = getEl('saved-count');
    if (badge) {
      badge.textContent = String(valid.length);
      badge.hidden = valid.length === 0;
    }
  }

  /* --------------------------------------------------------------------------
     Auth Modal (Free Signup + Sign In)
     -------------------------------------------------------------------------- */
  function openAuthModal(initialMode = 'login') {
    return new Promise((resolve) => {
      const modal = getEl('auth-modal');
      const form = getEl('auth-form');
      const tabLogin = getEl('auth-tab-login');
      const tabRegister = getEl('auth-tab-register');
      const extraFields = getEl('register-fields');
      const titleEl = getEl('auth-modal-title');
      const copyEl = getEl('auth-modal-copy');
      const emailLabel = getEl('auth-email-label');
      const emailInput = getEl('auth-email-input');
      const nameInput = getEl('auth-name-input');
      const usernameInput = getEl('auth-username-input');
      const passwordInput = getEl('auth-password-input');
      const submitBtn = getEl('auth-submit-btn');
      const cancelBtn = getEl('auth-cancel-btn');
      const errorEl = getEl('auth-error');

      let mode = initialMode;

      function applyMode(next) {
        mode = next;
        const isReg = mode === 'register';
        tabLogin.classList.toggle('is-active', !isReg);
        tabRegister.classList.toggle('is-active', isReg);
        extraFields.hidden = !isReg;
        nameInput.required = isReg;
        usernameInput.required = isReg;
        titleEl.textContent = isReg ? 'Join Ajax for free' : 'Welcome back';
        copyEl.textContent = isReg
          ? state.userCount === 0
            ? 'Create the first account to become the Ajax admin and publish stories.'
            : 'Create your free writer account to draft, publish, and share stories on Ajax.'
          : 'Sign in to write, edit, and publish your stories on Ajax.';
        emailLabel.textContent = isReg ? 'Email address' : 'Email or username';
        emailInput.type = isReg ? 'email' : 'text';
        emailInput.placeholder = isReg ? 'you@example.com' : 'you@example.com or username';
        passwordInput.autocomplete = isReg ? 'new-password' : 'current-password';
        submitBtn.textContent = isReg ? 'Create free account' : 'Sign in';
        errorEl.hidden = true;
        errorEl.textContent = '';
      }

      function onTabLogin() { applyMode('login'); }
      function onTabRegister() { applyMode('register'); }

      function onNameInput() {
        if (mode === 'register' && !usernameInput.dataset.touched) {
          usernameInput.value = nameInput.value
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '')
            .slice(0, 20);
        }
      }
      function onUserTouch() {
        usernameInput.dataset.touched = '1';
      }

      function cleanup(result) {
        modal.hidden = true;
        form.removeEventListener('submit', onSubmit);
        cancelBtn.removeEventListener('click', onCancel);
        tabLogin.removeEventListener('click', onTabLogin);
        tabRegister.removeEventListener('click', onTabRegister);
        nameInput.removeEventListener('input', onNameInput);
        usernameInput.removeEventListener('input', onUserTouch);
        resolve(result);
      }

      async function onSubmit(event) {
        event.preventDefault();
        errorEl.hidden = true;
        submitBtn.disabled = true;

        try {
          if (!state.serverMode) {
            throw new Error('Account signup requires running the Ajax server (node server.js).');
          }
          const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
          const payload =
            mode === 'register'
              ? {
                  name: nameInput.value.trim(),
                  username: usernameInput.value.trim(),
                  email: emailInput.value.trim(),
                  password: passwordInput.value
                }
              : {
                  email: emailInput.value.trim(),
                  password: passwordInput.value
                };

          const res = await apiFetch(endpoint, {
            method: 'POST',
            body: JSON.stringify(payload)
          });
          state.user = res.user;
          if (mode === 'register') state.userCount += 1;
          await refreshPosts();
          renderAccountActions();
          showToast(
            mode === 'register'
              ? `Welcome to Ajax, ${state.user.name}!`
              : `Signed in as ${state.user.name}.`
          );
          cleanup(true);
        } catch (err) {
          errorEl.textContent = err.message || 'Authentication failed.';
          errorEl.hidden = false;
        } finally {
          submitBtn.disabled = false;
        }
      }

      function onCancel() {
        cleanup(false);
      }

      form.reset();
      delete usernameInput.dataset.touched;
      applyMode(initialMode);
      modal.hidden = false;

      tabLogin.addEventListener('click', onTabLogin);
      tabRegister.addEventListener('click', onTabRegister);
      nameInput.addEventListener('input', onNameInput);
      usernameInput.addEventListener('input', onUserTouch);
      form.addEventListener('submit', onSubmit);
      cancelBtn.addEventListener('click', onCancel);

      setTimeout(() => (mode === 'register' ? nameInput : emailInput).focus(), 40);
    });
  }

  function confirmDialog({ title, message, confirmLabel = 'Delete' }) {
    return new Promise((resolve) => {
      const modal = getEl('confirm-modal');
      getEl('confirm-title').textContent = title;
      getEl('confirm-message').textContent = message;
      const okBtn = getEl('confirm-ok-btn');
      const cancelBtn = getEl('confirm-cancel-btn');
      okBtn.textContent = confirmLabel;
      modal.hidden = false;

      function close(value) {
        modal.hidden = true;
        okBtn.removeEventListener('click', onOk);
        cancelBtn.removeEventListener('click', onCancel);
        resolve(value);
      }
      function onOk() { close(true); }
      function onCancel() { close(false); }

      okBtn.addEventListener('click', onOk);
      cancelBtn.addEventListener('click', onCancel);
    });
  }

  /* --------------------------------------------------------------------------
     Search Modal
     -------------------------------------------------------------------------- */
  function openSearch() {
    const modal = getEl('search-modal');
    const input = getEl('search-input');
    modal.hidden = false;
    input.value = '';
    renderSearchResults('');
    setTimeout(() => input.focus(), 40);
  }

  function closeSearch() {
    getEl('search-modal').hidden = true;
  }

  function renderSearchResults(query) {
    const container = getEl('search-results');
    const q = query.trim().toLowerCase();
    const matches = state.posts.filter((p) => {
      if (!q) return true;
      return [p.title, p.subtitle, p.excerpt, p.category, p.author, p.content, ...(p.tags || [])]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });

    if (!matches.length) {
      container.innerHTML = `<div class="search-empty">No stories matched “${esc(query)}”.</div>`;
      return;
    }

    container.innerHTML = matches
      .slice(0, 8)
      .map(
        (p) => `
        <a href="#post/${encodeURIComponent(p.slug)}" class="search-result-item" data-close-search>
          <div class="search-result-title">${esc(p.title)}</div>
          <div class="search-result-meta">${esc(p.author || 'Editorial Desk')} · ${esc(p.category || 'Essays')} · ${p.readTime || 1} min read</div>
        </a>`
      )
      .join('');

    container.querySelectorAll('[data-close-search]').forEach((el) => {
      el.addEventListener('click', closeSearch);
    });
  }

  /* --------------------------------------------------------------------------
     Bookmarks & Likes
     -------------------------------------------------------------------------- */
  function toggleBookmark(postId) {
    const idx = state.bookmarks.indexOf(postId);
    let added = false;
    if (idx === -1) {
      state.bookmarks.push(postId);
      added = true;
    } else {
      state.bookmarks.splice(idx, 1);
    }
    writeStorageJson(STORAGE_KEYS.bookmarks, state.bookmarks);
    updateSavedCounter();
    showToast(added ? 'Saved to your reading list.' : 'Removed from saved stories.');
    return added;
  }

  async function toggleLike(post) {
    const alreadyLiked = state.likedIds.includes(post.id);
    const action = alreadyLiked ? 'unlike' : 'like';
    if (alreadyLiked) {
      state.likedIds = state.likedIds.filter((id) => id !== post.id);
      post.likes = Math.max(0, (post.likes || 0) - 1);
    } else {
      state.likedIds.push(post.id);
      post.likes = (post.likes || 0) + 1;
    }
    writeStorageJson(STORAGE_KEYS.likes, state.likedIds);

    if (state.serverMode) {
      try {
        const res = await apiFetch(`/api/posts/${encodeURIComponent(post.id)}/like`, {
          method: 'POST',
          body: JSON.stringify({ action })
        });
        post.likes = res.likes;
      } catch {
        // Keep optimistic UI
      }
    }
    return { liked: !alreadyLiked, count: post.likes };
  }

  /* --------------------------------------------------------------------------
     Routing
     -------------------------------------------------------------------------- */
  function setActiveNav(key) {
    document.querySelectorAll('[data-nav]').forEach((el) => {
      el.classList.toggle('is-active', el.getAttribute('data-nav') === key);
    });
  }

  async function handleRoute() {
    const hash = window.location.hash.replace(/^#/, '') || 'home';
    const progressEl = getEl('reading-progress');
    if (progressEl) progressEl.style.width = '0%';

    if (hash === 'home' || hash === '') {
      state.currentRoute = 'home';
      setActiveNav('home');
      document.title = `${state.settings.siteName || 'Ajax'} — Essays, Notes & Independent Voices`;
      renderHomeView();
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }

    if (hash === 'writers') {
      state.currentRoute = 'writers';
      setActiveNav('writers');
      document.title = `Writers — ${state.settings.siteName || 'Ajax'}`;
      await renderWritersView();
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }

    if (hash.startsWith('author/')) {
      const username = decodeURIComponent(hash.slice(7));
      state.currentRoute = 'author';
      setActiveNav('writers');
      await renderAuthorProfileView(username);
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }

    if (hash === 'saved') {
      state.currentRoute = 'saved';
      setActiveNav('saved');
      document.title = `Saved Stories — ${state.settings.siteName || 'Ajax'}`;
      renderSavedView();
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }

    if (hash === 'about') {
      state.currentRoute = 'about';
      setActiveNav('about');
      document.title = `About — ${state.settings.siteName || 'Ajax'}`;
      renderAboutView();
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }

    if (hash.startsWith('post/')) {
      const slug = decodeURIComponent(hash.slice(5));
      state.currentRoute = 'post';
      setActiveNav('');
      await renderArticleView(slug);
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }

    if (hash === 'studio' || hash.startsWith('studio/')) {
      if (!state.user) {
        const ok = await openAuthModal('register');
        if (!ok) {
          window.location.hash = '#home';
          return;
        }
      }
      state.currentRoute = 'studio';
      setActiveNav('');
      const parts = hash.split('/');
      const sub = parts[1] || 'write';
      if (sub === 'edit' && parts[2]) renderStudioView('write', decodeURIComponent(parts[2]));
      else if (sub === 'posts') renderStudioView('posts');
      else if (sub === 'profile') renderStudioView('profile');
      else if (sub === 'settings' && isAdmin()) renderStudioView('settings');
      else renderStudioView('write', null);
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }

    window.location.hash = '#home';
  }

  /* --------------------------------------------------------------------------
     Shared Card Template
     -------------------------------------------------------------------------- */
  function buildStoryCardHtml(post) {
    const isBookmarked = state.bookmarks.includes(post.id);
    const isLiked = state.likedIds.includes(post.id);
    const cover = sanitizeImageUrl(post.coverImage);
    const initial = esc(getInitial(post.title));
    const authorName = post.author || 'Editorial Desk';
    const authorUser = post.authorUsername || 'editorial';

    return `
      <article class="story-card">
        <a href="#post/${encodeURIComponent(post.slug)}" class="story-card-media">
          ${
            cover
              ? `<img src="${esc(cover)}" alt="${esc(post.title)}" loading="lazy" />`
              : `<div class="story-card-media-placeholder">${initial}</div>`
          }
        </a>
        <div class="story-card-category">${esc(post.category || 'Essays')}</div>
        <h3 class="story-card-title">
          <a href="#post/${encodeURIComponent(post.slug)}">${esc(post.title)}</a>
        </h3>
        <p class="story-card-excerpt">${esc(post.excerpt || post.subtitle || '')}</p>
        <div class="story-card-footer">
          <div class="story-card-stats">
            <a href="#author/${encodeURIComponent(authorUser)}" class="author-link">${esc(authorName)}</a>
            <span>·</span>
            <span>${post.readTime || 1} min</span>
          </div>
          <div class="card-icon-actions">
            <button type="button" class="mini-action-btn ${isLiked ? 'is-active' : ''}" data-like-id="${esc(post.id)}" aria-label="Like story">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="${isLiked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M12 20.5s-7.5-4.7-9.5-9.2C1.2 8.2 3.1 4.5 6.8 4.5c2 0 3.7 1.1 5.2 2.8 1.5-1.7 3.2-2.8 5.2-2.8 3.7 0 5.6 3.7 4.3 6.8-2 4.5-9.5 9.2-9.5 9.2Z"></path>
              </svg>
              <span>${post.likes || 0}</span>
            </button>
            <button type="button" class="mini-action-btn ${isBookmarked ? 'is-active' : ''}" data-bookmark-id="${esc(post.id)}" aria-label="Save story">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="${isBookmarked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M6 3.5h12a1 1 0 0 1 1 1V21l-7-4-7 4V4.5a1 1 0 0 1 1-1Z"></path>
              </svg>
            </button>
          </div>
        </div>
      </article>
    `;
  }

  function bindCardActions(root) {
    root.querySelectorAll('[data-bookmark-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-bookmark-id');
        const active = toggleBookmark(id);
        btn.classList.toggle('is-active', active);
        const svg = btn.querySelector('svg');
        if (svg) svg.setAttribute('fill', active ? 'currentColor' : 'none');
        if (state.currentRoute === 'saved' && !active) renderSavedView();
      });
    });

    root.querySelectorAll('[data-like-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-like-id');
        const post = state.posts.find((p) => p.id === id);
        if (!post) return;
        const result = await toggleLike(post);
        btn.classList.toggle('is-active', result.liked);
        const svg = btn.querySelector('svg');
        if (svg) svg.setAttribute('fill', result.liked ? 'currentColor' : 'none');
        const span = btn.querySelector('span');
        if (span) span.textContent = String(result.count);
      });
    });
  }

  /* --------------------------------------------------------------------------
     HOME VIEW
     -------------------------------------------------------------------------- */
  function getTopics() {
    const set = new Set();
    state.posts.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return ['All', ...set];
  }

  function renderHomeView() {
    const main = getEl('app-main');
    const published = state.posts;
    const topics = getTopics();
    if (!topics.includes(state.activeTopic)) state.activeTopic = 'All';

    const featured = published.find((p) => p.featured) || published[0] || null;
    const showFeatured = featured && state.activeTopic === 'All' && state.sortBy === 'newest';
    const filtered = sortPosts(
      published.filter((p) => {
        if (showFeatured && p.id === featured.id) return false;
        if (state.activeTopic === 'All') return true;
        return (
          String(p.category || '').toLowerCase() === state.activeTopic.toLowerCase() ||
          (p.tags || []).some((t) => t.toLowerCase() === state.activeTopic.toLowerCase())
        );
      }),
      state.sortBy
    );

    const featuredCover = featured ? sanitizeImageUrl(featured.coverImage) : '';

    main.innerHTML = `
      <div class="container view-enter">
        <section class="hero-intro">
          <div class="hero-intro-text">
            <h1 class="hero-intro-title">${esc(state.settings.siteName || 'Ajax')}</h1>
            <p class="hero-intro-tagline">${esc(state.settings.tagline || '')}</p>
          </div>
          <div class="hero-intro-meta">
            <span>${published.length} ${published.length === 1 ? 'story' : 'stories'}</span>
            <span>·</span>
            <button type="button" class="read-more-link" id="hero-start-writing" style="background:none;border-top:none;border-left:none;border-right:none;cursor:pointer;padding:0 0 2px;">Start writing free</button>
          </div>
        </section>

        ${
          showFeatured
            ? `
          <section class="featured-section" aria-label="Featured story">
            <article class="featured-card">
              <a href="#post/${encodeURIComponent(featured.slug)}" class="featured-media">
                ${
                  featuredCover
                    ? `<img src="${esc(featuredCover)}" alt="${esc(featured.title)}" />`
                    : `<div class="story-card-media-placeholder">${esc(getInitial(featured.title))}</div>`
                }
              </a>
              <div>
                <div class="eyebrow">
                  <span>Featured</span>
                  <span class="eyebrow-sep">/</span>
                  <span class="eyebrow-secondary">${esc(featured.category || 'Essays')}</span>
                </div>
                <h2 class="featured-title">
                  <a href="#post/${encodeURIComponent(featured.slug)}">${esc(featured.title)}</a>
                </h2>
                <p class="featured-excerpt">${esc(featured.subtitle || featured.excerpt || '')}</p>
                <div class="story-meta">
                  <a href="#author/${encodeURIComponent(featured.authorUsername || 'editorial')}" class="author-link">${esc(featured.author || state.settings.authorName)}</a>
                  <span class="meta-dot"></span>
                  <span>${formatDate(featured.publishedAt)}</span>
                  <span class="meta-dot"></span>
                  <span>${featured.readTime || 1} min read</span>
                </div>
                <div class="featured-actions">
                  <a href="#post/${encodeURIComponent(featured.slug)}" class="read-more-link">Read essay &rarr;</a>
                </div>
              </div>
            </article>
          </section>
        `
            : ''
        }

        <div class="filter-bar">
          <div class="topic-pills" role="tablist" aria-label="Filter by topic">
            ${topics
              .map(
                (t) =>
                  `<button type="button" class="topic-pill ${state.activeTopic === t ? 'is-active' : ''}" data-topic="${esc(t)}" role="tab" aria-selected="${state.activeTopic === t}">${esc(t)}</button>`
              )
              .join('')}
          </div>
          <select id="sort-select" class="sort-select" aria-label="Sort stories">
            <option value="newest" ${state.sortBy === 'newest' ? 'selected' : ''}>Newest</option>
            <option value="likes" ${state.sortBy === 'likes' ? 'selected' : ''}>Most liked</option>
            <option value="quick" ${state.sortBy === 'quick' ? 'selected' : ''}>Quick reads</option>
          </select>
        </div>

        ${
          filtered.length
            ? `<section class="story-grid" aria-label="Published stories">${filtered.map(buildStoryCardHtml).join('')}</section>`
            : published.length === 0
              ? `
              <div class="empty-state">
                <h2 class="empty-state-title">Your publication is ready</h2>
                <p class="empty-state-copy">Create a free account and publish the first story on Ajax.</p>
                <a href="#studio" class="btn btn-primary">Write the first post</a>
              </div>
            `
              : showFeatured
                ? ''
                : `
              <div class="empty-state">
                <h2 class="empty-state-title">No stories in ${esc(state.activeTopic)}</h2>
                <p class="empty-state-copy">Try another topic or publish a new piece under this category.</p>
                <button type="button" class="btn btn-secondary" id="reset-topic-btn">Show all stories</button>
              </div>
            `
        }

        ${
          !state.user
            ? `
          <section class="join-banner" aria-label="Write on Ajax">
            <div>
              <h2 class="newsletter-title">Have something worth sharing?</h2>
              <p class="newsletter-copy">Anyone can join ${esc(state.settings.siteName || 'Ajax')} for free, get a personal author page, and publish straight from the Markdown studio.</p>
            </div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;">
              <button type="button" class="btn btn-accent" id="banner-join-btn">Join free &amp; publish</button>
              <a href="#writers" class="btn btn-secondary">Meet writers</a>
            </div>
          </section>
        `
            : ''
        }

        <section class="newsletter-strip" style="margin-top:24px;" aria-label="Subscribe to Ajax">
          <div>
            <h2 class="newsletter-title">New essays, delivered quietly.</h2>
            <p class="newsletter-copy">No spam, no daily digests—just a short note when fresh writing goes live on ${esc(state.settings.siteName || 'Ajax')}.</p>
          </div>
          <div>
            <form id="newsletter-form" class="newsletter-form">
              <label for="newsletter-email" class="sr-only">Email address</label>
              <input type="email" id="newsletter-email" class="input" placeholder="you@example.com" required />
              <button type="submit" class="btn btn-primary">Subscribe</button>
            </form>
            <p id="newsletter-status" class="newsletter-status" hidden></p>
          </div>
        </section>
      </div>
    `;

    getEl('hero-start-writing')?.addEventListener('click', () => {
      if (state.user) window.location.hash = '#studio';
      else openAuthModal('register').then((ok) => { if (ok) window.location.hash = '#studio'; });
    });

    getEl('banner-join-btn')?.addEventListener('click', () => {
      openAuthModal('register').then((ok) => { if (ok) window.location.hash = '#studio'; });
    });

    main.querySelectorAll('[data-topic]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeTopic = btn.getAttribute('data-topic');
        renderHomeView();
      });
    });

    const sortEl = getEl('sort-select');
    if (sortEl) sortEl.addEventListener('change', () => { state.sortBy = sortEl.value; renderHomeView(); });

    const resetBtn = getEl('reset-topic-btn');
    if (resetBtn) resetBtn.addEventListener('click', () => { state.activeTopic = 'All'; renderHomeView(); });

    const newsletterForm = getEl('newsletter-form');
    if (newsletterForm) {
      newsletterForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const emailInput = getEl('newsletter-email');
        const statusEl = getEl('newsletter-status');
        const email = emailInput.value.trim();
        if (!email) return;
        try {
          if (state.serverMode) {
            await apiFetch('/api/subscribe', { method: 'POST', body: JSON.stringify({ email }) });
          }
          emailInput.value = '';
          statusEl.textContent = 'You are subscribed — thanks for reading Ajax.';
          statusEl.hidden = false;
        } catch (err) {
          showToast(err.message || 'Could not subscribe right now.', true);
        }
      });
    }

    bindCardActions(main);
  }

  /* --------------------------------------------------------------------------
     WRITERS DIRECTORY & AUTHOR PROFILE
     -------------------------------------------------------------------------- */
  async function renderWritersView() {
    const main = getEl('app-main');
    let authors = [];
    if (state.serverMode) {
      try {
        const res = await apiFetch('/api/authors');
        authors = res.authors || [];
      } catch {
        authors = [];
      }
    }

    const editorialCount = state.posts.filter((p) => !p.authorId || p.authorUsername === 'editorial').length;
    const allCards = [
      ...authors,
      ...(editorialCount > 0
        ? [
            {
              name: state.settings.authorName || 'Editorial Desk',
              username: 'editorial',
              bio: state.settings.authorBio || 'Founding stories and notes from Ajax.',
              postCount: editorialCount
            }
          ]
        : [])
    ];

    main.innerHTML = `
      <div class="container view-enter">
        <section class="hero-intro">
          <div class="hero-intro-text">
            <h1 class="hero-intro-title">Writers</h1>
            <p class="hero-intro-tagline">Independent voices publishing essays, travelogues, and field notes on Ajax.</p>
          </div>
          <div class="hero-intro-meta">
            <button type="button" class="btn btn-accent btn-sm" id="writers-join-btn">${state.user ? 'Write a story' : 'Join free'}</button>
          </div>
        </section>

        ${
          allCards.length
            ? `
          <div class="writers-grid">
            ${allCards
              .map(
                (a) => `
              <a href="#author/${encodeURIComponent(a.username)}" class="writer-card">
                <div class="writer-card-top">
                  <div class="author-avatar" aria-hidden="true">${esc(getInitial(a.name))}</div>
                  <div>
                    <h2 class="writer-card-name">${esc(a.name)}</h2>
                    <div class="writer-card-handle">@${esc(a.username)}</div>
                  </div>
                </div>
                <p class="writer-card-bio">${esc(a.bio || 'Writer contributing stories to Ajax.')}</p>
                <div class="writer-card-footer">
                  <span>${a.postCount} ${a.postCount === 1 ? 'story' : 'stories'}</span>
                  <span>View profile &rarr;</span>
                </div>
              </a>`
              )
              .join('')}
          </div>
        `
            : `
          <div class="empty-state" style="margin-top:32px;">
            <h2 class="empty-state-title">Be the first writer to join</h2>
            <p class="empty-state-copy">Create a free account to claim your profile and publish your first essay.</p>
            <button type="button" class="btn btn-accent" id="writers-empty-join">Join free</button>
          </div>
        `
        }
      </div>
    `;

    const action = () => {
      if (state.user) window.location.hash = '#studio';
      else openAuthModal('register').then((ok) => { if (ok) window.location.hash = '#studio'; });
    };
    getEl('writers-join-btn')?.addEventListener('click', action);
    getEl('writers-empty-join')?.addEventListener('click', action);
  }

  async function renderAuthorProfileView(username) {
    const main = getEl('app-main');
    let author = null;
    let authorPosts = [];

    if (state.serverMode) {
      try {
        const res = await apiFetch(`/api/authors/${encodeURIComponent(username)}`);
        author = res.author;
        authorPosts = res.posts || [];
      } catch {
        author = null;
      }
    } else if (username === 'editorial') {
      author = {
        name: state.settings.authorName || 'Editorial Desk',
        username: 'editorial',
        bio: state.settings.authorBio || ''
      };
      authorPosts = state.posts;
    }

    if (!author) {
      main.innerHTML = `
        <div class="container view-enter" style="padding-top:64px;">
          <div class="empty-state">
            <h1 class="empty-state-title">Writer not found</h1>
            <p class="empty-state-copy">We could not find an author with username @${esc(username)}.</p>
            <a href="#writers" class="btn btn-secondary">Browse writers</a>
          </div>
        </div>
      `;
      return;
    }

    document.title = `${author.name} (@${author.username}) — ${state.settings.siteName || 'Ajax'}`;

    main.innerHTML = `
      <div class="container view-enter">
        <div style="padding-top:24px;">
          <a href="#writers" class="back-link">&larr; All writers</a>
        </div>
        <section class="profile-hero">
          <div class="profile-avatar-lg" aria-hidden="true">${esc(getInitial(author.name))}</div>
          <div>
            <h1 class="hero-intro-title" style="margin-bottom:4px;">${esc(author.name)}</h1>
            <div class="hero-intro-meta" style="margin-bottom:10px;">
              <span>@${esc(author.username)}</span>
              <span>·</span>
              <span>${authorPosts.length} published ${authorPosts.length === 1 ? 'story' : 'stories'}</span>
            </div>
            <p class="hero-intro-tagline" style="max-width:600px;">${esc(author.bio || 'Independent writer on Ajax.')}</p>
          </div>
        </section>

        ${
          authorPosts.length
            ? `<section class="story-grid">${authorPosts.map(buildStoryCardHtml).join('')}</section>`
            : `
          <div class="empty-state">
            <h2 class="empty-state-title">No published stories yet</h2>
            <p class="empty-state-copy">${esc(author.name)} hasn’t published a story on Ajax yet.</p>
          </div>
        `
        }
      </div>
    `;
    bindCardActions(main);
  }

  /* --------------------------------------------------------------------------
     SAVED VIEW
     -------------------------------------------------------------------------- */
  function renderSavedView() {
    const main = getEl('app-main');
    const savedPosts = state.posts.filter((p) => state.bookmarks.includes(p.id));

    main.innerHTML = `
      <div class="container view-enter">
        <section class="hero-intro">
          <div class="hero-intro-text">
            <h1 class="hero-intro-title">Saved Reading List</h1>
            <p class="hero-intro-tagline">Stories you bookmarked to revisit whenever you have a quiet moment.</p>
          </div>
          <div class="hero-intro-meta">
            <a href="#home" class="read-more-link">&larr; Back to stories</a>
          </div>
        </section>
        <div style="padding-top: 32px;">
          ${
            savedPosts.length
              ? `<section class="story-grid">${savedPosts.map(buildStoryCardHtml).join('')}</section>`
              : `
                <div class="empty-state">
                  <h2 class="empty-state-title">Nothing saved yet</h2>
                  <p class="empty-state-copy">Tap the bookmark icon on any article to keep it here for later reading.</p>
                  <a href="#home" class="btn btn-secondary">Browse stories</a>
                </div>
              `
          }
        </div>
      </div>
    `;
    bindCardActions(main);
  }

  /* --------------------------------------------------------------------------
     ARTICLE READER VIEW
     -------------------------------------------------------------------------- */
  async function renderArticleView(slug) {
    const main = getEl('app-main');
    let post =
      state.posts.find((p) => p.slug === slug) ||
      state.studioPosts.find((p) => p.slug === slug) ||
      null;

    if (state.serverMode) {
      try {
        const res = await apiFetch(`/api/posts/${encodeURIComponent(slug)}`);
        if (res && res.post) post = res.post;
      } catch {
        // Keep cached post if available
      }
    }

    if (!post) {
      main.innerHTML = `
        <div class="container view-enter" style="padding-top: 64px;">
          <div class="empty-state">
            <h1 class="empty-state-title">Story not found</h1>
            <p class="empty-state-copy">This article may have been moved, renamed, or saved as a draft.</p>
            <a href="#home" class="btn btn-primary">Return home</a>
          </div>
        </div>
      `;
      return;
    }

    document.title = `${post.title} — ${state.settings.siteName || 'Ajax'}`;

    const ordered = sortPosts(state.posts, 'newest');
    const currentIdx = ordered.findIndex((p) => p.id === post.id);
    const prevPost = currentIdx >= 0 && currentIdx + 1 < ordered.length ? ordered[currentIdx + 1] : null;
    const nextPost = currentIdx > 0 ? ordered[currentIdx - 1] : null;

    const isLiked = state.likedIds.includes(post.id);
    const isBookmarked = state.bookmarks.includes(post.id);
    const cover = sanitizeImageUrl(post.coverImage);
    const comments = Array.isArray(post.comments) ? post.comments : [];
    const authorUser = post.authorUsername || 'editorial';
    const editable = canEditPost(post);

    main.innerHTML = `
      <div class="container article-shell view-enter">
        <div class="article-back-row">
          <a href="#home" class="back-link">&larr; All stories</a>
          ${editable ? `<a href="#studio/edit/${encodeURIComponent(post.id)}" class="back-link">Edit in Studio</a>` : ''}
        </div>

        <article>
          <header class="article-header">
            <div class="eyebrow">
              <span>${esc(post.category || 'Essays')}</span>
              ${post.status === 'draft' ? `<span class="status-badge status-draft">Draft Preview</span>` : ''}
            </div>
            <h1 class="article-title">${esc(post.title)}</h1>
            ${post.subtitle ? `<p class="article-subtitle">${esc(post.subtitle)}</p>` : ''}
            <div class="article-byline-bar">
              <a href="#author/${encodeURIComponent(authorUser)}" class="author-inline">
                <div class="author-avatar" aria-hidden="true">${esc(getInitial(post.author || state.settings.authorName))}</div>
                <div>
                  <div class="author-inline-name">${esc(post.author || state.settings.authorName)}</div>
                  <div class="author-inline-meta">@${esc(authorUser)} · ${formatDate(post.publishedAt || post.updatedAt)} · ${post.readTime || 1} min read</div>
                </div>
              </a>
              <div class="article-toolbar">
                <button type="button" class="pill-action ${isLiked ? 'is-active' : ''}" id="article-like-btn" aria-label="Like essay">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="${isLiked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M12 20.5s-7.5-4.7-9.5-9.2C1.2 8.2 3.1 4.5 6.8 4.5c2 0 3.7 1.1 5.2 2.8 1.5-1.7 3.2-2.8 5.2-2.8 3.7 0 5.6 3.7 4.3 6.8-2 4.5-9.5 9.2-9.5 9.2Z"></path>
                  </svg>
                  <span id="article-like-count">${post.likes || 0}</span>
                </button>
                <button type="button" class="pill-action ${isBookmarked ? 'is-active' : ''}" id="article-bookmark-btn" aria-label="Bookmark essay">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="${isBookmarked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M6 3.5h12a1 1 0 0 1 1 1V21l-7-4-7 4V4.5a1 1 0 0 1 1-1Z"></path>
                  </svg>
                  <span>${isBookmarked ? 'Saved' : 'Save'}</span>
                </button>
                <button type="button" class="pill-action" id="article-share-btn" aria-label="Copy link">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07L11 4.9"></path>
                    <path d="M14 11a5 5 0 0 0-7.07 0L4.1 13.83a5 5 0 0 0 7.07 7.07L13 19.1"></path>
                  </svg>
                  <span>Share</span>
                </button>
              </div>
            </div>
          </header>

          ${
            cover
              ? `
            <figure class="article-figure">
              <img src="${esc(cover)}" alt="${esc(post.title)}" />
              ${post.coverCaption ? `<figcaption>${esc(post.coverCaption)}</figcaption>` : ''}
            </figure>
          `
              : ''
          }

          <div class="prose" id="article-prose">
            ${renderMd(post.content)}
          </div>

          ${
            Array.isArray(post.tags) && post.tags.length
              ? `
            <div class="article-tags">
              ${post.tags
                .map((tag) => `<button type="button" class="tag-chip" data-filter-tag="${esc(tag)}"># ${esc(tag)}</button>`)
                .join('')}
            </div>
          `
              : ''
          }
        </article>

        <aside class="author-card">
          <div class="author-avatar" aria-hidden="true">${esc(getInitial(post.author || state.settings.authorName))}</div>
          <div>
            <h2 class="author-card-name"><a href="#author/${encodeURIComponent(authorUser)}" class="author-link">${esc(post.author || state.settings.authorName)}</a></h2>
            <div class="author-card-role">@${esc(authorUser)} · ${esc(state.settings.siteName || 'Ajax')}</div>
            <p class="author-card-bio">Explore more stories by ${esc(post.author || state.settings.authorName)} on their author page.</p>
          </div>
        </aside>

        ${
          prevPost || nextPost
            ? `
          <nav class="article-nav" aria-label="Adjacent stories">
            <div>
              ${
                prevPost
                  ? `<a href="#post/${encodeURIComponent(prevPost.slug)}" class="article-nav-card">
                      <div class="article-nav-label">&larr; Previous</div>
                      <div class="article-nav-title">${esc(prevPost.title)}</div>
                    </a>`
                  : ''
              }
            </div>
            <div>
              ${
                nextPost
                  ? `<a href="#post/${encodeURIComponent(nextPost.slug)}" class="article-nav-card article-nav-next">
                      <div class="article-nav-label">Next &rarr;</div>
                      <div class="article-nav-title">${esc(nextPost.title)}</div>
                    </a>`
                  : ''
              }
            </div>
          </nav>
        `
            : ''
        }

        ${
          post.status === 'published'
            ? `
          <section class="comments-section" aria-label="Reader responses">
            <h2 class="comments-heading">Responses (${comments.length})</h2>
            <form id="comment-form" class="comment-form">
              ${
                state.user
                  ? `<div class="field-hint">Commenting as <strong>${esc(state.user.name)}</strong> (@${esc(state.user.username)})</div>`
                  : `<div class="field-group">
                      <label for="comment-author" class="field-label">Your name</label>
                      <input type="text" id="comment-author" class="input" placeholder="Alex M." maxlength="60" required />
                    </div>`
              }
              <div class="field-group">
                <label for="comment-body" class="field-label">Share a thought</label>
                <textarea id="comment-body" class="textarea" placeholder="Write a thoughtful reply..." maxlength="1500" required></textarea>
              </div>
              <div>
                <button type="submit" class="btn btn-primary btn-sm">Post response</button>
              </div>
            </form>
            <div class="comment-list" id="comment-list">
              ${
                comments.length
                  ? comments
                      .map((c) => {
                        const canDel = editable || (state.user && c.authorId && c.authorId === state.user.id);
                        return `
                        <div class="comment-item">
                          <div class="comment-header">
                            <div>
                              ${
                                c.authorUsername
                                  ? `<a href="#author/${encodeURIComponent(c.authorUsername)}" class="comment-author author-link">${esc(c.author)}</a>`
                                  : `<span class="comment-author">${esc(c.author)}</span>`
                              }
                              <span class="comment-date"> · ${formatDate(c.createdAt)}</span>
                            </div>
                            ${canDel ? `<button type="button" class="mini-action-btn" data-delete-comment="${esc(c.id)}">Remove</button>` : ''}
                          </div>
                          <p class="comment-body">${esc(c.body)}</p>
                        </div>`;
                      })
                      .join('')
                  : `<p class="field-hint">No responses yet. Start the conversation above.</p>`
              }
            </div>
          </section>
        `
            : ''
        }
      </div>
    `;

    bindCopyButtons(getEl('article-prose'));

    getEl('article-like-btn').addEventListener('click', async () => {
      const result = await toggleLike(post);
      const btn = getEl('article-like-btn');
      btn.classList.toggle('is-active', result.liked);
      btn.querySelector('svg').setAttribute('fill', result.liked ? 'currentColor' : 'none');
      getEl('article-like-count').textContent = String(result.count);
    });

    getEl('article-bookmark-btn').addEventListener('click', () => {
      const active = toggleBookmark(post.id);
      const btn = getEl('article-bookmark-btn');
      btn.classList.toggle('is-active', active);
      btn.querySelector('svg').setAttribute('fill', active ? 'currentColor' : 'none');
      btn.querySelector('span').textContent = active ? 'Saved' : 'Save';
    });

    getEl('article-share-btn').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(window.location.href);
        showToast('Article link copied to clipboard.');
      } catch {
        showToast('Copy the URL from your address bar to share.');
      }
    });

    main.querySelectorAll('[data-filter-tag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeTopic = btn.getAttribute('data-filter-tag');
        window.location.hash = '#home';
      });
    });

    const commentForm = getEl('comment-form');
    if (commentForm) {
      commentForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const author = state.user ? state.user.name : getEl('comment-author').value.trim();
        const body = getEl('comment-body').value.trim();
        if (!author || !body) return;
        try {
          const res = await apiFetch(`/api/posts/${encodeURIComponent(post.id)}/comments`, {
            method: 'POST',
            body: JSON.stringify({ author, body })
          });
          post.comments = res.comments;
          showToast('Response posted.');
          renderArticleView(slug);
        } catch (err) {
          showToast(err.message || 'Could not post response.', true);
        }
      });
    }

    main.querySelectorAll('[data-delete-comment]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const cid = btn.getAttribute('data-delete-comment');
        try {
          const res = await apiFetch(
            `/api/posts/${encodeURIComponent(post.id)}/comments/${encodeURIComponent(cid)}`,
            { method: 'DELETE' }
          );
          post.comments = res.comments;
          showToast('Response removed.');
          renderArticleView(slug);
        } catch (err) {
          showToast(err.message || 'Could not remove response.', true);
        }
      });
    });
  }

  function bindCopyButtons(container) {
    if (!container) return;
    container.querySelectorAll('.copy-code-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const code = btn.closest('.code-block-wrap')?.querySelector('code')?.textContent || '';
        try {
          await navigator.clipboard.writeText(code);
          const original = btn.textContent;
          btn.textContent = 'Copied';
          setTimeout(() => { btn.textContent = original; }, 1400);
        } catch {
          showToast('Copy failed.', true);
        }
      });
    });
  }

  /* --------------------------------------------------------------------------
     ABOUT VIEW
     -------------------------------------------------------------------------- */
  function renderAboutView() {
    const main = getEl('app-main');
    main.innerHTML = `
      <section class="about-shell view-enter">
        <div class="eyebrow">About</div>
        <h1 class="about-title">${esc(state.settings.siteName || 'Ajax')}</h1>
        <p class="about-lead">${esc(state.settings.tagline || '')}</p>
        <div class="prose">
          ${renderMd(state.settings.aboutBody || '')}
        </div>
        <div class="join-banner" style="margin-top:44px;">
          <div>
            <h2 class="newsletter-title" style="font-size:1.4rem;">Write on ${esc(state.settings.siteName || 'Ajax')}</h2>
            <p class="newsletter-copy">Free forever for readers and independent writers.</p>
          </div>
          <button type="button" class="btn btn-accent" id="about-join-btn">${state.user ? 'Open Studio' : 'Join free'}</button>
        </div>
      </section>
    `;
    getEl('about-join-btn')?.addEventListener('click', () => {
      if (state.user) window.location.hash = '#studio';
      else openAuthModal('register').then((ok) => { if (ok) window.location.hash = '#studio'; });
    });
  }

  /* --------------------------------------------------------------------------
     WRITER STUDIO
     -------------------------------------------------------------------------- */
  function renderStudioView(tab = 'write', editId = null) {
    const main = getEl('app-main');
    const publishedCount = state.studioPosts.filter((p) => p.status === 'published').length;
    const draftCount = state.studioPosts.filter((p) => p.status === 'draft').length;

    main.innerHTML = `
      <div class="container studio-shell view-enter">
        <div class="studio-header">
          <div>
            <h1 class="studio-title">Writer Studio</h1>
            <p class="studio-subtitle">Signed in as <strong>${esc(state.user.name)}</strong> (@${esc(state.user.username)}) · ${publishedCount} published · ${draftCount} ${draftCount === 1 ? 'draft' : 'drafts'}</p>
          </div>
          <div class="studio-tabs" role="tablist">
            <button type="button" class="studio-tab ${tab === 'write' ? 'is-active' : ''}" data-studio-tab="write">${editId ? 'Edit Post' : 'Write'}</button>
            <button type="button" class="studio-tab ${tab === 'posts' ? 'is-active' : ''}" data-studio-tab="posts">${isAdmin() ? 'All Posts' : 'My Posts'}</button>
            <button type="button" class="studio-tab ${tab === 'profile' ? 'is-active' : ''}" data-studio-tab="profile">Profile</button>
            ${isAdmin() ? `<button type="button" class="studio-tab ${tab === 'settings' ? 'is-active' : ''}" data-studio-tab="settings">Site Settings</button>` : ''}
          </div>
        </div>
        <div id="studio-body"></div>
      </div>
    `;

    main.querySelectorAll('[data-studio-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.getAttribute('data-studio-tab');
        if (next === 'write') window.location.hash = '#studio';
        else window.location.hash = `#studio/${next}`;
      });
    });

    if (tab === 'posts') renderStudioPosts();
    else if (tab === 'profile') renderStudioProfile();
    else if (tab === 'settings' && isAdmin()) renderStudioSettings();
    else renderStudioEditor(editId);
  }

  function renderStudioEditor(editId) {
    const body = getEl('studio-body');
    const existing = editId ? state.studioPosts.find((p) => p.id === editId) : null;
    if (editId && !existing) {
      body.innerHTML = `<div class="empty-state"><h2 class="empty-state-title">Post not found</h2><p class="empty-state-copy">You can only edit posts you own.</p><a href="#studio/posts" class="btn btn-secondary">Back to posts</a></div>`;
      return;
    }
    state.editingPostId = existing ? existing.id : null;

    const draft = existing
      ? {
          title: existing.title || '',
          subtitle: existing.subtitle || '',
          content: existing.content || '',
          category: existing.category || 'Essays',
          tags: (existing.tags || []).join(', '),
          excerpt: existing.excerpt || '',
          coverImage: existing.coverImage || '',
          coverCaption: existing.coverCaption || '',
          featured: Boolean(existing.featured)
        }
      : {
          title: '',
          subtitle: '',
          content: '',
          category: 'Essays',
          tags: 'Essays',
          excerpt: '',
          coverImage: '',
          coverCaption: '',
          featured: false
        };

    const stats = estimateReadTime(draft.content);

    body.innerHTML = `
      <div class="editor-grid">
        <div class="editor-main-panel">
          <input type="text" id="ed-title" class="editor-title-input" placeholder="Article title..." value="${esc(draft.title)}" maxlength="180" />
          <input type="text" id="ed-subtitle" class="editor-subtitle-input" placeholder="Optional subtitle or summary line..." value="${esc(draft.subtitle)}" maxlength="300" />

          <div>
            <div class="editor-toolbar-row">
              <div class="md-tools" aria-label="Formatting toolbar">
                <button type="button" class="md-tool-btn" data-md="h2" title="Heading 2">H2</button>
                <button type="button" class="md-tool-btn" data-md="h3" title="Heading 3">H3</button>
                <button type="button" class="md-tool-btn" data-md="bold" title="Bold"><strong>B</strong></button>
                <button type="button" class="md-tool-btn" data-md="italic" title="Italic"><em>I</em></button>
                <button type="button" class="md-tool-btn" data-md="quote" title="Blockquote">“ ”</button>
                <button type="button" class="md-tool-btn" data-md="list" title="Bullet list">• List</button>
                <button type="button" class="md-tool-btn" data-md="link" title="Link">Link</button>
                <button type="button" class="md-tool-btn" data-md="code" title="Code block">&lt;/&gt;</button>
                <button type="button" class="md-tool-btn" data-md="hr" title="Divider">—</button>
              </div>
              <div class="editor-mode-switch" role="group" aria-label="Editor layout">
                <button type="button" class="mode-btn ${state.editorMode === 'write' ? 'is-active' : ''}" data-ed-mode="write">Write</button>
                <button type="button" class="mode-btn ${state.editorMode === 'split' ? 'is-active' : ''}" data-ed-mode="split">Split</button>
                <button type="button" class="mode-btn ${state.editorMode === 'preview' ? 'is-active' : ''}" data-ed-mode="preview">Preview</button>
              </div>
            </div>
            <div class="editor-canvas mode-${state.editorMode}" id="ed-canvas">
              <textarea id="ed-content" class="editor-textarea" placeholder="Write your story in Markdown...">${esc(draft.content)}</textarea>
              <div class="editor-preview-pane">
                <div class="prose" id="ed-preview">${renderMd(draft.content || '*Your live preview will appear here as you type.*')}</div>
              </div>
            </div>
          </div>

          <p id="ed-error" class="form-error" role="alert" hidden></p>

          <div class="editor-status-bar">
            <span id="ed-word-count">${stats.words} words · ${stats.minutes} min read</span>
            <div class="editor-action-bar">
              ${existing ? `<button type="button" class="btn btn-ghost btn-sm" id="ed-delete-btn" style="color: var(--danger);">Delete</button>` : ''}
              <button type="button" class="btn btn-secondary btn-sm" id="ed-save-draft-btn">Save Draft</button>
              <button type="button" class="btn btn-accent btn-sm" id="ed-publish-btn">${existing && existing.status === 'published' ? 'Update Post' : 'Publish'}</button>
            </div>
          </div>
        </div>

        <aside class="editor-sidebar" aria-label="Post details">
          <div class="field-group">
            <label for="ed-category" class="field-label">Category</label>
            <input type="text" id="ed-category" class="input" value="${esc(draft.category)}" placeholder="Essays, Travel, Culture..." maxlength="40" />
          </div>

          <div class="field-group">
            <label for="ed-tags" class="field-label">Tags</label>
            <input type="text" id="ed-tags" class="input" value="${esc(draft.tags)}" placeholder="Writing, Craft, Notes" />
            <span class="field-hint">Separate tags with commas.</span>
          </div>

          <div class="field-group">
            <label class="field-label">Cover image</label>
            <div class="cover-preview-box" id="ed-cover-preview" ${draft.coverImage ? '' : 'hidden'}>
              <img id="ed-cover-img" src="${esc(sanitizeImageUrl(draft.coverImage))}" alt="Cover preview" />
              <button type="button" class="cover-remove-btn" id="ed-cover-remove" aria-label="Remove cover image">&times;</button>
            </div>
            <input type="url" id="ed-cover-url" class="input" value="${esc(draft.coverImage)}" placeholder="Paste image URL or upload below" />
            <label class="cover-upload-label" for="ed-cover-file">
              <span>Upload cover image</span>
              <input type="file" id="ed-cover-file" accept="image/jpeg,image/png,image/webp,image/gif" hidden />
            </label>
            <span class="field-hint">Or pick a starter photo:</span>
            <div class="cover-presets">
              ${COVER_PRESETS.map(
                (preset) => `
                <button type="button" class="cover-preset-btn ${draft.coverImage === preset.url ? 'is-selected' : ''}" data-preset-url="${preset.url}" title="${esc(preset.label)}">
                  <img src="${preset.url}" alt="${esc(preset.label)}" />
                </button>`
              ).join('')}
            </div>
          </div>

          <div class="field-group">
            <label for="ed-cover-caption" class="field-label">Cover caption</label>
            <input type="text" id="ed-cover-caption" class="input" value="${esc(draft.coverCaption)}" placeholder="Optional caption under photo" maxlength="220" />
          </div>

          <div class="field-group">
            <label for="ed-excerpt" class="field-label">Excerpt</label>
            <textarea id="ed-excerpt" class="textarea" placeholder="Short teaser shown on the homepage (auto-generated if empty).">${esc(draft.excerpt)}</textarea>
          </div>

          ${
            isAdmin()
              ? `<label class="checkbox-row">
                  <input type="checkbox" id="ed-featured" ${draft.featured ? 'checked' : ''} />
                  <span>Feature this story on the homepage</span>
                </label>`
              : ''
          }
        </aside>
      </div>
    `;

    const textarea = getEl('ed-content');
    const preview = getEl('ed-preview');
    const wordCount = getEl('ed-word-count');
    const canvas = getEl('ed-canvas');
    const coverInput = getEl('ed-cover-url');
    const coverBox = getEl('ed-cover-preview');
    const coverImg = getEl('ed-cover-img');

    function syncPreview() {
      const value = textarea.value;
      preview.innerHTML = renderMd(value || '*Your live preview will appear here as you type.*');
      const next = estimateReadTime(value);
      wordCount.textContent = `${next.words} words · ${next.minutes} min read`;
    }

    function syncCover(url) {
      const clean = sanitizeImageUrl(url);
      coverInput.value = url;
      if (clean) {
        coverImg.src = clean;
        coverBox.hidden = false;
      } else {
        coverBox.hidden = true;
      }
      body.querySelectorAll('[data-preset-url]').forEach((btn) => {
        btn.classList.toggle('is-selected', btn.getAttribute('data-preset-url') === url);
      });
    }

    textarea.addEventListener('input', syncPreview);

    body.querySelectorAll('[data-ed-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.editorMode = btn.getAttribute('data-ed-mode');
        canvas.className = `editor-canvas mode-${state.editorMode}`;
        body.querySelectorAll('[data-ed-mode]').forEach((b) => b.classList.toggle('is-active', b === btn));
      });
    });

    body.querySelectorAll('[data-md]').forEach((btn) => {
      btn.addEventListener('click', () => {
        insertMarkdown(textarea, btn.getAttribute('data-md'));
        syncPreview();
      });
    });

    coverInput.addEventListener('input', () => syncCover(coverInput.value.trim()));
    getEl('ed-cover-remove').addEventListener('click', () => syncCover(''));
    body.querySelectorAll('[data-preset-url]').forEach((btn) => {
      btn.addEventListener('click', () => syncCover(btn.getAttribute('data-preset-url')));
    });

    getEl('ed-cover-file').addEventListener('change', async (event) => {
      const file = event.target.files?.[0];
      if (!file) return;
      if (file.size > 6 * 1024 * 1024) {
        showToast('Please choose an image smaller than 6 MB.', true);
        return;
      }
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const res = await apiFetch('/api/upload', {
            method: 'POST',
            body: JSON.stringify({ dataUrl: String(reader.result || '') })
          });
          syncCover(res.url);
          showToast('Cover image uploaded.');
        } catch (err) {
          showToast(err.message || 'Image upload failed.', true);
        }
      };
      reader.readAsDataURL(file);
    });

    async function savePost(targetStatus) {
      const errorEl = getEl('ed-error');
      const showError = (msg) => {
        if (errorEl) {
          errorEl.textContent = msg;
          errorEl.hidden = false;
        }
        showToast(msg, true);
      };
      if (errorEl) {
        errorEl.hidden = true;
        errorEl.textContent = '';
      }

      const payload = {
        title: getEl('ed-title').value.trim(),
        subtitle: getEl('ed-subtitle').value.trim(),
        content: textarea.value.trim(),
        category: getEl('ed-category').value.trim() || 'Essays',
        tags: getEl('ed-tags').value.split(',').map((t) => t.trim()).filter(Boolean),
        excerpt: getEl('ed-excerpt').value.trim(),
        coverImage: coverInput.value.trim(),
        coverCaption: getEl('ed-cover-caption').value.trim(),
        featured: Boolean(getEl('ed-featured')?.checked),
        status: targetStatus
      };

      if (!payload.title) { showError('Please add a title before saving.'); getEl('ed-title').focus(); return; }
      if (!payload.content) { showError('Please write some content before saving.'); textarea.focus(); return; }

      try {
        const res = state.editingPostId
          ? await apiFetch(`/api/posts/${encodeURIComponent(state.editingPostId)}`, { method: 'PUT', body: JSON.stringify(payload) })
          : await apiFetch('/api/posts', { method: 'POST', body: JSON.stringify(payload) });
        const saved = res.post;
        await refreshPosts();
        if (targetStatus === 'published') {
          showToast('Post published live on Ajax.');
          window.location.hash = `#post/${encodeURIComponent(saved.slug)}`;
        } else {
          showToast('Draft saved.');
          window.location.hash = `#studio/edit/${encodeURIComponent(saved.id)}`;
        }
      } catch (err) {
        if (err.authRequired) {
          const ok = await openAuthModal('login');
          if (ok) savePost(targetStatus);
          return;
        }
        showError(err.message || 'Could not save post.');
      }
    }

    getEl('ed-save-draft-btn').addEventListener('click', () => savePost('draft'));
    getEl('ed-publish-btn').addEventListener('click', () => savePost('published'));

    const deleteBtn = getEl('ed-delete-btn');
    if (deleteBtn && existing) {
      deleteBtn.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Delete this post?',
          message: `“${existing.title}” will be permanently removed from Ajax.`,
          confirmLabel: 'Delete post'
        });
        if (!ok) return;
        await deletePost(existing.id);
        window.location.hash = '#studio/posts';
      });
    }
  }

  function insertMarkdown(textarea, type) {
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = textarea.value.slice(start, end);
    let replacement = '';
    let cursorOffset = 0;

    switch (type) {
      case 'h2': replacement = `\n## ${selected || 'Section heading'}\n`; break;
      case 'h3': replacement = `\n### ${selected || 'Subheading'}\n`; break;
      case 'bold': replacement = `**${selected || 'bold text'}**`; cursorOffset = selected ? replacement.length : 2; break;
      case 'italic': replacement = `*${selected || 'italic text'}*`; cursorOffset = selected ? replacement.length : 1; break;
      case 'quote': replacement = `\n> ${selected || 'Quote goes here.'}\n`; break;
      case 'list': replacement = `\n- ${selected || 'First item'}\n- Second item\n`; break;
      case 'link': replacement = `[${selected || 'link text'}](https://example.com)`; break;
      case 'code': replacement = `\n\`\`\`js\n${selected || '// code snippet'}\n\`\`\`\n`; break;
      case 'hr': replacement = `\n---\n`; break;
      default: return;
    }

    textarea.setRangeText(replacement, start, end, 'end');
    textarea.focus();
    if (cursorOffset) {
      textarea.setSelectionRange(start + cursorOffset, start + replacement.length - cursorOffset);
    }
  }

  async function deletePost(postId) {
    try {
      await apiFetch(`/api/posts/${encodeURIComponent(postId)}`, { method: 'DELETE' });
      await refreshPosts();
      showToast('Post deleted.');
    } catch (err) {
      showToast(err.message || 'Could not delete post.', true);
    }
  }

  function renderStudioPosts() {
    const body = getEl('studio-body');
    const filter = state.studioManageFilter;
    const filtered = sortPosts(
      state.studioPosts.filter((p) => (filter === 'all' ? true : p.status === filter)),
      'newest'
    );

    body.innerHTML = `
      <div class="manage-toolbar">
        <div class="topic-pills">
          <button type="button" class="topic-pill ${filter === 'all' ? 'is-active' : ''}" data-mfilter="all">All (${state.studioPosts.length})</button>
          <button type="button" class="topic-pill ${filter === 'published' ? 'is-active' : ''}" data-mfilter="published">Published (${state.studioPosts.filter((p) => p.status === 'published').length})</button>
          <button type="button" class="topic-pill ${filter === 'draft' ? 'is-active' : ''}" data-mfilter="draft">Drafts (${state.studioPosts.filter((p) => p.status === 'draft').length})</button>
        </div>
        <a href="#studio" class="btn btn-primary btn-sm">+ New post</a>
      </div>

      ${
        filtered.length
          ? `
        <div class="manage-list">
          ${filtered
            .map((p) => {
              const cover = sanitizeImageUrl(p.coverImage);
              return `
              <div class="manage-row">
                <div class="manage-thumb">
                  ${cover ? `<img src="${esc(cover)}" alt="" loading="lazy" />` : esc(getInitial(p.title))}
                </div>
                <div>
                  <h3 class="manage-title">
                    <a href="#studio/edit/${encodeURIComponent(p.id)}">${esc(p.title)}</a>
                  </h3>
                  <div class="manage-meta">
                    <span class="status-badge ${p.status === 'published' ? 'status-published' : 'status-draft'}">${p.status}</span>
                    ${p.featured ? `<span class="status-badge status-featured">Featured</span>` : ''}
                    ${isAdmin() ? `<span>by ${esc(p.author || 'Editorial Desk')}</span><span>·</span>` : ''}
                    <span>${esc(p.category || 'Essays')}</span>
                    <span>·</span>
                    <span>${formatDate(p.publishedAt || p.updatedAt)}</span>
                    <span>·</span>
                    <span>${p.likes || 0} likes</span>
                  </div>
                </div>
                <div class="manage-actions">
                  <a href="#post/${encodeURIComponent(p.slug)}" class="btn btn-ghost btn-sm">${p.status === 'published' ? 'View' : 'Preview'}</a>
                  <a href="#studio/edit/${encodeURIComponent(p.id)}" class="btn btn-secondary btn-sm">Edit</a>
                  <button type="button" class="btn btn-ghost btn-sm" data-toggle-status="${esc(p.id)}">
                    ${p.status === 'published' ? 'Unpublish' : 'Publish'}
                  </button>
                  <button type="button" class="btn btn-ghost btn-sm" style="color: var(--danger);" data-delete-id="${esc(p.id)}">Delete</button>
                </div>
              </div>`;
            })
            .join('')}
        </div>
      `
          : `
        <div class="empty-state">
          <h2 class="empty-state-title">No posts here yet</h2>
          <p class="empty-state-copy">Start your first essay or switch the filter above.</p>
          <a href="#studio" class="btn btn-primary">Write a post</a>
        </div>
      `
      }
    `;

    body.querySelectorAll('[data-mfilter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.studioManageFilter = btn.getAttribute('data-mfilter');
        renderStudioPosts();
      });
    });

    body.querySelectorAll('[data-toggle-status]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-toggle-status');
        const post = state.studioPosts.find((p) => p.id === id);
        if (!post) return;
        const nextStatus = post.status === 'published' ? 'draft' : 'published';
        try {
          await apiFetch(`/api/posts/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ status: nextStatus }) });
          await refreshPosts();
          showToast(nextStatus === 'published' ? 'Post published.' : 'Moved back to drafts.');
          renderStudioPosts();
        } catch (err) {
          showToast(err.message || 'Status update failed.', true);
        }
      });
    });

    body.querySelectorAll('[data-delete-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-delete-id');
        const post = state.studioPosts.find((p) => p.id === id);
        if (!post) return;
        const ok = await confirmDialog({
          title: 'Delete this post?',
          message: `“${post.title}” will be permanently removed from Ajax.`,
          confirmLabel: 'Delete post'
        });
        if (!ok) return;
        await deletePost(id);
        renderStudioPosts();
      });
    });
  }

  function renderStudioProfile() {
    const body = getEl('studio-body');
    const u = state.user;

    body.innerHTML = `
      <div class="settings-grid">
        <form id="profile-form" class="settings-card">
          <h2 class="settings-card-title">Your Writer Profile</h2>
          <p class="settings-card-copy">Shown on your public author page (<a href="#author/${encodeURIComponent(u.username)}" style="color:var(--accent);">@${esc(u.username)}</a>).</p>

          <div class="field-group">
            <label for="prof-name" class="field-label">Display name</label>
            <input type="text" id="prof-name" class="input" value="${esc(u.name)}" maxlength="60" required />
          </div>

          <div class="field-group">
            <label for="prof-bio" class="field-label">Short bio</label>
            <textarea id="prof-bio" class="textarea" maxlength="400" placeholder="Tell readers what you write about...">${esc(u.bio || '')}</textarea>
          </div>

          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
            <button type="submit" class="btn btn-primary">Save profile</button>
            <a href="#author/${encodeURIComponent(u.username)}" class="btn btn-secondary btn-sm">View public page</a>
          </div>
        </form>

        <div class="settings-card">
          <h2 class="settings-card-title">Account</h2>
          <div class="field-group">
            <span class="field-label">Email</span>
            <p class="field-hint" style="margin:0;font-size:0.9rem;">${esc(u.email)}</p>
          </div>
          <div class="field-group">
            <span class="field-label">Role</span>
            <p class="field-hint" style="margin:0;font-size:0.9rem;">${u.role === 'admin' ? 'Administrator (site owner)' : 'Writer (free member)'}</p>
          </div>
          <hr style="border:none;border-top:1px solid var(--border);margin:4px 0;" />
          <div>
            <button type="button" class="btn btn-secondary btn-sm" id="logout-btn">Sign out</button>
          </div>
        </div>
      </div>
    `;

    getEl('profile-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        const res = await apiFetch('/api/auth/profile', {
          method: 'PUT',
          body: JSON.stringify({
            name: getEl('prof-name').value.trim(),
            bio: getEl('prof-bio').value.trim()
          })
        });
        state.user = res.user;
        await refreshPosts();
        renderAccountActions();
        showToast('Writer profile updated.');
        renderStudioView('profile');
      } catch (err) {
        showToast(err.message || 'Could not update profile.', true);
      }
    });

    getEl('logout-btn').addEventListener('click', async () => {
      try {
        await apiFetch('/api/auth/logout', { method: 'POST' });
      } catch {
        // Proceed with local signout
      }
      state.user = null;
      state.studioPosts = [];
      renderAccountActions();
      showToast('Signed out.');
      window.location.hash = '#home';
    });
  }

  function renderStudioSettings() {
    const body = getEl('studio-body');
    const s = state.settings;

    body.innerHTML = `
      <div class="settings-grid">
        <form id="settings-form" class="settings-card">
          <h2 class="settings-card-title">Publication Profile (Admin)</h2>
          <p class="settings-card-copy">Customize global Ajax branding, tagline, and About page.</p>

          <div class="field-group">
            <label for="set-site-name" class="field-label">Site name</label>
            <input type="text" id="set-site-name" class="input" value="${esc(s.siteName)}" maxlength="80" required />
          </div>
          <div class="field-group">
            <label for="set-tagline" class="field-label">Tagline</label>
            <input type="text" id="set-tagline" class="input" value="${esc(s.tagline)}" maxlength="220" />
          </div>
          <div class="field-group">
            <label for="set-about-body" class="field-label">About page (Markdown)</label>
            <textarea id="set-about-body" class="textarea" style="min-height:160px;font-family:var(--font-mono);font-size:0.84rem;">${esc(s.aboutBody)}</textarea>
          </div>
          <div class="field-group">
            <label for="set-footer-note" class="field-label">Footer note</label>
            <input type="text" id="set-footer-note" class="input" value="${esc(s.footerNote)}" maxlength="220" />
          </div>
          <div>
            <button type="submit" class="btn btn-primary">Save site settings</button>
          </div>
        </form>

        <div class="settings-card">
          <h2 class="settings-card-title">Backups</h2>
          <p class="settings-card-copy">Export all posts and settings as JSON, or import a backup.</p>
          <div class="backup-actions">
            <button type="button" class="btn btn-secondary btn-sm" id="export-btn">Export JSON backup</button>
            <label class="btn btn-ghost btn-sm" style="border:1px solid var(--border-strong);cursor:pointer;">
              Import backup
              <input type="file" id="import-input" accept="application/json" hidden />
            </label>
          </div>
        </div>
      </div>
    `;

    getEl('settings-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        state.settings = await apiFetch('/api/settings', {
          method: 'PUT',
          body: JSON.stringify({
            siteName: getEl('set-site-name').value.trim() || 'Ajax',
            tagline: getEl('set-tagline').value.trim(),
            aboutBody: getEl('set-about-body').value.trim(),
            footerNote: getEl('set-footer-note').value.trim()
          })
        });
        applyBrandSettings();
        showToast('Site settings saved.');
      } catch (err) {
        showToast(err.message || 'Could not save settings.', true);
      }
    });

    getEl('export-btn').addEventListener('click', async () => {
      try {
        const res = await fetch('/api/export', { credentials: 'same-origin' });
        if (!res.ok) throw new Error('Export failed.');
        const payload = await res.json();
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'ajax-blog-backup.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        showToast('Backup exported.');
      } catch (err) {
        showToast(err.message || 'Could not export backup.', true);
      }
    });

    getEl('import-input').addEventListener('change', async (event) => {
      const file = event.target.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        const res = await apiFetch('/api/import', { method: 'POST', body: JSON.stringify(parsed) });
        showToast(`Imported ${res.imported} posts.`);
        await refreshPosts();
      } catch {
        showToast('Invalid JSON backup file.', true);
      }
    });
  }

  /* --------------------------------------------------------------------------
     Global Events & Start
     -------------------------------------------------------------------------- */
  function bindGlobalEvents() {
    getEl('theme-toggle-btn').addEventListener('click', toggleTheme);
    getEl('open-search-btn').addEventListener('click', openSearch);
    getEl('close-search-btn').addEventListener('click', closeSearch);
    getEl('search-input').addEventListener('input', (e) => renderSearchResults(e.target.value));
    getEl('search-modal').addEventListener('click', (e) => {
      if (e.target === getEl('search-modal')) closeSearch();
    });

    window.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(); return; }
      if (e.key === '/' && !inInput) { e.preventDefault(); openSearch(); return; }
      if (e.key === 'Escape') closeSearch();
    });

    window.addEventListener('scroll', () => {
      const progress = getEl('reading-progress');
      if (!progress) return;
      if (state.currentRoute !== 'post') { progress.style.width = '0%'; return; }
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      const pct = docHeight > 0 ? Math.min(100, Math.max(0, (window.scrollY / docHeight) * 100)) : 0;
      progress.style.width = `${pct}%`;
    }, { passive: true });

    window.addEventListener('hashchange', handleRoute);
  }

  async function start() {
    initTheme();
    bindGlobalEvents();
    await bootstrapData();
    await handleRoute();
  }

  start();
})();
