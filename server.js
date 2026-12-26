const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const { Server } = require('socket.io');
const { Store, AVATAR_COLORS, createId, hashPassword, verifyPassword } = require('./db');

const PORT = process.env.PORT || 3000;
const UPLOAD_DIR = process.env.UPLOAD_DIR ? path.resolve(process.env.UPLOAD_DIR) : path.join(__dirname, 'uploads');

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const store = new Store();
const app = express();
app.set('trust proxy', 1);
const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 10 * 1024 * 1024
});

// Track active socket IDs per userId: Map<userId, Set<socketId>>
const onlineSockets = new Map();

function getOnlineUserIds() {
  return new Set(onlineSockets.keys());
}

function isUserOnline(userId) {
  const set = onlineSockets.get(userId);
  return Boolean(set && set.size > 0);
}

function addOnlineSocket(userId, socketId) {
  let set = onlineSockets.get(userId);
  const wasOffline = !set || set.size === 0;
  if (!set) {
    set = new Set();
    onlineSockets.set(userId, set);
  }
  set.add(socketId);
  return wasOffline;
}

function removeOnlineSocket(userId, socketId) {
  const set = onlineSockets.get(userId);
  if (!set) return false;
  set.delete(socketId);
  if (set.size === 0) {
    onlineSockets.delete(userId);
    return true;
  }
  return false;
}

// Middleware
app.use(express.json({ limit: '2mb' }));

// Security headers for uploaded files
app.use('/uploads', (req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
}, express.static(UPLOAD_DIR));

app.use(express.static(path.join(__dirname, 'public')));

// Helpers
function sanitizeUsername(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_\u0600-\u06FF.-]/g, '').slice(0, 32);
}

function sanitizeDisplayName(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\s+/g, ' ').slice(0, 48);
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  store.data.sessions.push({
    token,
    userId,
    createdAt: new Date().toISOString()
  });
  // Keep latest 500 sessions max
  if (store.data.sessions.length > 500) {
    store.data.sessions = store.data.sessions.slice(-500);
  }
  store.scheduleSave();
  return token;
}

function getUserByToken(token) {
  if (!token || typeof token !== 'string') return null;
  const session = store.data.sessions.find((s) => s.token === token);
  if (!session) return null;
  return store.data.users.find((u) => u.id === session.userId) || null;
}

function extractToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return req.headers['x-auth-token'] || null;
}

function requireAuth(req, res, next) {
  const token = extractToken(req);
  const user = getUserByToken(token);
  if (!user) {
    return res.status(401).json({ error: 'يرجى تسجيل الدخول للمتابعة' });
  }
  req.user = user;
  req.token = token;
  next();
}

function canAccessConversation(userId, conversation) {
  if (!conversation) return false;
  if (conversation.type === 'room' && conversation.isPublic) return true;
  return Array.isArray(conversation.memberIds) && conversation.memberIds.includes(userId);
}

function serializeMessage(msg) {
  return {
    id: msg.id,
    conversationId: msg.conversationId,
    senderId: msg.senderId,
    text: msg.deletedAt ? '' : msg.text,
    type: msg.deletedAt ? 'deleted' : msg.type,
    attachment: msg.deletedAt ? null : msg.attachment,
    replyToId: msg.replyToId || null,
    reactions: msg.reactions || {},
    readBy: Array.isArray(msg.readBy) ? msg.readBy : [],
    editedAt: msg.editedAt || null,
    deletedAt: msg.deletedAt || null,
    createdAt: msg.createdAt
  };
}

