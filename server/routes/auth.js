const express = require('express');
const db = require('../db');
const { newId } = require('../lib/ids');
const config = require('../config');
const { ADMIN_EMAIL } = config;

const router = express.Router();

const getByEmail = db.prepare('SELECT * FROM users WHERE email = ?');
const insertUser = db.prepare(`
  INSERT INTO users (id, email, nickname, purpose, role, approved_at, last_login_at)
  VALUES (@id, @email, @nickname, @purpose, @role, @approved_at, datetime('now'))
`);
const touchLogin = db.prepare(`
  UPDATE users SET nickname = @nickname, purpose = @purpose, last_login_at = datetime('now') WHERE id = @id
`);
const setPassword = db.prepare('UPDATE users SET password_hash = ? WHERE id = ?');
const { hashPassword, verifyPassword } = require('../lib/password');
const PASSWORD_MIN = 4;

// 화면·세션으로 내보낼 땐 비밀번호 칸을 뺀다.
function publicUser(u) {
  if (!u) return u;
  const { password_hash, ...rest } = u;
  return rest;
}

router.post('/login', (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const nickname = String(req.body.nickname || '').trim();
  const purpose = String(req.body.purpose || '').trim();
  const password = String(req.body.password || '');

  if (!email || !nickname) {
    return res.status(400).json({ error: '이메일과 닉네임을 입력하세요.' });
  }
  // 점검 24번(2026-11-26): 예전엔 이메일만 맞으면 누구나 그 사람(관리자 포함)으로 들어왔다.
  // 아직 비밀번호가 없는 사람(기존 직원·새 사람)은 이번에 입력한 것이 그 사람 비밀번호가 된다.
  if (password.length < PASSWORD_MIN) {
    return res.status(400).json({ error: `비밀번호를 ${PASSWORD_MIN}자 이상 입력하세요. (처음이면 지금 입력한 것이 비밀번호가 됩니다)` });
  }

  let user = getByEmail.get(email);
  if (user && user.password_hash && !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: '비밀번호가 틀렸습니다. 잊어버렸으면 관리자에게 초기화를 부탁하세요.' });
  }
  if (!user) {
    const isAdmin = email === ADMIN_EMAIL.toLowerCase();
    const id = newId();
    insertUser.run({
      id,
      email,
      nickname,
      purpose,
      role: isAdmin ? 'admin' : 'pending',
      approved_at: isAdmin ? new Date().toISOString() : null
    });
    user = getByEmail.get(email);
  } else {
    touchLogin.run({ id: user.id, nickname, purpose });
    user = getByEmail.get(email);
  }
  if (!user.password_hash) setPassword.run(hashPassword(password), user.id);

  req.session.userId = user.id;
  res.json({ user: publicUser(user) });
});

router.post('/logout', (req, res) => {
  req.session = null;
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  if (!req.user) return res.status(401).json({ error: '로그인이 필요합니다.' });
  // 유료 생성 잠금 여부도 같이 내려준다 — 화면에서 미리 잠긴 걸 보여줘야 누르고 나서
  // 거절당하는 것보다 낫다. 실제 차단은 서버(ai-render)가 하므로 이건 안내용일 뿐이다.
  res.json({ user: req.user });
});

module.exports = router;
