const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const app = express();
app.use(cors());
app.use(express.json());

const db = new DatabaseSync('nkroot.db');

// ---------- ТАБЛИЦЫ ----------
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    backup_password TEXT NOT NULL,
    is_verified INTEGER DEFAULT 0,
    is_developer INTEGER DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    content TEXT NOT NULL,
    likes INTEGER DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS likes (
    user_id INTEGER NOT NULL,
    post_id INTEGER NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, post_id)
  );

  CREATE TABLE IF NOT EXISTS follows (
    follower_id INTEGER NOT NULL,
    following_id INTEGER NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(follower_id, following_id)
  );

  CREATE TABLE IF NOT EXISTS chats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    is_group INTEGER DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS chat_members (
    chat_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    UNIQUE(chat_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
`);

// ---------- ХЭШ НИКА STEAM ----------
const DEV_STEAM_HASH = crypto
  .createHash('sha256')
  .update('barsik_prime228')
  .digest('hex');

// ---------- ПОЛЬЗОВАТЕЛИ ----------
app.post('/api/register', (req, res) => {
  try {
    const { username, email, password, backup_password } = req.body;
    if (!username || !email || !password || !backup_password) {
      return res.status(400).json({ error: 'Заполни все поля' });
    }

    const result = db.prepare(`
      INSERT INTO users (username, email, password, backup_password)
      VALUES (?, ?, ?, ?)
    `).run(username, email, password, backup_password);

    res.json({ id: result.lastInsertRowid, username, email });
  } catch (e) {
    res.status(400).json({ error: 'Имя или почта уже заняты' });
  }
});

app.post('/api/login', (req, res) => {
  const { login, password } = req.body;
  if (!login || !password) return res.status(400).json({ error: 'Заполни поля' });

  const user = db.prepare(`
    SELECT * FROM users WHERE username = ? OR email = ?
  `).get(login, login);

  if (!user || user.password !== password) {
    return res.status(401).json({ error: 'Неверный логин или пароль' });
  }

  res.json({
    id: user.id,
    username: user.username,
    email: user.email,
    is_verified: user.is_verified,
    is_developer: user.is_developer
  });
});

app.post('/api/login/backup', (req, res) => {
  const { login, backup_password } = req.body;
  if (!login || !backup_password) return res.status(400).json({ error: 'Заполни поля' });

  const user = db.prepare(`
    SELECT * FROM users WHERE username = ? OR email = ?
  `).get(login, login);

  if (!user || user.backup_password !== backup_password) {
    return res.status(401).json({ error: 'Неверный логин или резервный пароль' });
  }

  res.json({
    id: user.id,
    username: user.username,
    email: user.email,
    is_verified: user.is_verified,
    is_developer: user.is_developer
  });
});

app.get('/api/users/:id', (req, res) => {
  const user = db.prepare(`
    SELECT id, username, email, is_verified, is_developer, created_at
    FROM users WHERE id = ?
  `).get(req.params.id);
  if (!user) return res.status(404).json({ error: 'Не найден' });
  res.json(user);
});

// ---------- ПОСТЫ ----------
app.get('/api/feed', (req, res) => {
  const posts = db.prepare(`
    SELECT p.*, u.username, u.is_verified, u.is_developer
    FROM posts p JOIN users u ON p.user_id = u.id
    ORDER BY p.id DESC
  `).all();
  res.json(posts);
});

app.post('/api/posts', (req, res) => {
  const { user_id, type, content } = req.body;
  const result = db.prepare(`
    INSERT INTO posts (user_id, type, content) VALUES (?, ?, ?)
  `).run(user_id, type, content);
  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(result.lastInsertRowid);
  res.json(post);
});

// ---------- ЛАЙКИ ----------
app.post('/api/likes', (req, res) => {
  const { user_id, post_id } = req.body;
  const exists = db.prepare('SELECT 1 FROM likes WHERE user_id = ? AND post_id = ?').get(user_id, post_id);

  if (exists) {
    db.prepare('DELETE FROM likes WHERE user_id = ? AND post_id = ?').run(user_id, post_id);
    db.prepare('UPDATE posts SET likes = likes - 1 WHERE id = ?').run(post_id);
    return res.json({ liked: false });
  } else {
    db.prepare('INSERT INTO likes (user_id, post_id) VALUES (?, ?)').run(user_id, post_id);
    db.prepare('UPDATE posts SET likes = likes + 1 WHERE id = ?').run(post_id);
    return res.json({ liked: true });
  }
});

app.get('/api/users/:id/likes/given', (req, res) => {
  const rows = db.prepare(`
    SELECT p.* FROM likes l JOIN posts p ON l.post_id = p.id
    WHERE l.user_id = ? ORDER BY l.created_at DESC
  `).all(req.params.id);
  res.json(rows);
});

app.get('/api/users/:id/likes/received', (req, res) => {
  const rows = db.prepare(`
    SELECT p.id, p.content, p.likes FROM posts p WHERE p.user_id = ?
  `).all(req.params.id);
  res.json(rows);
});

// ---------- ПОДПИСКИ ----------
app.post('/api/follow', (req, res) => {
  const { follower_id, following_id } = req.body;
  const exists = db.prepare('SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?')
    .get(follower_id, following_id);

  if (exists) {
    db.prepare('DELETE FROM follows WHERE follower_id = ? AND following_id = ?')
      .run(follower_id, following_id);
    return res.json({ following: false });
  } else {
    db.prepare('INSERT INTO follows (follower_id, following_id) VALUES (?, ?)')
      .run(follower_id, following_id);
    return res.json({ following: true });
  }
});

app.get('/api/users/:id/followers', (req, res) => {
  const rows = db.prepare(`
    SELECT u.id, u.username FROM follows f JOIN users u ON f.follower_id = u.id
    WHERE f.following_id = ?
  `).all(req.params.id);
  res.json(rows);
});

app.get('/api/users/:id/following', (req, res) => {
  const rows = db.prepare(`
    SELECT u.id, u.username FROM follows f JOIN users u ON f.following_id = u.id
    WHERE f.follower_id = ?
  `).all(req.params.id);
  res.json(rows);
});

// ---------- ПОИСК ----------
app.get('/api/search', (req, res) => {
  const q = `%${req.query.q || ''}%`;
  const posts = db.prepare(`
    SELECT p.*, u.username FROM posts p JOIN users u ON p.user_id = u.id
    WHERE p.content LIKE ? ORDER BY p.id DESC
  `).all(q);
  res.json(posts);
});

// ---------- ЧАТЫ ----------
app.post('/api/chats', (req, res) => {
  const { name, is_group, members } = req.body;
  const result = db.prepare('INSERT INTO chats (name, is_group) VALUES (?, ?)')
    .run(name || null, is_group ? 1 : 0);
  const chatId = result.lastInsertRowid;
  const insertMember = db.prepare('INSERT INTO chat_members (chat_id, user_id) VALUES (?, ?)');
  for (const uid of members) insertMember.run(chatId, uid);
  res.json({ id: chatId });
});

app.get('/api/chats/:userId', (req, res) => {
  const rows = db.prepare(`
    SELECT c.* FROM chats c JOIN chat_members m ON c.id = m.chat_id
    WHERE m.user_id = ?
  `).all(req.params.userId);
  res.json(rows);
});

app.post('/api/messages', (req, res) => {
  const { chat_id, user_id, content } = req.body;
  const result = db.prepare('INSERT INTO messages (chat_id, user_id, content) VALUES (?, ?, ?)')
    .run(chat_id, user_id, content);
  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(result.lastInsertRowid);
  res.json(msg);
});

app.get('/api/messages/:chatId', (req, res) => {
  const rows = db.prepare(`
    SELECT m.*, u.username FROM messages m JOIN users u ON m.user_id = u.id
    WHERE m.chat_id = ? ORDER BY m.id ASC
  `).all(req.params.chatId);
  res.json(rows);
});

// ---------- ВЕРИФИКАЦИЯ РАЗРАБОТЧИКА ----------
const DEV_QUESTIONS = [
  { id: 1, answer: 'B' },
  { id: 2, answer: 'B' },
  { id: 3, answer: 'C' },
  { id: 4, answer: 'B' }
];

app.post('/api/dev-test', (req, res) => {
  const { answers, steam_nick, user_id } = req.body;

  let score = 0;
  for (const q of DEV_QUESTIONS) {
    if (answers && answers[q.id] === q.answer) score++;
  }

  const steamHash = crypto.createHash('sha256')
    .update((steam_nick || '').trim().toLowerCase())
    .digest('hex');
  const steamOk = steamHash === DEV_STEAM_HASH;

  const passed = score >= 3 && steamOk;

  if (passed && user_id) {
    db.prepare('UPDATE users SET is_verified = 1, is_developer = 1 WHERE id = ?').run(user_id);
  }

  res.json({ passed, score, steam_ok: steamOk });
});

app.get('/', (req, res) => {
  res.json({ status: 'ok', app: 'NKRootNet++' });
});

const PORT = 8000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`NKRootNet++ сервер запущен на http://0.0.0.0:${PORT}`);
});