function serializeConversationForUser(conv, userId) {
  const convMessages = store.data.messages.filter((m) => m.conversationId === conv.id);
  const lastMsg = convMessages.length ? serializeMessage(convMessages[convMessages.length - 1]) : null;
  const unreadCount = convMessages.filter(
    (m) => m.senderId !== userId && m.type !== 'system' && !m.deletedAt && !(m.readBy || []).includes(userId)
  ).length;
  const pinnedMessage = conv.pinnedMessageId
    ? convMessages.find((m) => m.id === conv.pinnedMessageId && !m.deletedAt) || null
    : null;

  return {
    id: conv.id,
    type: conv.type,
    isPublic: Boolean(conv.isPublic),
    name: conv.name,
    slug: conv.slug || null,
    description: conv.description || '',
    icon: conv.icon || 'forum',
    createdBy: conv.createdBy,
    memberIds: conv.memberIds || [],
    pinnedMessageId: pinnedMessage ? pinnedMessage.id : null,
    pinnedMessage: pinnedMessage ? serializeMessage(pinnedMessage) : null,
    lastMessage: lastMsg,
    unreadCount,
    messageCount: convMessages.filter((m) => m.type !== 'system').length,
    createdAt: conv.createdAt,
    updatedAt: conv.updatedAt
  };
}

function joinPublicRoomsForUser(userId) {
  let changed = false;
  for (const conv of store.data.conversations) {
    if (conv.type === 'room' && conv.isPublic) {
      if (!conv.memberIds.includes(userId)) {
        conv.memberIds.push(userId);
        changed = true;
      }
    }
  }
  if (changed) store.scheduleSave();
}

function pushSystemMessage(conversationId, text) {
  const now = new Date().toISOString();
  const msg = {
    id: createId('msg'),
    conversationId,
    senderId: 'system',
    text,
    type: 'system',
    attachment: null,
    replyToId: null,
    reactions: {},
    readBy: [],
    editedAt: null,
    deletedAt: null,
    createdAt: now
  };
  store.data.messages.push(msg);
  const conv = store.data.conversations.find((c) => c.id === conversationId);
  if (conv) conv.updatedAt = now;
  store.scheduleSave();
  io.to(conversationId).emit('message:new', serializeMessage(msg));
  return msg;
}

// File upload configuration
const ALLOWED_MIME_PREFIXES = ['image/', 'audio/'];
const ALLOWED_EXACT_MIMES = new Set([
  'application/pdf',
  'text/plain',
  'application/zip',
  'application/x-zip-compressed',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/json'
]);

const uploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 10);
    cb(null, `${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`);
  }
});

const upload = multer({
  storage: uploadStorage,
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const mime = (file.mimetype || '').toLowerCase();
    const ok = ALLOWED_MIME_PREFIXES.some((p) => mime.startsWith(p)) || ALLOWED_EXACT_MIMES.has(mime);
    if (!ok) {
      return cb(new Error('نوع الملف غير مدعوم. يمكنك رفع الصور، الصوت، ملفات PDF أو المستندات.'));
    }
    cb(null, true);
  }
});

// ========== AUTH ROUTES ==========

app.post('/api/auth/register', (req, res) => {
  const displayName = sanitizeDisplayName(req.body.displayName);
  const username = sanitizeUsername(req.body.username);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const avatarColor = AVATAR_COLORS.includes(req.body.avatarColor)
    ? req.body.avatarColor
    : AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];

  if (displayName.length < 2) {
    return res.status(400).json({ error: 'يرجى إدخال اسم ظاهر مكون من حرفين على الأقل.' });
  }
  if (username.length < 3) {
    return res.status(400).json({ error: 'اسم المستخدم يجب أن يكون 3 أحرف على الأقل (بدون مسافات).' });
  }
  if (password.length < 4) {
    return res.status(400).json({ error: 'كلمة المرور يجب أن تكون 4 أحرف على الأقل.' });
  }

  const exists = store.data.users.some((u) => u.username === username);
  if (exists) {
    return res.status(409).json({ error: 'اسم المستخدم هذا محجوز بالفعل، جرّب اسماً آخر.' });
  }

  const now = new Date().toISOString();
  const user = {
    id: createId('usr'),
    username,
    displayName,
    passwordHash: hashPassword(password),
    bio: '',
    statusText: 'متاح للمحادثة',
    avatarColor,
    avatarUrl: null,
    isGuest: false,
    createdAt: now,
    lastSeen: now
  };

  store.data.users.push(user);
  joinPublicRoomsForUser(user.id);
  const token = createSession(user.id);
  store.scheduleSave();

  const pub = store.publicUser(user, getOnlineUserIds());
  io.emit('user:joined', pub);
  pushSystemMessage('room_general', `انضمّ ${user.displayName} إلى مِرسال`);

  res.status(201).json({ token, user: pub });
});

