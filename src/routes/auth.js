'use strict';

const config = require('../config');
const db = require('../db');
const { verifyPassword, createSession, destroySession, getSession } = require('../security');
const { parseCookies, readJsonBody, sendJson, sendError, logActivity } = require('../httpUtils');

async function handleLogin(req, res) {
  const body = await readJsonBody(req);
  const username = String(body.username || '').trim();
  const password = String(body.password || '');

  if (!username || !password) {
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

  if (!user || !verifyPassword(password, user.password_hash)) {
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

  const session = createSession(sessionUser);
  await db.query('UPDATE users SET last_login_at = NOW() WHERE id = ?', [sessionUser.id]);
  await logActivity(req, sessionUser, 'LOGIN', 'user', sessionUser.id, 'User signed in', sessionUser.school_id);

  const cookie = `${config.sessionCookieName}=${encodeURIComponent(session.sid)}; HttpOnly; SameSite=Lax; Path=/`;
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
  const session = getSession(sid);
  if (session) {
    await logActivity(req, session.user, 'LOGOUT', 'user', session.user.id, 'User signed out', session.user.school_id);
    destroySession(sid);
  }
  const clearCookie = `${config.sessionCookieName}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
  sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearCookie });
}

async function handleMe(req, res) {
  const cookies = parseCookies(req);
  const session = getSession(cookies[config.sessionCookieName]);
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
