const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

const AVATAR_COLORS = [
  '#0f766e',
  '#15803d',
  '#0369a1',
  '#b45309',
  '#be123c',
  '#0e7490',
  '#3f6212',
  '#c2410c',
  '#334155',
  '#047857'
];

function createId(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derived = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derived.length) return false;
    return crypto.timingSafeEqual(keyBuf, derived);
  } catch {
    return false;
  }
}

function defaultState() {
  const now = new Date().toISOString();
  const rooms = [
    {
      id: 'room_general',
      type: 'room',
      isPublic: true,
      name: 'المجلس العام',
      slug: 'عام',
      description: 'مساحة مفتوحة للترحيب والتعارف والنقاشات اليومية بين جميع الأعضاء.',
      icon: 'forum',
      createdBy: 'system',
      memberIds: [],
      pinnedMessageId: null,
      createdAt: now,
      updatedAt: now,
      welcomeText: 'مرحباً بكم في المجلس العام! هذه غرفة محادثة فورية حقيقية — يمكنك بدء الحديث الآن أو دعوة أصدقائك للانضمام.'
    },
    {
      id: 'room_tech',
      type: 'room',
      isPublic: true,
      name: 'تقنية وبرمجة',
      slug: 'تقنية',
      description: 'مناقشة تطوير الويب، الذكاء الاصطناعي، التطبيقات، وكل ما يخص التقنية.',
      icon: 'code',
      createdBy: 'system',
      memberIds: [],
      pinnedMessageId: null,
      createdAt: now,
      updatedAt: now,
      welcomeText: 'أهلاً بك في غرفة التقنية والبرمجة! شارك مشاريعك، استفساراتك، أو أحدث ما تعلمته.'
    },
    {
      id: 'room_culture',
      type: 'room',
      isPublic: true,
      name: 'ثقافة وكتب',
      slug: 'ثقافة',
      description: 'اقتراحات كتب، مقالات، أفكار، وحوارات هادئة في الثقافة والمعرفة.',
      icon: 'book',
      createdBy: 'system',
      memberIds: [],
      pinnedMessageId: null,
      createdAt: now,
      updatedAt: now,
      welcomeText: 'مساحة هادئة لمحبي القراءة والثقافة. ما الكتاب أو الفكرة التي تشغلك حالياً؟'
    },
    {
      id: 'room_lounge',
      type: 'room',
      isPublic: true,
      name: 'الاستراحة',
      slug: 'استراحة',
      description: 'دردشة خفيفة، ترفيه، مشاركة يوميات، وأحاديث عفوية.',
      icon: 'coffee',
      createdBy: 'system',
      memberIds: [],
      pinnedMessageId: null,
      createdAt: now,
      updatedAt: now,
      welcomeText: 'خذ استراحة قصيرة وتبادل الأحاديث الخفيفة مع الأعضاء المتصلين الآن.'
    }
  ];

  const messages = [];
  const conversations = rooms.map(({ welcomeText, ...room }) => {
    const msgId = createId('msg');
    messages.push({
      id: msgId,
      conversationId: room.id,
      senderId: 'system',
      text: welcomeText,
      type: 'system',
      attachment: null,
      replyToId: null,
      reactions: {},
      readBy: [],
      editedAt: null,
      deletedAt: null,
      createdAt: now
    });
    return room;
  });

  return {
    users: [],
    sessions: [],
    conversations,
    messages
  };
}

class Store {
  constructor() {
    this.saveTimer = null;
    this.data = this._load();
  }

  _load() {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      if (!fs.existsSync(STORE_PATH)) {
        const initial = defaultState();
        fs.writeFileSync(STORE_PATH, JSON.stringify(initial, null, 2), 'utf8');
        return initial;
      }
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        users: Array.isArray(parsed.users) ? parsed.users : [],
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
        messages: Array.isArray(parsed.messages) ? parsed.messages : []
      };
    } catch (err) {
      console.error('Failed to load store, reinitializing:', err);
      const initial = defaultState();
      this._writeSync(initial);
      return initial;
    }
  }

  _writeSync(data = this.data) {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmp = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, STORE_PATH);
  }

  scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      try {
        this._writeSync();
      } catch (err) {
        console.error('Failed to persist store:', err);
      }
    }, 120);
  }

  flush() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this._writeSync();
  }

  publicUser(user, onlineSet = new Set()) {
    if (!user) return null;
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      bio: user.bio || '',
      statusText: user.statusText || 'متاح للمحادثة',
      avatarColor: user.avatarColor || AVATAR_COLORS[0],
      avatarUrl: user.avatarUrl || null,
      isGuest: Boolean(user.isGuest),
      online: onlineSet.has(user.id),
      lastSeen: user.lastSeen || user.createdAt,
      createdAt: user.createdAt
    };
  }
}

module.exports = {
  Store,
  AVATAR_COLORS,
  createId,
  hashPassword,
  verifyPassword
};