app.post('/api/auth/login', (req, res) => {
  const username = sanitizeUsername(req.body.username);
  const password = typeof req.body.password === 'string' ? req.body.password : '';

  if (!username || !password) {
    return res.status(400).json({ error: 'يرجى إدخال اسم المستخدم وكلمة المرور.' });
  }

  const user = store.data.users.find((u) => u.username === username && !u.isGuest);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة.' });
  }

  user.lastSeen = new Date().toISOString();
  joinPublicRoomsForUser(user.id);
  const token = createSession(user.id);
  store.scheduleSave();

  res.json({ token, user: store.publicUser(user, getOnlineUserIds()) });
});

app.post('/api/auth/guest', (req, res) => {
  const displayName = sanitizeDisplayName(req.body.displayName);
  if (displayName.length < 2) {
    return res.status(400).json({ error: 'يرجى إدخال اسمك للانضمام الفوري.' });
  }

  const suffix = crypto.randomBytes(2).toString('hex');
  const username = `guest_${suffix}`;
  const avatarColor = AVATAR_COLORS.includes(req.body.avatarColor)
    ? req.body.avatarColor
    : AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
  const now = new Date().toISOString();

  const user = {
    id: createId('usr'),
    username,
    displayName,
    passwordHash: null,
    bio: 'ضيف في مِرسال',
    statusText: 'متصل الآن',
    avatarColor,
    avatarUrl: null,
    isGuest: true,
    createdAt: now,
    lastSeen: now
  };

  store.data.users.push(user);
  joinPublicRoomsForUser(user.id);
  const token = createSession(user.id);
  store.scheduleSave();

  const pub = store.publicUser(user, getOnlineUserIds());
  io.emit('user:joined', pub);
  pushSystemMessage('room_general', `انضمّ ${user.displayName} كضيف إلى المجلس العام`);

  res.status(201).json({ token, user: pub });
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
  store.data.sessions = store.data.sessions.filter((s) => s.token !== req.token);
  req.user.lastSeen = new Date().toISOString();
  store.scheduleSave();
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json({ user: store.publicUser(req.user, getOnlineUserIds()) });
});

app.patch('/api/me', requireAuth, (req, res) => {
  const user = req.user;
  if (typeof req.body.displayName === 'string') {
    const clean = sanitizeDisplayName(req.body.displayName);
    if (clean.length < 2) {
      return res.status(400).json({ error: 'الاسم الظاهر يجب أن يكون حرفين على الأقل.' });
    }
    user.displayName = clean;
  }
  if (typeof req.body.bio === 'string') {
    user.bio = req.body.bio.trim().slice(0, 180);
  }
  if (typeof req.body.statusText === 'string') {
    user.statusText = req.body.statusText.trim().slice(0, 60) || 'متاح للمحادثة';
  }
  if (AVATAR_COLORS.includes(req.body.avatarColor)) {
    user.avatarColor = req.body.avatarColor;
  }
  if (req.body.avatarUrl === null || (typeof req.body.avatarUrl === 'string' && req.body.avatarUrl.startsWith('/uploads/'))) {
    user.avatarUrl = req.body.avatarUrl;
  }
  store.scheduleSave();
  const pub = store.publicUser(user, getOnlineUserIds());
  io.emit('profile:updated', pub);
  res.json({ user: pub });
});

// ========== UPLOAD ROUTE ==========

app.post('/api/upload', requireAuth, (req, res) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'تعذر رفع الملف.' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'لم يتم اختيار ملف للرفع.' });
    }
    let originalName = req.file.originalname || 'file';
    try {
      originalName = Buffer.from(originalName, 'latin1').toString('utf8');
    } catch {
      // Keep original name
    }
    res.json({
      url: `/uploads/${req.file.filename}`,
      name: originalName.slice(0, 120),
      mime: req.file.mimetype || 'application/octet-stream',
      size: req.file.size
    });
  });
});

// ========== BOOTSTRAP & USERS ==========

