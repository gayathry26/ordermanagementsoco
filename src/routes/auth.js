'use strict';

const config = require('../config');
const db = require('../db');
const { verifyPassword } = require('../security');
const { createSession, destroySession, getSession } = require('../sessions');

const secureCookie = config.production ? '; Secure' : '';
const { parseCookies, readJsonBody, sendJson, sendError, logActivity } = require('../httpUtils');

async function handleLogin(req, res) {
  const body = await readJsonBody(req);
  const username = String(body.username || '').trim();
  const password = String(body.password || '');

  if (!username || !password || username.length > 50 || password.length > 256) {
    return sendError(res, 400, 'Please enter both username and password.');
  }

  const user = await db.queryOne(
    `SELECT u.id, u.role_id, u.school_id, u.full_name, u.username, u.email, u.password_hash, u.is_active,
            r.slug AS role, r.name AS role_name, s.school_name
     FROM users u
     INNER JOIN roles r ON r.id = u.role_id
     LEFT JOIN schools s ON s.id = u.school_id
     WHERE u.username = ?
     LIMIT 1`,
    [username]
  );

  if (user) {
    const window = Math.floor(Date.now() / 60000);
    const attempts = await db.withTransaction(async (conn) => {
      await conn.execute(`INSERT INTO login_attempts (user_id, minute_start, attempts) VALUES (?, ?, 1)
        ON DUPLICATE KEY UPDATE attempts = LEAST(attempts + 1, 11)`, [user.id, window]);
      const [[row]] = await conn.execute('SELECT attempts FROM login_attempts WHERE user_id = ? AND minute_start = ?', [user.id, window]);
      return Number(row.attempts);
    });
    if (attempts > 10) return sendJson(res, 429, { ok: false, error: 'Too many sign-in attempts. Try again shortly.' }, { 'Retry-After': '60' });
  }

  if (!user || !(await verifyPassword(password, user.password_hash))) {
    return sendError(res, 401, 'Invalid username or password.');
  }

  if (Number(user.is_active) !== 1) {
    return sendError(res, 403, 'Account is deactivated. Contact SoCo Admin.');
  }

  const sessionUser = {
    id: Number(user.id),
    role_id: Number(user.role_id),
    role: user.role,
    role_name: user.role_name,
    school_id: user.school_id ? Number(user.school_id) : null,
    school_name: user.school_name || null,
    full_name: user.full_name,
    username: user.username,
    email: user.email,
  };

  await destroySession(parseCookies(req)[config.sessionCookieName]);
  const session = await createSession(sessionUser);
  await db.query('UPDATE users SET last_login_at = NOW() WHERE id = ?', [sessionUser.id]);
  await logActivity(req, sessionUser, 'LOGIN', 'user', sessionUser.id, 'User signed in', sessionUser.school_id);

  const cookie = `${config.sessionCookieName}=${encodeURIComponent(session.sid)}; HttpOnly; SameSite=Lax; Path=/${secureCookie}`;
  sendJson(
    res,
    200,
    { ok: true, user: sessionUser, csrfToken: session.csrfToken },
    { 'Set-Cookie': cookie }
  );
}

async function handleLogout(req, res) {
  const cookies = parseCookies(req);
  const sid = cookies[config.sessionCookieName];
  const session = await getSession(sid);
  if (session) {
    if (req.headers['x-csrf-token'] !== session.csrfToken) return sendError(res, 403, 'Invalid CSRF token.');
    await logActivity(req, session.user, 'LOGOUT', 'user', session.user.id, 'User signed out', session.user.school_id);
    await destroySession(sid);
  }
  const clearCookie = `${config.sessionCookieName}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureCookie}`;
  sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearCookie });
}

async function handleMe(req, res) {
  const cookies = parseCookies(req);
  const session = await getSession(cookies[config.sessionCookieName]);
  if (!session) {
    return sendError(res, 401, 'Not signed in.');
  }
  sendJson(res, 200, { ok: true, user: session.user, csrfToken: session.csrfToken });
}

module.exports = {
  handleLogin,
  handleLogout,
  handleMe,
};
