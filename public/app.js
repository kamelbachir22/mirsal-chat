(() => {
  'use strict';

  const STORAGE_TOKEN_KEY = 'mirsal_token';
  const STORAGE_THEME_KEY = 'mirsal_theme';
  const STORAGE_SOUND_KEY = 'mirsal_sound';

  const DEFAULT_COLORS = [
    '#0f766e', '#15803d', '#0369a1', '#b45309', '#be123c',
    '#0e7490', '#3f6212', '#c2410c', '#334155', '#047857'
  ];

  const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '🔥', '👏'];
  const EMOJI_LIST = [
    '😀','😄','😁','😊','🥰','😍','🤩','😘','😉','😌','😎','🤔',
    '😅','😂','🤣','🥹','😢','😭','😡','🤯','🥳','🙏','👏','🤝',
    '👍','👎','✌️','💪','❤️','💚','💙','✨','🔥','🌟','🎉','☕',
    '📚','💡','🚀','✅','❌','💬','🎧','🌍','☀️','🌙','🌹','🕌'
  ];

  const ROOM_ICONS = {
    forum: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    code: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>',
    book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
    coffee: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/><line x1="6" y1="2" x2="6" y2="4"/><line x1="10" y1="2" x2="10" y2="4"/><line x1="14" y1="2" x2="14" y2="4"/></svg>',
    sparkles: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z"/></svg>',
    globe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>'
  };

  // App State
  const state = {
    token: localStorage.getItem(STORAGE_TOKEN_KEY) || null,
    me: null,
    socket: null,
    conversations: [],
    users: new Map(), // userId -> user
    messages: new Map(), // conversationId -> Message[]
    hasMore: new Map(), // conversationId -> boolean
    activeConvId: null,
    filter: 'all', // all | rooms | dms | people
    searchQuery: '',
    typingMap: new Map(), // convId -> Map<userId, { displayName, timer }>
    replyTo: null, // message obj
    editingMsg: null, // message obj
    pendingAttachment: null, // { url, name, mime, size, type }
    selectedGuestColor: DEFAULT_COLORS[0],
    selectedRegColor: DEFAULT_COLORS[2],
    selectedProfileColor: DEFAULT_COLORS[0],
    pendingAvatarUrl: null,
    infoDrawerOpen: false,
    soundEnabled: localStorage.getItem(STORAGE_SOUND_KEY) !== 'off',
    openReactMenuMsgId: null,
    mediaRecorder: null,
    recordingChunks: [],
    recordingTimer: null,
    recordingSeconds: 0,
    recordingCancelled: false
  };

  let typingStopTimer = null;
  let isCurrentlyTyping = false;
  let audioCtx = null;

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function linkify(text) {
    const escaped = escapeHtml(text);
    const urlRegex = /(https?:\/\/[^\s<]+)/g;
    return escaped.replace(urlRegex, (url) => {
      return `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`;
    });
  }

  function initials(name) {
    const clean = String(name || '').trim();
    if (!clean) return 'م';
    const parts = clean.split(/\s+/);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return clean.slice(0, 2).toUpperCase();
  }

  function formatTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return d.toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' });
  }

  function formatShortDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    if (sameDay) return formatTime(iso);
    const yest = new Date(now);
    yest.setDate(now.getDate() - 1);
    if (d.toDateString() === yest.toDateString()) return 'أمس';
    return d.toLocaleDateString('ar', { day: 'numeric', month: 'short' });
  }

  function formatDateDivider(iso) {
    const d = new Date(iso);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return 'اليوم';
    const yest = new Date(now);
    yest.setDate(now.getDate() - 1);
    if (d.toDateString() === yest.toDateString()) return 'أمس';
    return d.toLocaleDateString('ar', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }

  function formatLastSeen(iso) {
    if (!iso) return 'غير متصل';
    const diffSec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
    if (diffSec < 60) return 'آخر ظهور قبل لحظات';
    if (diffSec < 3600) return `آخر ظهور منذ ${Math.floor(diffSec / 60)} د`;
    if (diffSec < 86400) return `آخر ظهور منذ ${Math.floor(diffSec / 3600)} س`;
    return `آخر ظهور ${formatShortDate(iso)}`;
  }

  function formatBytes(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} بايت`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ك.ب`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} م.ب`;
  }

  function showToast(message, isError = false) {
    const container = $('toast-container');
    const el = document.createElement('div');
    el.className = `toast${isError ? ' error' : ''}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, 3200);
  }

  function playNotificationSound() {
    if (!state.soundEnabled) return;
    try {
      if (!audioCtx) {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (AudioContext) audioCtx = new AudioContext();
      }
      if (!audioCtx) return;
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, audioCtx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, audioCtx.currentTime + 0.08);
      gain.gain.setValueAtTime(0.06, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.2);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.21);
    } catch {
      // Ignore audio errors
    }
  }

  // API Helper
  async function api(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (state.token) {
      headers.Authorization = `Bearer ${state.token}`;
    }
    if (options.body && !(options.body instanceof FormData) && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(options.body);
    }
    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || 'حدث خطأ في الاتصال بالخادم');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  // Theme & Sound
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(STORAGE_THEME_KEY, theme);
  }

  function applySoundUI() {
    document.body.classList.toggle('sound-muted', !state.soundEnabled);
    localStorage.setItem(STORAGE_SOUND_KEY, state.soundEnabled ? 'on' : 'off');
  }

  // Avatar rendering
  function renderAvatarHtml(user, sizeClass = 'avatar-md', showOnline = false) {
    if (!user) {
      return `<div class="avatar ${sizeClass}" style="background:#0f5c4d">؟</div>`;
    }
    const dot = showOnline && user.online ? '<span class="online-dot"></span>' : '';
    if (user.avatarUrl) {
      return `<div class="avatar ${sizeClass}" style="background:${escapeHtml(user.avatarColor)}"><img src="${escapeHtml(user.avatarUrl)}" alt="" />${dot}</div>`;
    }
    return `<div class="avatar ${sizeClass}" style="background:${escapeHtml(user.avatarColor || '#0f5c4d')}">${escapeHtml(initials(user.displayName))}${dot}</div>`;
  }

  function getRoomPeer(conv) {
    if (!conv || conv.type !== 'dm') return null;
    const otherId = (conv.memberIds || []).find((id) => id !== state.me.id);
    return otherId ? state.users.get(otherId) || null : null;
  }

  function getConvTitle(conv) {
    if (!conv) return '';
    if (conv.type === 'dm') {
      const peer = getRoomPeer(conv);
      return peer ? peer.displayName : 'محادثة خاصة';
    }
    return conv.name || 'غرفة';
  }

  function renderConvAvatarHtml(conv, sizeClass = 'avatar-md') {
    if (conv.type === 'dm') {
      return renderAvatarHtml(getRoomPeer(conv), sizeClass, true);
    }
    const iconSvg = ROOM_ICONS[conv.icon] || ROOM_ICONS.forum;
    const bg = conv.isPublic ? '#0f5c4d' : '#334155';
    return `<div class="avatar room-avatar ${sizeClass}" style="background:${bg}">${iconSvg}</div>`;
  }

  function fillColorPicker(containerId, selected, onSelect) {
    const el = $(containerId);
    if (!el) return;
    el.innerHTML = DEFAULT_COLORS.map(
      (c) => `<button type="button" class="color-swatch${c === selected ? ' selected' : ''}" data-color="${c}" style="background:${c}" aria-label="اختيار لون"></button>`
    ).join('');
    el.querySelectorAll('.color-swatch').forEach((btn) => {
      btn.addEventListener('click', () => {
        el.querySelectorAll('.color-swatch').forEach((b) => b.classList.remove('selected'));
        btn.classList.add('selected');
        onSelect(btn.dataset.color);
      });
    });
  }

  // ========== AUTH FLOW ==========
  function initAuthUI() {
    fillColorPicker('guest-color-picker', state.selectedGuestColor, (c) => { state.selectedGuestColor = c; });
    fillColorPicker('reg-color-picker', state.selectedRegColor, (c) => { state.selectedRegColor = c; });

    document.querySelectorAll('[data-auth-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.authTab;
        document.querySelectorAll('[data-auth-tab]').forEach((b) => {
          const active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', String(active));
        });
        $('form-guest').classList.toggle('hidden', target !== 'guest');
        $('form-login').classList.toggle('hidden', target !== 'login');
        $('form-register').classList.toggle('hidden', target !== 'register');
        setAuthError('');
      });
    });

    $('form-guest').addEventListener('submit', async (e) => {
      e.preventDefault();
      const displayName = $('guest-name').value.trim();
      setAuthError('');
      const btn = $('btn-guest-submit');
      btn.disabled = true;
      try {
        const res = await api('/api/auth/guest', {
          method: 'POST',
          body: { displayName, avatarColor: state.selectedGuestColor }
        });
        onAuthenticated(res.token);
      } catch (err) {
        setAuthError(err.message);
      } finally {
        btn.disabled = false;
      }
    });

    $('form-login').addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = $('login-username').value.trim();
      const password = $('login-password').value;
      setAuthError('');
      const btn = $('btn-login-submit');
      btn.disabled = true;
      try {
        const res = await api('/api/auth/login', {
          method: 'POST',
          body: { username, password }
        });
        onAuthenticated(res.token);
      } catch (err) {
        setAuthError(err.message);
      } finally {
        btn.disabled = false;
      }
    });

    $('form-register').addEventListener('submit', async (e) => {
      e.preventDefault();
      const displayName = $('reg-display').value.trim();
      const username = $('reg-username').value.trim();
      const password = $('reg-password').value;
      setAuthError('');
      const btn = $('btn-register-submit');
      btn.disabled = true;
      try {
        const res = await api('/api/auth/register', {
          method: 'POST',
          body: { displayName, username, password, avatarColor: state.selectedRegColor }
        });
        onAuthenticated(res.token);
      } catch (err) {
        setAuthError(err.message);
      } finally {
        btn.disabled = false;
      }
    });
  }

  function setAuthError(msg) {
    const el = $('auth-error');
    if (!msg) {
      el.textContent = '';
      el.classList.add('hidden');
    } else {
      el.textContent = msg;
      el.classList.remove('hidden');
    }
  }

  async function onAuthenticated(token) {
    state.token = token;
    localStorage.setItem(STORAGE_TOKEN_KEY, token);
    await bootstrapApp();
  }

  async function bootstrapApp() {
    try {
      const data = await api('/api/bootstrap');
      state.me = data.user;
      state.conversations = data.conversations || [];
      state.users = new Map((data.users || []).map((u) => [u.id, u]));

      $('auth-screen').classList.add('hidden');
      $('app-shell').classList.remove('hidden');

      renderMeHeader();
      renderSidebar();
      connectSocket();

      // Open general room by default on desktop
      if (state.conversations.length > 0 && window.innerWidth > 820) {
        const general = state.conversations.find((c) => c.id === 'room_general') || state.conversations[0];
        selectConversation(general.id, false);
      }
    } catch (err) {
      if (err.status === 401) {
        logoutLocal();
      } else {
        showToast(err.message, true);
      }
    }
  }

  function logoutLocal() {
    if (state.socket) {
      state.socket.disconnect();
      state.socket = null;
    }
    state.token = null;
    state.me = null;
    state.conversations = [];
    state.users.clear();
    state.messages.clear();
    state.activeConvId = null;
    localStorage.removeItem(STORAGE_TOKEN_KEY);
    $('app-shell').classList.add('hidden');
    $('auth-screen').classList.remove('hidden');
  }

  // ========== SOCKET.IO ==========
  function connectSocket() {
    if (state.socket) {
      state.socket.disconnect();
    }
    const socket = io({
      auth: { token: state.token },
      reconnection: true,
      reconnectionDelay: 1000
    });
    state.socket = socket;

    socket.on('connect', () => {
      $('connection-banner').classList.add('hidden');
    });

    socket.on('disconnect', () => {
      if (state.token) {
        $('connection-banner').classList.remove('hidden');
      }
    });

    socket.on('connect_error', (err) => {
      if (err && err.message === 'UNAUTHORIZED') {
        logoutLocal();
      }
    });

    socket.on('presence:update', ({ userId, online, lastSeen }) => {
      const u = state.users.get(userId);
      if (u) {
        u.online = online;
        u.lastSeen = lastSeen || u.lastSeen;
      }
      renderSidebar();
      if (state.activeConvId) {
        renderChatHeader();
        if (state.infoDrawerOpen) renderInfoDrawer();
      }
    });

    socket.on('user:joined', (user) => {
      if (!user || !user.id) return;
      state.users.set(user.id, user);
      renderSidebar();
      if (state.infoDrawerOpen) renderInfoDrawer();
    });

    socket.on('profile:updated', (user) => {
      if (!user || !user.id) return;
      state.users.set(user.id, user);
      if (state.me && user.id === state.me.id) {
        state.me = user;
        renderMeHeader();
      }
      renderSidebar();
      if (state.activeConvId) {
        renderChatHeader();
        renderMessages();
        if (state.infoDrawerOpen) renderInfoDrawer();
      }
    });

    socket.on('conversation:created', (conv) => {
      if (!conv || !conv.id) return;
      const exists = state.conversations.some((c) => c.id === conv.id);
      if (!exists) {
        state.conversations.unshift(conv);
      }
      socket.emit('conversation:join', conv.id);
      renderSidebar();
    });

    socket.on('conversation:updated', (patch) => {
      const conv = state.conversations.find((c) => c.id === patch.id);
      if (!conv) return;
      Object.assign(conv, patch);
      if (state.activeConvId === conv.id) {
        renderPinnedBar();
      }
    });

    socket.on('message:new', (msg) => {
      const conv = state.conversations.find((c) => c.id === msg.conversationId);
      if (conv) {
        conv.lastMessage = msg;
        conv.updatedAt = msg.createdAt;
        if (msg.type !== 'system') {
          conv.messageCount = (conv.messageCount || 0) + 1;
        }
      }

      const list = state.messages.get(msg.conversationId);
      if (list && !list.some((m) => m.id === msg.id)) {
        list.push(msg);
      }

      const isActive = state.activeConvId === msg.conversationId;
      const isMine = state.me && msg.senderId === state.me.id;

      if (isActive) {
        const vp = $('messages-viewport');
        const nearBottom = vp.scrollHeight - vp.scrollTop - vp.clientHeight < 140;
        renderMessages();
        if (nearBottom || isMine) {
          scrollToBottom(true);
        } else {
          $('btn-scroll-bottom').classList.remove('hidden');
          $('scroll-unread-dot').classList.remove('hidden');
        }
        if (!isMine && msg.type !== 'system') {
          socket.emit('messages:read', { conversationId: msg.conversationId });
          playNotificationSound();
        }
      } else if (conv && !isMine && msg.type !== 'system') {
        conv.unreadCount = (conv.unreadCount || 0) + 1;
        playNotificationSound();
        const sender = state.users.get(msg.senderId);
        const title = conv.type === 'dm' ? (sender ? sender.displayName : 'رسالة جديدة') : conv.name;
        const preview = messageSummaryText(msg);
        showToast(`${title}: ${preview.slice(0, 60)}`);
      }

      sortConversations();
      renderSidebar();
      if (isActive && state.infoDrawerOpen && msg.type === 'image') {
        renderInfoDrawer();
      }
    });

    socket.on('message:updated', (updated) => {
      const list = state.messages.get(updated.conversationId);
      if (list) {
        const idx = list.findIndex((m) => m.id === updated.id);
        if (idx > -1) list[idx] = updated;
      }
      const conv = state.conversations.find((c) => c.id === updated.conversationId);
      if (conv) {
        if (conv.lastMessage && conv.lastMessage.id === updated.id) {
          conv.lastMessage = updated;
        }
        if (conv.pinnedMessage && conv.pinnedMessage.id === updated.id) {
          conv.pinnedMessage = updated.deletedAt ? null : updated;
          if (updated.deletedAt) conv.pinnedMessageId = null;
        }
      }
      if (state.activeConvId === updated.conversationId) {
        renderMessages();
        renderPinnedBar();
      }
      renderSidebar();
    });

    socket.on('messages:read', ({ conversationId, userId, messageIds }) => {
      const list = state.messages.get(conversationId);
      if (!list) return;
      const idSet = new Set(messageIds || []);
      let changed = false;
      for (const m of list) {
        if (idSet.has(m.id)) {
          if (!Array.isArray(m.readBy)) m.readBy = [];
          if (!m.readBy.includes(userId)) {
            m.readBy.push(userId);
            changed = true;
          }
        }
      }
      if (changed && state.activeConvId === conversationId) {
        renderMessages();
      }
    });

    socket.on('typing:update', ({ conversationId, userId, displayName, isTyping }) => {
      if (userId === state.me.id) return;
      if (!state.typingMap.has(conversationId)) {
        state.typingMap.set(conversationId, new Map());
      }
      const map = state.typingMap.get(conversationId);
      if (isTyping) {
        const existing = map.get(userId);
        if (existing && existing.timer) clearTimeout(existing.timer);
        const timer = setTimeout(() => {
          map.delete(userId);
          renderTypingIndicator();
          renderSidebar();
          if (state.activeConvId === conversationId) renderChatHeader();
        }, 4500);
        map.set(userId, { displayName, timer });
      } else {
        const existing = map.get(userId);
        if (existing && existing.timer) clearTimeout(existing.timer);
        map.delete(userId);
      }
      renderSidebar();
      if (state.activeConvId === conversationId) {
        renderTypingIndicator();
        renderChatHeader();
      }
    });
  }

  function sortConversations() {
    state.conversations.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  }

  function getTypingNames(convId) {
    const map = state.typingMap.get(convId);
    if (!map || map.size === 0) return [];
    return Array.from(map.values()).map((v) => v.displayName);
  }

  function messageSummaryText(msg) {
    if (!msg) return 'لا توجد رسائل بعد';
    if (msg.deletedAt || msg.type === 'deleted') return 'تم حذف هذه الرسالة';
    if (msg.type === 'image') return msg.text ? `صورة: ${msg.text}` : 'أرسل صورة';
    if (msg.type === 'audio') return 'رسالة صوتية';
    if (msg.type === 'file') return `ملف: ${(msg.attachment && msg.attachment.name) || 'مرفق'}`;
    return msg.text || '';
  }

  // ========== RENDERING ==========
  function renderMeHeader() {
    if (!state.me) return;
    const av = $('me-avatar');
    av.outerHTML = renderAvatarHtml(state.me, 'avatar-md', true).replace('class="avatar', 'id="me-avatar" class="avatar');
    $('me-name').textContent = state.me.displayName;
    $('me-status').textContent = state.me.statusText || 'متصل الآن';
  }

  function renderSidebar() {
    const onlineCount = Array.from(state.users.values()).filter((u) => u.online).length;
    $('online-count-badge').textContent = String(onlineCount);

    const listEl = $('sidebar-list');
    const q = state.searchQuery.trim().toLowerCase();

    if (state.filter === 'people') {
      const members = Array.from(state.users.values())
        .filter((u) => {
          if (!q) return true;
          return (
            u.displayName.toLowerCase().includes(q) ||
            u.username.toLowerCase().includes(q) ||
            (u.bio || '').toLowerCase().includes(q)
          );
        })
        .sort((a, b) => {
          if (a.id === state.me.id) return -1;
          if (b.id === state.me.id) return 1;
          if (a.online !== b.online) return a.online ? -1 : 1;
          return a.displayName.localeCompare(b.displayName, 'ar');
        });

      if (members.length === 0) {
        listEl.innerHTML = '<div class="sidebar-empty">لا يوجد أعضاء مطابقون لبحثك.</div>';
        return;
      }

      const onlineMembers = members.filter((u) => u.online);
      const offlineMembers = members.filter((u) => !u.online);
      let html = '';

      if (onlineMembers.length > 0) {
        html += `<div class="list-section-label">متصلون الآن (${onlineMembers.length})</div>`;
        html += onlineMembers.map((u) => renderPersonRow(u)).join('');
      }
      if (offlineMembers.length > 0) {
        html += `<div class="list-section-label">أعضاء آخرون (${offlineMembers.length})</div>`;
        html += offlineMembers.map((u) => renderPersonRow(u)).join('');
      }
      listEl.innerHTML = html;

      listEl.querySelectorAll('[data-dm-user]').forEach((btn) => {
        btn.addEventListener('click', () => startDmWith(btn.dataset.dmUser));
      });
      return;
    }

    let items = state.conversations.filter((c) => {
      if (state.filter === 'rooms') return c.type === 'room';
      if (state.filter === 'dms') return c.type === 'dm';
      return true;
    });

    if (q) {
      items = items.filter((c) => {
        const title = getConvTitle(c).toLowerCase();
        const desc = (c.description || '').toLowerCase();
        const last = messageSummaryText(c.lastMessage).toLowerCase();
        return title.includes(q) || desc.includes(q) || last.includes(q);
      });
    }

    if (items.length === 0) {
      const emptyText = state.filter === 'dms'
        ? 'لا توجد محادثات خاصة بعد. انتقل إلى تبويب «الأعضاء» لبدء حديث مع أي شخص.'
        : 'لا توجد محادثات مطابقة لبحثك.';
      listEl.innerHTML = `<div class="sidebar-empty">${emptyText}</div>`;
      return;
    }

    listEl.innerHTML = items.map((conv) => {
      const isActive = conv.id === state.activeConvId;
      const typingNames = getTypingNames(conv.id);
      let previewText = messageSummaryText(conv.lastMessage);
      let isTyping = false;

      if (typingNames.length > 0) {
        isTyping = true;
        previewText = typingNames.length === 1 ? `${typingNames[0]} يكتب الآن...` : 'عدة أشخاص يكتبون الآن...';
      } else if (conv.lastMessage && conv.type === 'room' && conv.lastMessage.type !== 'system' && conv.lastMessage.senderId) {
        const sender = state.users.get(conv.lastMessage.senderId);
        const prefix = conv.lastMessage.senderId === state.me.id ? 'أنت: ' : sender ? `${sender.displayName}: ` : '';
        previewText = prefix + previewText;
      }

      const unread = conv.unreadCount > 0 && !isActive
        ? `<span class="unread-badge">${conv.unreadCount > 99 ? '99+' : conv.unreadCount}</span>`
        : '';

      return `
        <button type="button" class="conv-item${isActive ? ' active' : ''}" data-conv-id="${escapeHtml(conv.id)}" role="listitem">
          ${renderConvAvatarHtml(conv, 'avatar-md')}
          <div class="conv-body">
            <div class="conv-top">
              <span class="conv-title">${escapeHtml(getConvTitle(conv))}</span>
              <span class="conv-time">${escapeHtml(formatShortDate(conv.lastMessage ? conv.lastMessage.createdAt : conv.updatedAt))}</span>
            </div>
            <div class="conv-bottom">
              <span class="conv-preview${isTyping ? ' typing' : ''}">${escapeHtml(previewText)}</span>
              ${unread}
            </div>
          </div>
        </button>
      `;
    }).join('');

    listEl.querySelectorAll('[data-conv-id]').forEach((btn) => {
      btn.addEventListener('click', () => selectConversation(btn.dataset.convId, true));
    });
  }

  function renderPersonRow(u) {
    const isMe = u.id === state.me.id;
    const sub = isMe
      ? 'حسابك الشخصي'
      : u.online
        ? (u.statusText || 'متصل الآن')
        : formatLastSeen(u.lastSeen);
    const action = isMe
      ? ''
      : '<span class="person-action-tag">محادثة</span>';
    return `
      <button type="button" class="person-item" ${isMe ? 'disabled' : `data-dm-user="${escapeHtml(u.id)}"`} role="listitem">
        ${renderAvatarHtml(u, 'avatar-md', true)}
        <div class="conv-body">
          <span class="conv-title">${escapeHtml(u.displayName)}${u.isGuest ? ' <small style="color:var(--text-muted);font-weight:400">(ضيف)</small>' : ''}</span>
          <span class="conv-preview">${escapeHtml(sub)}</span>
        </div>
        ${action}
      </button>
    `;
  }

  async function selectConversation(convId, openMobile = true) {
    const conv = state.conversations.find((c) => c.id === convId);
    if (!conv) return;

    state.activeConvId = convId;
    state.replyTo = null;
    state.editingMsg = null;
    state.openReactMenuMsgId = null;
    renderComposerContext();
    closeChatSearch();

    $('empty-stage').classList.add('hidden');
    $('active-chat').classList.remove('hidden');
    if (openMobile) {
      $('app-shell').classList.add('mobile-chat-open');
    }

    conv.unreadCount = 0;
    renderSidebar();
    renderChatHeader();
    renderPinnedBar();

    if (state.socket) {
      state.socket.emit('conversation:join', convId);
    }

    if (!state.messages.has(convId)) {
      $('messages-list').innerHTML = '<div class="system-message">جاري تحميل الرسائل...</div>';
      try {
        const res = await api(`/api/conversations/${encodeURIComponent(convId)}/messages?limit=60`);
        state.messages.set(convId, res.messages || []);
        state.hasMore.set(convId, Boolean(res.hasMore));
      } catch (err) {
        showToast(err.message, true);
      }
    }

    renderMessages();
    renderTypingIndicator();
    scrollToBottom(false);

    if (state.socket) {
      state.socket.emit('messages:read', { conversationId: convId });
    }
    if (state.infoDrawerOpen) renderInfoDrawer();
    $('message-input').focus();
  }

  async function startDmWith(userId) {
    try {
      const res = await api('/api/conversations/dm', {
        method: 'POST',
        body: { targetUserId: userId }
      });
      const conv = res.conversation;
      if (!state.conversations.some((c) => c.id === conv.id)) {
        state.conversations.unshift(conv);
      }
      state.filter = 'all';
      document.querySelectorAll('.s-tab').forEach((b) => b.classList.toggle('active', b.dataset.filter === 'all'));
      selectConversation(conv.id, true);
    } catch (err) {
      showToast(err.message, true);
    }
  }

  function renderChatHeader() {
    const conv = state.conversations.find((c) => c.id === state.activeConvId);
    if (!conv) return;

    const avEl = $('chat-header-avatar');
    avEl.outerHTML = renderConvAvatarHtml(conv, 'avatar-md').replace('class="avatar', 'id="chat-header-avatar" class="avatar');
    $('chat-header-title').textContent = getConvTitle(conv);

    const subEl = $('chat-header-subtitle');
    subEl.className = '';
    const typingNames = getTypingNames(conv.id);
    if (typingNames.length > 0) {
      subEl.textContent = typingNames.length === 1 ? `${typingNames[0]} يكتب الآن...` : `${typingNames.join('، ')} يكتبون الآن...`;
      subEl.classList.add('is-typing');
    } else if (conv.type === 'dm') {
      const peer = getRoomPeer(conv);
      if (peer && peer.online) {
        subEl.textContent = peer.statusText || 'متصل الآن';
        subEl.classList.add('is-online');
      } else {
        subEl.textContent = peer ? formatLastSeen(peer.lastSeen) : 'غير متصل';
      }
    } else {
      const members = conv.isPublic ? Array.from(state.users.values()) : (conv.memberIds || []).map((id) => state.users.get(id)).filter(Boolean);
      const onlineNow = members.filter((u) => u && u.online).length;
      subEl.textContent = `${members.length} عضو • ${onlineNow} متصل الآن`;
    }
  }

  function renderPinnedBar() {
    const conv = state.conversations.find((c) => c.id === state.activeConvId);
    const bar = $('pinned-bar');
    if (!conv || !conv.pinnedMessage) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    $('pinned-snippet').textContent = messageSummaryText(conv.pinnedMessage);
  }

  function renderTypingIndicator() {
    const el = $('typing-indicator');
    const names = getTypingNames(state.activeConvId);
    if (!names.length) {
      el.classList.add('hidden');
      return;
    }
    $('typing-text').textContent = names.length === 1 ? `${names[0]} يكتب الآن...` : `${names.join('، ')} يكتبون الآن...`;
    el.classList.remove('hidden');
  }

  function renderMessages() {
    const conv = state.conversations.find((c) => c.id === state.activeConvId);
    const listEl = $('messages-list');
    if (!conv) return;

    const msgs = state.messages.get(conv.id) || [];
    $('btn-load-older').classList.toggle('hidden', !state.hasMore.get(conv.id));

    if (msgs.length === 0) {
      listEl.innerHTML = '<div class="system-message">لا توجد رسائل هنا بعد — ابدأ الحديث الآن!</div>';
      return;
    }

    let html = '';
    let lastDateStr = '';
    let prevSenderId = null;
    let prevTimeMs = 0;

    const msgById = new Map(msgs.map((m) => [m.id, m]));

    for (const msg of msgs) {
      const dateStr = new Date(msg.createdAt).toDateString();
      if (dateStr !== lastDateStr) {
        html += `<div class="date-divider"><span>${escapeHtml(formatDateDivider(msg.createdAt))}</span></div>`;
        lastDateStr = dateStr;
        prevSenderId = null;
      }

      if (msg.type === 'system') {
        html += `<div class="system-message">${escapeHtml(msg.text)}</div>`;
        prevSenderId = null;
        continue;
      }

      const isMine = msg.senderId === state.me.id;
      const sender = state.users.get(msg.senderId);
      const timeMs = new Date(msg.createdAt).getTime();
      const grouped = prevSenderId === msg.senderId && (timeMs - prevTimeMs) < 5 * 60 * 1000;
      prevSenderId = msg.senderId;
      prevTimeMs = timeMs;

      const isDeleted = msg.type === 'deleted' || Boolean(msg.deletedAt);
      const showAvatar = !isMine && conv.type === 'room';
      const showSenderName = !isMine && conv.type === 'room' && !grouped;

      let replyHtml = '';
      if (!isDeleted && msg.replyToId) {
        const ref = msgById.get(msg.replyToId);
        if (ref) {
          const refUser = state.users.get(ref.senderId);
          const refName = ref.senderId === state.me.id ? 'أنت' : (refUser ? refUser.displayName : 'رسالة');
          replyHtml = `
            <div class="msg-reply-quote" data-jump-msg="${escapeHtml(ref.id)}">
              <span class="msg-reply-author">${escapeHtml(refName)}</span>
              <span class="msg-reply-snippet">${escapeHtml(messageSummaryText(ref))}</span>
            </div>
          `;
        }
      }

      let mediaHtml = '';
      if (!isDeleted && msg.attachment) {
        if (msg.type === 'image') {
          mediaHtml = `<img src="${escapeHtml(msg.attachment.url)}" alt="${escapeHtml(msg.attachment.name)}" class="msg-image" data-lightbox="${escapeHtml(msg.attachment.url)}" loading="lazy" />`;
        } else if (msg.type === 'audio') {
          mediaHtml = `<audio src="${escapeHtml(msg.attachment.url)}" controls class="msg-audio"></audio>`;
        } else {
          mediaHtml = `
            <a href="${escapeHtml(msg.attachment.url)}" download="${escapeHtml(msg.attachment.name)}" class="msg-file-card">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
              <div class="msg-file-meta">
                <span class="msg-file-name">${escapeHtml(msg.attachment.name)}</span>
                <span class="msg-file-size">${escapeHtml(formatBytes(msg.attachment.size))}</span>
              </div>
            </a>
          `;
        }
      }

      const textHtml = isDeleted
        ? '<p class="msg-text">تم حذف هذه الرسالة</p>'
        : (msg.text ? `<p class="msg-text">${linkify(msg.text)}</p>` : '');

      const editedHtml = !isDeleted && msg.editedAt ? '<span>تم التعديل</span>' : '';

      let ticksHtml = '';
      if (isMine && !isDeleted) {
        const readCount = (msg.readBy || []).filter((id) => id !== state.me.id).length;
        const isRead = readCount > 0;
        ticksHtml = isRead
          ? `<span class="msg-ticks read" title="تمت القراءة"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 7 17l-5-5"/><path d="m22 10-7.5 7.5L13 16"/></svg></span>`
          : `<span class="msg-ticks" title="تم الإرسال"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>`;
      }

      // Reactions
      const reactionEntries = Object.entries(msg.reactions || {}).filter(([, ids]) => Array.isArray(ids) && ids.length > 0);
      const reactionsHtml = reactionEntries.length > 0
        ? `<div class="msg-reactions">${reactionEntries.map(([emoji, ids]) => {
            const mine = ids.includes(state.me.id);
            return `<button type="button" class="reaction-chip${mine ? ' mine' : ''}" data-react-msg="${escapeHtml(msg.id)}" data-emoji="${escapeHtml(emoji)}"><span>${emoji}</span><span>${ids.length}</span></button>`;
          }).join('')}</div>`
        : '';

      // Quick react popover
      const quickReactBar = state.openReactMenuMsgId === msg.id
        ? `<div class="quick-react-bar">${QUICK_REACTIONS.map((e) => `<button type="button" class="quick-react-btn" data-react-msg="${escapeHtml(msg.id)}" data-emoji="${e}">${e}</button>`).join('')}</div>`
        : '';

      const actionsHtml = isDeleted ? '' : `
        <div class="msg-actions">
          <button type="button" class="msg-action-btn" data-open-react="${escapeHtml(msg.id)}" title="تفاعل">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>
          </button>
          <button type="button" class="msg-action-btn" data-reply-msg="${escapeHtml(msg.id)}" title="رد">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/></svg>
          </button>
          <button type="button" class="msg-action-btn" data-pin-msg="${escapeHtml(msg.id)}" title="تثبيت">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>
          </button>
          ${isMine && msg.type === 'text' ? `
            <button type="button" class="msg-action-btn" data-edit-msg="${escapeHtml(msg.id)}" title="تعديل">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            </button>
          ` : ''}
          ${isMine ? `
            <button type="button" class="msg-action-btn danger" data-delete-msg="${escapeHtml(msg.id)}" title="حذف">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>
            </button>
          ` : ''}
        </div>
      `;

      html += `
        <article class="msg-row ${isMine ? 'outgoing' : 'incoming'}${grouped ? ' grouped' : ''}" id="msg-${escapeHtml(msg.id)}">
          ${showAvatar ? `<div class="msg-avatar-slot">${grouped ? '' : renderAvatarHtml(sender, 'avatar-sm', false)}</div>` : ''}
          <div class="msg-content-col">
            ${showSenderName ? `<span class="msg-sender-name" data-dm-sender="${escapeHtml(msg.senderId)}">${escapeHtml(sender ? sender.displayName : 'مستخدم')}</span>` : ''}
            <div class="msg-bubble-wrap">
              ${quickReactBar}
              <div class="msg-bubble${isDeleted ? ' deleted' : ''}">
                ${replyHtml}
                ${mediaHtml}
                ${textHtml}
                <div class="msg-meta">
                  ${editedHtml}
                  <span>${escapeHtml(formatTime(msg.createdAt))}</span>
                  ${ticksHtml}
                </div>
              </div>
              ${actionsHtml}
            </div>
            ${reactionsHtml}
          </div>
        </article>
      `;
    }

    listEl.innerHTML = html;
    bindMessageEvents(listEl, msgById);
  }

  function bindMessageEvents(container, msgById) {
    container.querySelectorAll('[data-lightbox]').forEach((img) => {
      img.addEventListener('click', () => openLightbox(img.dataset.lightbox));
    });
    container.querySelectorAll('[data-jump-msg]').forEach((el) => {
      el.addEventListener('click', () => jumpToMessage(el.dataset.jumpMsg));
    });
    container.querySelectorAll('[data-dm-sender]').forEach((el) => {
      el.addEventListener('click', () => startDmWith(el.dataset.dmSender));
    });
    container.querySelectorAll('[data-open-react]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.openReact;
        state.openReactMenuMsgId = state.openReactMenuMsgId === id ? null : id;
        renderMessages();
      });
    });
    container.querySelectorAll('[data-react-msg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.openReactMenuMsgId = null;
        if (state.socket) {
          state.socket.emit('message:react', {
            messageId: btn.dataset.reactMsg,
            emoji: btn.dataset.emoji
          });
        }
      });
    });
    container.querySelectorAll('[data-reply-msg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const msg = msgById.get(btn.dataset.replyMsg);
        if (!msg) return;
        state.editingMsg = null;
        state.replyTo = msg;
        renderComposerContext();
        $('message-input').focus();
      });
    });
    container.querySelectorAll('[data-edit-msg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const msg = msgById.get(btn.dataset.editMsg);
        if (!msg) return;
        state.replyTo = null;
        state.editingMsg = msg;
        $('message-input').value = msg.text;
        autoGrowInput();
        renderComposerContext();
        $('message-input').focus();
      });
    });
    container.querySelectorAll('[data-delete-msg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!confirm('هل تريد حذف هذه الرسالة؟')) return;
        state.socket.emit('message:delete', { messageId: btn.dataset.deleteMsg }, (res) => {
          if (res && res.error) showToast(res.error, true);
        });
      });
    });
    container.querySelectorAll('[data-pin-msg]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await api(`/api/conversations/${encodeURIComponent(state.activeConvId)}/pin`, {
            method: 'POST',
            body: { messageId: btn.dataset.pinMsg }
          });
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  }

  function jumpToMessage(msgId) {
    const el = document.getElementById(`msg-${msgId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('highlighted');
    setTimeout(() => el.classList.remove('highlighted'), 1600);
  }

  function scrollToBottom(smooth = true) {
    const vp = $('messages-viewport');
    vp.scrollTo({ top: vp.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    $('btn-scroll-bottom').classList.add('hidden');
    $('scroll-unread-dot').classList.add('hidden');
  }

  function renderComposerContext() {
    const bar = $('composer-context');
    if (state.editingMsg) {
      bar.classList.remove('hidden');
      $('composer-context-label').textContent = 'تعديل الرسالة';
      $('composer-context-preview').textContent = state.editingMsg.text;
    } else if (state.replyTo) {
      const sender = state.users.get(state.replyTo.senderId);
      bar.classList.remove('hidden');
      $('composer-context-label').textContent = `رد على ${state.replyTo.senderId === state.me.id ? 'رسالتك' : (sender ? sender.displayName : 'مستخدم')}`;
      $('composer-context-preview').textContent = messageSummaryText(state.replyTo);
    } else {
      bar.classList.add('hidden');
    }
  }

  function renderPendingAttachment() {
    const wrap = $('pending-attachment');
    const preview = $('pending-attachment-preview');
    if (!state.pendingAttachment) {
      wrap.classList.add('hidden');
      preview.innerHTML = '';
      return;
    }
    wrap.classList.remove('hidden');
    const a = state.pendingAttachment;
    if (a.type === 'image') {
      preview.innerHTML = `<img src="${escapeHtml(a.url)}" alt="" /><span>${escapeHtml(a.name)}</span>`;
    } else {
      preview.innerHTML = `<span>📎 ${escapeHtml(a.name)} (${escapeHtml(formatBytes(a.size))})</span>`;
    }
  }

  function renderInfoDrawer() {
    const conv = state.conversations.find((c) => c.id === state.activeConvId);
    const body = $('info-drawer-body');
    if (!conv) return;

    const msgs = state.messages.get(conv.id) || [];
    const sharedImages = msgs.filter((m) => m.type === 'image' && m.attachment && !m.deletedAt).slice(-9).reverse();

    if (conv.type === 'dm') {
      const peer = getRoomPeer(conv);
      body.innerHTML = `
        <div class="drawer-hero">
          ${renderAvatarHtml(peer, 'avatar-xl', true)}
          <h4>${escapeHtml(peer ? peer.displayName : 'مستخدم')}</h4>
          <p dir="ltr">@${escapeHtml(peer ? peer.username : '')}</p>
          <p>${escapeHtml(peer && peer.bio ? peer.bio : 'لا توجد نبذة شخصية بعد.')}</p>
          <p style="font-size:12px;color:var(--brand)">${escapeHtml(peer && peer.online ? (peer.statusText || 'متصل الآن') : formatLastSeen(peer && peer.lastSeen))}</p>
        </div>
        ${sharedImages.length > 0 ? `
          <div class="drawer-section">
            <h5>الصور المشتركة (${sharedImages.length})</h5>
            <div class="drawer-media-grid">
              ${sharedImages.map((m) => `<img src="${escapeHtml(m.attachment.url)}" alt="" data-lightbox="${escapeHtml(m.attachment.url)}" />`).join('')}
            </div>
          </div>
        ` : ''}
      `;
    } else {
      const members = conv.isPublic
        ? Array.from(state.users.values())
        : (conv.memberIds || []).map((id) => state.users.get(id)).filter(Boolean);
      members.sort((a, b) => (b.online ? 1 : 0) - (a.online ? 1 : 0));

      body.innerHTML = `
        <div class="drawer-hero">
          ${renderConvAvatarHtml(conv, 'avatar-xl')}
          <h4>${escapeHtml(conv.name)}</h4>
          <p>${escapeHtml(conv.description || 'غرفة نقاش وتواصل فوري')}</p>
        </div>
        <div class="drawer-section">
          <h5>الأعضاء (${members.length})</h5>
          <div class="drawer-member-list">
            ${members.map((u) => renderPersonRow(u)).join('')}
          </div>
        </div>
        ${sharedImages.length > 0 ? `
          <div class="drawer-section">
            <h5>الصور المشتركة (${sharedImages.length})</h5>
            <div class="drawer-media-grid">
              ${sharedImages.map((m) => `<img src="${escapeHtml(m.attachment.url)}" alt="" data-lightbox="${escapeHtml(m.attachment.url)}" />`).join('')}
            </div>
          </div>
        ` : ''}
      `;
      body.querySelectorAll('[data-dm-user]').forEach((btn) => {
        btn.addEventListener('click', () => startDmWith(btn.dataset.dmUser));
      });
    }

    body.querySelectorAll('[data-lightbox]').forEach((img) => {
      img.addEventListener('click', () => openLightbox(img.dataset.lightbox));
    });
  }

  // ========== SENDING & COMPOSER ==========
  function autoGrowInput() {
    const input = $('message-input');
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 132)}px`;
  }

  function emitTyping(active) {
    if (!state.socket || !state.activeConvId) return;
    if (active && !isCurrentlyTyping) {
      isCurrentlyTyping = true;
      state.socket.emit('typing:start', { conversationId: state.activeConvId });
    } else if (!active && isCurrentlyTyping) {
      isCurrentlyTyping = false;
      state.socket.emit('typing:stop', { conversationId: state.activeConvId });
    }
  }

  function sendMessage() {
    if (!state.activeConvId || !state.socket) return;
    const input = $('message-input');
    const text = input.value.trim();

    if (state.editingMsg) {
      if (!text) return;
      state.socket.emit('message:edit', { messageId: state.editingMsg.id, text }, (res) => {
        if (res && res.error) showToast(res.error, true);
      });
      state.editingMsg = null;
      input.value = '';
      autoGrowInput();
      renderComposerContext();
      return;
    }

    if (!text && !state.pendingAttachment) return;

    const attachment = state.pendingAttachment
      ? {
          url: state.pendingAttachment.url,
          name: state.pendingAttachment.name,
          mime: state.pendingAttachment.mime,
          size: state.pendingAttachment.size
        }
      : null;

    const type = state.pendingAttachment ? state.pendingAttachment.type : 'text';

    state.socket.emit('message:send', {
      conversationId: state.activeConvId,
      text,
      type,
      attachment,
      replyToId: state.replyTo ? state.replyTo.id : null
    }, (res) => {
      if (res && res.error) {
        showToast(res.error, true);
      }
    });

    input.value = '';
    autoGrowInput();
    state.replyTo = null;
    state.pendingAttachment = null;
    renderComposerContext();
    renderPendingAttachment();
    emitTyping(false);
    input.focus();
  }

  async function uploadFile(file) {
    const form = new FormData();
    form.append('file', file);
    const data = await api('/api/upload', { method: 'POST', body: form });
    let type = 'file';
    if (data.mime.startsWith('image/')) type = 'image';
    else if (data.mime.startsWith('audio/')) type = 'audio';
    return { ...data, type };
  }

  // Voice recording
  async function startVoiceRecording() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
      showToast('التسجيل الصوتي غير مدعوم في هذا المتصفح أو يحتاج اتصالاً آمناً.', true);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      state.recordingCancelled = false;
      state.recordingChunks = [];
      state.recordingSeconds = 0;

      const recorder = new MediaRecorder(stream);
      state.mediaRecorder = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) state.recordingChunks.push(e.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        clearInterval(state.recordingTimer);
        $('composer-recording-row').classList.add('hidden');
        $('composer-normal-row').classList.remove('hidden');

        if (state.recordingCancelled || state.recordingChunks.length === 0) return;

        const blob = new Blob(state.recordingChunks, { type: recorder.mimeType || 'audio/webm' });
        const ext = (recorder.mimeType || '').includes('ogg') ? 'ogg' : 'webm';
        const file = new File([blob], `voice_${Date.now()}.${ext}`, { type: blob.type });
        try {
          const uploaded = await uploadFile(file);
          state.socket.emit('message:send', {
            conversationId: state.activeConvId,
            text: '',
            type: 'audio',
            attachment: uploaded
          });
        } catch (err) {
          showToast(err.message, true);
        }
      };

      recorder.start();
      $('composer-normal-row').classList.add('hidden');
      $('composer-recording-row').classList.remove('hidden');
      $('rec-timer').textContent = '00:00';
      state.recordingTimer = setInterval(() => {
        state.recordingSeconds += 1;
        const m = String(Math.floor(state.recordingSeconds / 60)).padStart(2, '0');
        const s = String(state.recordingSeconds % 60).padStart(2, '0');
        $('rec-timer').textContent = `${m}:${s}`;
        if (state.recordingSeconds >= 120) {
          recorder.stop();
        }
      }, 1000);
    } catch {
      showToast('يرجى السماح باستخدام الميكروفون لتسجيل رسالة صوتية.', true);
    }
  }

  // ========== MODALS & SEARCH ==========
  function openModal(id) {
    $(id).classList.remove('hidden');
  }

  function closeModal(id) {
    $(id).classList.add('hidden');
  }

  function openLightbox(url) {
    $('lightbox-img').src = url;
    $('lightbox').classList.remove('hidden');
  }

  function closeChatSearch() {
    $('chat-search-bar').classList.add('hidden');
    $('chat-search-input').value = '';
    $('chat-search-count').textContent = '';
  }

  function openNewRoomModal() {
    $('room-name-input').value = '';
    $('room-desc-input').value = '';
    document.querySelector('input[name="roomPrivacy"][value="public"]').checked = true;
    $('room-members-picker-wrap').classList.add('hidden');

    const others = Array.from(state.users.values()).filter((u) => u.id !== state.me.id);
    $('room-members-picker').innerHTML = others.length
      ? others.map((u) => `
          <label class="picker-member-row">
            <input type="checkbox" value="${escapeHtml(u.id)}" />
            ${renderAvatarHtml(u, 'avatar-sm', true)}
            <span>${escapeHtml(u.displayName)}</span>
          </label>
        `).join('')
      : '<div style="padding:8px;color:var(--text-muted);font-size:12.5px">لا يوجد أعضاء آخرون مسجلون بعد.</div>';

    openModal('modal-new-room');
  }

  function openProfileModal() {
    if (!state.me) return;
    state.selectedProfileColor = state.me.avatarColor;
    state.pendingAvatarUrl = state.me.avatarUrl;
    $('profile-display-input').value = state.me.displayName;
    $('profile-status-input').value = state.me.statusText || '';
    $('profile-bio-input').value = state.me.bio || '';
    renderProfilePreviewAvatar();
    fillColorPicker('profile-color-picker', state.selectedProfileColor, (c) => {
      state.selectedProfileColor = c;
      renderProfilePreviewAvatar();
    });
    openModal('modal-profile');
  }

  function renderProfilePreviewAvatar() {
    const temp = {
      ...state.me,
      avatarColor: state.selectedProfileColor,
      avatarUrl: state.pendingAvatarUrl
    };
    const el = $('profile-avatar-preview');
    el.outerHTML = renderAvatarHtml(temp, 'avatar-xl', false).replace('class="avatar', 'id="profile-avatar-preview" class="avatar');
    $('btn-remove-avatar').classList.toggle('hidden', !state.pendingAvatarUrl);
  }

  function initEmojiPopover() {
    const pop = $('emoji-popover');
    pop.innerHTML = EMOJI_LIST.map((e) => `<button type="button" class="emoji-cell">${e}</button>`).join('');
    pop.querySelectorAll('.emoji-cell').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = $('message-input');
        input.value += btn.textContent;
        autoGrowInput();
        input.focus();
      });
    });
  }

  // ========== EVENT WIRING ==========
  function bindEvents() {
    initAuthUI();
    initEmojiPopover();

    // Theme & sound
    $('btn-theme-toggle').addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(next);
    });
    $('btn-sound-toggle').addEventListener('click', () => {
      state.soundEnabled = !state.soundEnabled;
      applySoundUI();
      showToast(state.soundEnabled ? 'تم تفعيل صوت الإشعارات' : 'تم كتم صوت الإشعارات');
    });

    // Sidebar search & tabs
    $('sidebar-search').addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      renderSidebar();
    });
    document.querySelectorAll('.s-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.filter = btn.dataset.filter;
        document.querySelectorAll('.s-tab').forEach((b) => b.classList.toggle('active', b === btn));
        renderSidebar();
      });
    });

    // Mobile back
    $('btn-mobile-back').addEventListener('click', () => {
      $('app-shell').classList.remove('mobile-chat-open');
    });

    // Info drawer
    const toggleInfo = () => {
      state.infoDrawerOpen = !state.infoDrawerOpen;
      $('info-drawer').classList.toggle('hidden', !state.infoDrawerOpen);
      if (state.infoDrawerOpen) renderInfoDrawer();
    };
    $('btn-toggle-info').addEventListener('click', toggleInfo);
    $('btn-header-info').addEventListener('click', toggleInfo);
    $('btn-close-info').addEventListener('click', () => {
      state.infoDrawerOpen = false;
      $('info-drawer').classList.add('hidden');
    });

    // In-chat search
    $('btn-chat-search').addEventListener('click', () => {
      const bar = $('chat-search-bar');
      bar.classList.toggle('hidden');
      if (!bar.classList.contains('hidden')) $('chat-search-input').focus();
    });
    $('btn-close-chat-search').addEventListener('click', closeChatSearch);
    let searchTimer = null;
    $('chat-search-input').addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      const q = e.target.value.trim();
      if (!q || !state.activeConvId) {
        $('chat-search-count').textContent = '';
        return;
      }
      searchTimer = setTimeout(async () => {
        try {
          const res = await api(`/api/conversations/${encodeURIComponent(state.activeConvId)}/search?q=${encodeURIComponent(q)}`);
          const hits = res.messages || [];
          $('chat-search-count').textContent = hits.length ? `${hits.length} نتيجة` : 'لا نتائج';
          if (hits.length) jumpToMessage(hits[hits.length - 1].id);
        } catch {
          // Ignore
        }
      }, 260);
    });

    // Pinned bar
    $('btn-jump-pinned').addEventListener('click', () => {
      const conv = state.conversations.find((c) => c.id === state.activeConvId);
      if (conv && conv.pinnedMessageId) jumpToMessage(conv.pinnedMessageId);
    });
    $('btn-unpin').addEventListener('click', async () => {
      if (!state.activeConvId) return;
      try {
        await api(`/api/conversations/${encodeURIComponent(state.activeConvId)}/pin`, {
          method: 'POST',
          body: { messageId: null }
        });
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // Load older messages
    $('btn-load-older').addEventListener('click', async () => {
      const convId = state.activeConvId;
      const list = state.messages.get(convId) || [];
      if (!list.length) return;
      const vp = $('messages-viewport');
      const prevHeight = vp.scrollHeight;
      try {
        const res = await api(`/api/conversations/${encodeURIComponent(convId)}/messages?before=${encodeURIComponent(list[0].id)}&limit=50`);
        state.messages.set(convId, [...(res.messages || []), ...list]);
        state.hasMore.set(convId, Boolean(res.hasMore));
        renderMessages();
        vp.scrollTop = vp.scrollHeight - prevHeight;
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // Scroll indicator
    $('messages-viewport').addEventListener('scroll', () => {
      const vp = $('messages-viewport');
      const dist = vp.scrollHeight - vp.scrollTop - vp.clientHeight;
      const show = dist > 220;
      $('btn-scroll-bottom').classList.toggle('hidden', !show);
      if (!show) $('scroll-unread-dot').classList.add('hidden');
    });
    $('btn-scroll-bottom').addEventListener('click', () => scrollToBottom(true));

    // Composer
    const input = $('message-input');
    input.addEventListener('input', () => {
      autoGrowInput();
      if (input.value.trim()) {
        emitTyping(true);
        clearTimeout(typingStopTimer);
        typingStopTimer = setTimeout(() => emitTyping(false), 1800);
      } else {
        emitTyping(false);
      }
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        sendMessage();
        requestAnimationFrame(() => {
          if (input.value === '\n') {
            input.value = '';
            autoGrowInput();
          }
        });
      }
    });
    $('btn-send').addEventListener('click', sendMessage);

    $('btn-cancel-context').addEventListener('click', () => {
      state.replyTo = null;
      state.editingMsg = null;
      renderComposerContext();
    });

    // Emoji popover
    $('btn-emoji').addEventListener('click', (e) => {
      e.stopPropagation();
      $('emoji-popover').classList.toggle('hidden');
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#emoji-popover') && !e.target.closest('#btn-emoji')) {
        $('emoji-popover').classList.add('hidden');
      }
      if (state.openReactMenuMsgId && !e.target.closest('.quick-react-bar') && !e.target.closest('[data-open-react]')) {
        state.openReactMenuMsgId = null;
        renderMessages();
      }
    });

    // File attachments
    $('btn-attach').addEventListener('click', () => $('file-input').click());
    $('file-input').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        showToast('جاري رفع الملف...');
        state.pendingAttachment = await uploadFile(file);
        renderPendingAttachment();
        $('message-input').focus();
      } catch (err) {
        showToast(err.message, true);
      }
    });
    $('btn-clear-attachment').addEventListener('click', () => {
      state.pendingAttachment = null;
      renderPendingAttachment();
    });

    // Voice recording
    $('btn-record-voice').addEventListener('click', startVoiceRecording);
    $('btn-rec-cancel').addEventListener('click', () => {
      state.recordingCancelled = true;
      if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
        state.mediaRecorder.stop();
      }
    });
    $('btn-rec-send').addEventListener('click', () => {
      state.recordingCancelled = false;
      if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
        state.mediaRecorder.stop();
      }
    });

    // Close modals
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.modal-backdrop').forEach((bg) => {
      bg.addEventListener('click', (e) => {
        if (e.target === bg) bg.classList.add('hidden');
      });
    });

    // New room modal
    $('btn-new-room').addEventListener('click', openNewRoomModal);
    document.querySelectorAll('input[name="roomPrivacy"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        $('room-members-picker-wrap').classList.toggle('hidden', radio.value !== 'private' || !radio.checked);
      });
    });
    $('form-new-room').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = $('room-name-input').value.trim();
      const description = $('room-desc-input').value.trim();
      const isPublic = document.querySelector('input[name="roomPrivacy"]:checked').value === 'public';
      const memberIds = Array.from(document.querySelectorAll('#room-members-picker input:checked')).map((c) => c.value);
      try {
        const res = await api('/api/conversations/room', {
          method: 'POST',
          body: { name, description, isPublic, memberIds }
        });
        if (!state.conversations.some((c) => c.id === res.conversation.id)) {
          state.conversations.unshift(res.conversation);
        }
        closeModal('modal-new-room');
        showToast(`تم إنشاء «${name}» بنجاح`);
        selectConversation(res.conversation.id, true);
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // Profile modal
    $('btn-open-profile').addEventListener('click', openProfileModal);
    $('btn-upload-avatar').addEventListener('click', () => $('profile-avatar-input').click());
    $('profile-avatar-input').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const up = await uploadFile(file);
        if (up.type !== 'image') {
          showToast('يرجى اختيار ملف صورة صالح.', true);
          return;
        }
        state.pendingAvatarUrl = up.url;
        renderProfilePreviewAvatar();
      } catch (err) {
        showToast(err.message, true);
      }
    });
    $('btn-remove-avatar').addEventListener('click', () => {
      state.pendingAvatarUrl = null;
      renderProfilePreviewAvatar();
    });
    $('form-profile').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/me', {
          method: 'PATCH',
          body: {
            displayName: $('profile-display-input').value.trim(),
            statusText: $('profile-status-input').value.trim(),
            bio: $('profile-bio-input').value.trim(),
            avatarColor: state.selectedProfileColor,
            avatarUrl: state.pendingAvatarUrl
          }
        });
        state.me = res.user;
        state.users.set(state.me.id, state.me);
        renderMeHeader();
        renderSidebar();
        closeModal('modal-profile');
        showToast('تم حفظ تعديلات ملفك الشخصي');
      } catch (err) {
        showToast(err.message, true);
      }
    });
    $('btn-logout').addEventListener('click', async () => {
      try {
        await api('/api/auth/logout', { method: 'POST' });
      } catch {
        // Ignore
      }
      closeModal('modal-profile');
      logoutLocal();
    });

    // Lightbox
    $('btn-close-lightbox').addEventListener('click', () => $('lightbox').classList.add('hidden'));
    $('lightbox').addEventListener('click', (e) => {
      if (e.target === $('lightbox')) $('lightbox').classList.add('hidden');
    });
  }

  // Boot
  const savedTheme = localStorage.getItem(STORAGE_THEME_KEY) || 'light';
  applyTheme(savedTheme);
  applySoundUI();
  bindEvents();

  if (state.token) {
    bootstrapApp();
  }
})();