app.get('/api/bootstrap', requireAuth, (req, res) => {
  const onlineSet = getOnlineUserIds();
  joinPublicRoomsForUser(req.user.id);

  const conversations = store.data.conversations
    .filter((c) => canAccessConversation(req.user.id, c))
    .map((c) => serializeConversationForUser(c, req.user.id))
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));

  const users = store.data.users.map((u) => store.publicUser(u, onlineSet));

  res.json({
    user: store.publicUser(req.user, onlineSet),
    conversations,
    users,
    avatarColors: AVATAR_COLORS
  });
});

app.get('/api/users', requireAuth, (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const onlineSet = getOnlineUserIds();
  const list = store.data.users
    .filter((u) => {
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        (u.bio || '').toLowerCase().includes(q)
      );
    })
    .map((u) => store.publicUser(u, onlineSet));
  res.json({ users: list });
});

// ========== CONVERSATION ROUTES ==========

app.post('/api/conversations/room', requireAuth, (req, res) => {
  const name = sanitizeDisplayName(req.body.name);
  const description = typeof req.body.description === 'string' ? req.body.description.trim().slice(0, 200) : '';
  const isPublic = req.body.isPublic !== false;
  const icon = ['forum', 'code', 'book', 'coffee', 'sparkles', 'globe', 'music', 'briefcase'].includes(req.body.icon)
    ? req.body.icon
    : 'forum';
  const extraMembers = Array.isArray(req.body.memberIds) ? req.body.memberIds : [];

  if (name.length < 2) {
    return res.status(400).json({ error: 'يرجى إدخال اسم للغرفة (حرفان على الأقل).' });
  }

  const now = new Date().toISOString();
  const memberSet = new Set([req.user.id]);
  for (const id of extraMembers) {
    if (store.data.users.some((u) => u.id === id)) {
      memberSet.add(id);
    }
  }
  if (isPublic) {
    for (const u of store.data.users) {
      memberSet.add(u.id);
    }
  }

  const conv = {
    id: createId('room'),
    type: 'room',
    isPublic,
    name,
    slug: name.replace(/\s+/g, '-').slice(0, 30),
    description,
    icon,
    createdBy: req.user.id,
    memberIds: Array.from(memberSet),
    pinnedMessageId: null,
    createdAt: now,
    updatedAt: now
  };

  store.data.conversations.push(conv);
  store.scheduleSave();

  const sysText = `أنشأ ${req.user.displayName} ${isPublic ? 'الغرفة العامة' : 'المجموعة الخاصة'} «${name}»`;
  pushSystemMessage(conv.id, sysText);

  const payload = serializeConversationForUser(conv, req.user.id);
  if (isPublic) {
    io.emit('conversation:created', { ...payload, unreadCount: 0 });
  } else {
    for (const memberId of conv.memberIds) {
      const sockSet = onlineSockets.get(memberId);
      if (sockSet) {
        for (const sid of sockSet) {
          const s = io.sockets.sockets.get(sid);
          if (s) {
            s.join(conv.id);
            s.emit('conversation:created', serializeConversationForUser(conv, memberId));
          }
        }
      }
    }
  }

  res.status(201).json({ conversation: payload });
});

app.post('/api/conversations/dm', requireAuth, (req, res) => {
  const targetUserId = req.body.targetUserId;
  if (!targetUserId || targetUserId === req.user.id) {
    return res.status(400).json({ error: 'لا يمكنك بدء محادثة خاصة مع هذا الحساب.' });
  }
  const target = store.data.users.find((u) => u.id === targetUserId);
  if (!target) {
    return res.status(404).json({ error: 'المستخدم غير موجود.' });
  }

  let conv = store.data.conversations.find(
    (c) =>
      c.type === 'dm' &&
      c.memberIds.length === 2 &&
      c.memberIds.includes(req.user.id) &&
      c.memberIds.includes(targetUserId)
  );

  let isNew = false;
  if (!conv) {
    isNew = true;
    const now = new Date().toISOString();
    conv = {
      id: createId('dm'),
      type: 'dm',
      isPublic: false,
      name: '',
      slug: null,
      description: '',
      icon: 'dm',
      createdBy: req.user.id,
      memberIds: [req.user.id, targetUserId],
      pinnedMessageId: null,
      createdAt: now,
      updatedAt: now
    };
    store.data.conversations.push(conv);
    store.scheduleSave();
  }

  for (const uid of conv.memberIds) {
    const sockSet = onlineSockets.get(uid);
    if (sockSet) {
      for (const sid of sockSet) {
        const s = io.sockets.sockets.get(sid);
        if (s) {
          s.join(conv.id);
          if (isNew) {
            s.emit('conversation:created', serializeConversationForUser(conv, uid));
          }
        }
      }
    }
  }

  res.json({ conversation: serializeConversationForUser(conv, req.user.id) });
});

app.get('/api/conversations/:id/messages', requireAuth, (req, res) => {
  const conv = store.data.conversations.find((c) => c.id === req.params.id);
  if (!conv || !canAccessConversation(req.user.id, conv)) {
    return res.status(404).json({ error: 'المحادثة غير موجودة أو لا تملك صلاحية الوصول.' });
  }

  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 60, 1), 150);
  const before = req.query.before;

  let list = store.data.messages.filter((m) => m.conversationId === conv.id);
  if (before) {
    const idx = list.findIndex((m) => m.id === before);
    if (idx > -1) {
      list = list.slice(0, idx);
    }
  }
  const hasMore = list.length > limit;
  const page = list.slice(-limit).map(serializeMessage);

  res.json({ messages: page, hasMore });
});

app.get('/api/conversations/:id/search', requireAuth, (req, res) => {
  const conv = store.data.conversations.find((c) => c.id === req.params.id);
  if (!conv || !canAccessConversation(req.user.id, conv)) {
    return res.status(404).json({ error: 'المحادثة غير موجودة.' });
  }
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  if (!q) return res.json({ messages: [] });

  const results = store.data.messages
    .filter(
      (m) =>
        m.conversationId === conv.id &&
        !m.deletedAt &&
        m.type !== 'system' &&
        (m.text || '').toLowerCase().includes(q)
    )
    .slice(-50)
    .map(serializeMessage);
  res.json({ messages: results });
});

app.post('/api/conversations/:id/pin', requireAuth, (req, res) => {
  const conv = store.data.conversations.find((c) => c.id === req.params.id);
  if (!conv || !canAccessConversation(req.user.id, conv)) {
    return res.status(404).json({ error: 'المحادثة غير موجودة.' });
  }
  const { messageId } = req.body;
  if (!messageId || conv.pinnedMessageId === messageId) {
    conv.pinnedMessageId = null;
  } else {
    const exists = store.data.messages.some((m) => m.id === messageId && m.conversationId === conv.id && !m.deletedAt);
    if (!exists) return res.status(404).json({ error: 'الرسالة غير موجودة.' });
    conv.pinnedMessageId = messageId;
  }
  store.scheduleSave();
  io.to(conv.id).emit('conversation:updated', {
    id: conv.id,
    pinnedMessageId: conv.pinnedMessageId,
    pinnedMessage: conv.pinnedMessageId
      ? serializeMessage(store.data.messages.find((m) => m.id === conv.pinnedMessageId))
      : null
  });
  res.json({ pinnedMessageId: conv.pinnedMessageId });
});

app.post('/api/conversations/:id/read', requireAuth, (req, res) => {
  const conv = store.data.conversations.find((c) => c.id === req.params.id);
  if (!conv || !canAccessConversation(req.user.id, conv)) {
    return res.status(404).json({ error: 'المحادثة غير موجودة.' });
  }
  const updatedIds = markConversationRead(conv.id, req.user.id);
  if (updatedIds.length > 0) {
    io.to(conv.id).emit('messages:read', {
      conversationId: conv.id,
      userId: req.user.id,
      messageIds: updatedIds
    });
  }
  res.json({ ok: true, count: updatedIds.length });
});

function markConversationRead(conversationId, userId) {
  const updatedIds = [];
  for (const m of store.data.messages) {
    if (m.conversationId === conversationId && m.senderId !== userId && m.type !== 'system') {
      if (!Array.isArray(m.readBy)) m.readBy = [];
      if (!m.readBy.includes(userId)) {
        m.readBy.push(userId);
        updatedIds.push(m.id);
      }
    }
  }
  if (updatedIds.length > 0) store.scheduleSave();
  return updatedIds;
}

// ========== SOCKET.IO ==========

io.use((socket, next) => {
  const token = socket.handshake.auth && socket.handshake.auth.token;
  const user = getUserByToken(token);
  if (!user) {
    return next(new Error('UNAUTHORIZED'));
  }
  socket.user = user;
  next();
});

io.on('connection', (socket) => {
  const user = socket.user;
  const cameOnline = addOnlineSocket(user.id, socket.id);

  // Join all accessible conversations
  for (const conv of store.data.conversations) {
    if (canAccessConversation(user.id, conv)) {
      socket.join(conv.id);
    }
  }

  user.lastSeen = new Date().toISOString();
  store.scheduleSave();

  if (cameOnline) {
    io.emit('presence:update', {
      userId: user.id,
      online: true,
      lastSeen: user.lastSeen
    });
  }

  socket.on('conversation:join', (conversationId) => {
    const conv = store.data.conversations.find((c) => c.id === conversationId);
    if (conv && canAccessConversation(user.id, conv)) {
      socket.join(conv.id);
    }
  });

  socket.on('message:send', (payload, ack) => {
    try {
      const convId = payload && payload.conversationId;
      const conv = store.data.conversations.find((c) => c.id === convId);
      if (!conv || !canAccessConversation(user.id, conv)) {
        if (typeof ack === 'function') ack({ error: 'لا تملك صلاحية الإرسال في هذه المحادثة.' });
        return;
      }

      const rawText = typeof payload.text === 'string' ? payload.text.trim() : '';
      const attachment = payload.attachment && typeof payload.attachment === 'object' ? payload.attachment : null;
      const msgType = ['text', 'image', 'file', 'audio'].includes(payload.type) ? payload.type : 'text';

      if (!rawText && !attachment) {
        if (typeof ack === 'function') ack({ error: 'الرسالة فارغة.' });
        return;
      }
      if (rawText.length > 4000) {
        if (typeof ack === 'function') ack({ error: 'تجاوزت الرسالة الحد المسموح به (4000 حرف).' });
        return;
      }

      let safeAttachment = null;
      if (attachment && typeof attachment.url === 'string' && attachment.url.startsWith('/uploads/')) {
        safeAttachment = {
          url: attachment.url,
          name: String(attachment.name || 'file').slice(0, 120),
          mime: String(attachment.mime || 'application/octet-stream').slice(0, 80),
          size: Number(attachment.size) || 0
        };
      }

      let replyToId = null;
      if (payload.replyToId) {
        const ref = store.data.messages.find((m) => m.id === payload.replyToId && m.conversationId === conv.id);
        if (ref) replyToId = ref.id;
      }

      const now = new Date().toISOString();
      const msg = {
        id: createId('msg'),
        conversationId: conv.id,
        senderId: user.id,
        text: rawText,
        type: safeAttachment ? msgType : 'text',
        attachment: safeAttachment,
        replyToId,
        reactions: {},
        readBy: [user.id],
        editedAt: null,
        deletedAt: null,
        createdAt: now
      };

      store.data.messages.push(msg);
      conv.updatedAt = now;
      store.scheduleSave();

      const serialized = serializeMessage(msg);
      // Ensure sender is joined to room
      socket.join(conv.id);
      io.to(conv.id).emit('message:new', serialized);

      if (typeof ack === 'function') {
        ack({ ok: true, message: serialized, clientTempId: payload.clientTempId });
      }
    } catch (err) {
      console.error('message:send error:', err);
      if (typeof ack === 'function') ack({ error: 'تعذر إرسال الرسالة، حاول مجدداً.' });
    }
  });

  socket.on('message:edit', (payload, ack) => {
    const msg = store.data.messages.find((m) => m.id === (payload && payload.messageId));
    if (!msg || msg.deletedAt || msg.senderId !== user.id) {
      if (typeof ack === 'function') ack({ error: 'لا يمكن تعديل هذه الرسالة.' });
      return;
    }
    const text = typeof payload.text === 'string' ? payload.text.trim() : '';
    if (!text || text.length > 4000) {
      if (typeof ack === 'function') ack({ error: 'نص الرسالة غير صالح.' });
      return;
    }
    msg.text = text;
    msg.editedAt = new Date().toISOString();
    store.scheduleSave();
    io.to(msg.conversationId).emit('message:updated', serializeMessage(msg));
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('message:delete', (payload, ack) => {
    const msg = store.data.messages.find((m) => m.id === (payload && payload.messageId));
    if (!msg || msg.senderId !== user.id) {
      if (typeof ack === 'function') ack({ error: 'لا يمكن حذف هذه الرسالة.' });
      return;
    }
    msg.deletedAt = new Date().toISOString();
    msg.text = '';
    msg.attachment = null;
    msg.reactions = {};
    store.scheduleSave();
    io.to(msg.conversationId).emit('message:updated', serializeMessage(msg));
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('message:react', (payload) => {
    const msg = store.data.messages.find((m) => m.id === (payload && payload.messageId));
    if (!msg || msg.deletedAt || msg.type === 'system') return;
    const conv = store.data.conversations.find((c) => c.id === msg.conversationId);
    if (!conv || !canAccessConversation(user.id, conv)) return;
    const emoji = typeof payload.emoji === 'string' ? payload.emoji.slice(0, 8) : '';
    if (!emoji) return;

    if (!msg.reactions) msg.reactions = {};
    const list = Array.isArray(msg.reactions[emoji]) ? msg.reactions[emoji] : [];
    const idx = list.indexOf(user.id);
    if (idx > -1) {
      list.splice(idx, 1);
      if (list.length === 0) delete msg.reactions[emoji];
      else msg.reactions[emoji] = list;
    } else {
      list.push(user.id);
      msg.reactions[emoji] = list;
    }
    store.scheduleSave();
    io.to(msg.conversationId).emit('message:updated', serializeMessage(msg));
  });

  socket.on('typing:start', ({ conversationId } = {}) => {
    if (!conversationId) return;
    const conv = store.data.conversations.find((c) => c.id === conversationId);
    if (!conv || !canAccessConversation(user.id, conv)) return;
    socket.to(conversationId).emit('typing:update', {
      conversationId,
      userId: user.id,
      displayName: user.displayName,
      isTyping: true
    });
  });

  socket.on('typing:stop', ({ conversationId } = {}) => {
    if (!conversationId) return;
    socket.to(conversationId).emit('typing:update', {
      conversationId,
      userId: user.id,
      displayName: user.displayName,
      isTyping: false
    });
  });

  socket.on('messages:read', ({ conversationId } = {}) => {
    if (!conversationId) return;
    const conv = store.data.conversations.find((c) => c.id === conversationId);
    if (!conv || !canAccessConversation(user.id, conv)) return;
    const updatedIds = markConversationRead(conversationId, user.id);
    if (updatedIds.length > 0) {
      io.to(conversationId).emit('messages:read', {
        conversationId,
        userId: user.id,
        messageIds: updatedIds
      });
    }
  });

  socket.on('disconnect', () => {
    const wentOffline = removeOnlineSocket(user.id, socket.id);
    user.lastSeen = new Date().toISOString();
    store.scheduleSave();
    if (wentOffline) {
      io.emit('presence:update', {
        userId: user.id,
        online: false,
        lastSeen: user.lastSeen
      });
    }
  });
});

// Health check endpoint for cloud hosting platforms
app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    uptime: Math.floor(process.uptime()),
    onlineUsers: onlineSockets.size
  });
});

// SPA fallback for non-API routes
app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/api/') && !req.path.startsWith('/uploads/') && !req.path.startsWith('/socket.io/')) {
    return res.sendFile(path.join(__dirname, 'public', 'index.html'));
  }
  next();
});

process.on('SIGINT', () => {
  store.flush();
  process.exit(0);
});

process.on('SIGTERM', () => {
  store.flush();
  process.exit(0);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Mirsal chat server running on http://localhost:${PORT}`);
});
