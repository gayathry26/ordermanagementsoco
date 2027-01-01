'use strict';

const { createHash, randomBytes } = require('node:crypto');
const config = require('./config');
const db = require('./db');

const ttlSeconds = Math.floor(config.sessionTtlMs / 1000);

function sessionHash(sid) {
  if (typeof sid !== 'string' || !/^[a-f0-9]{64}$/.test(sid)) return null;
  return createHash('sha256').update(sid).digest();
}

async function createSession(user) {
  const sid = randomBytes(32).toString('hex');
  const csrfToken = randomBytes(32).toString('hex');
  await db.query(
    'INSERT INTO web_sessions (session_hash, user_id, csrf_token, expires_at) VALUES (?, ?, ?, TIMESTAMPADD(SECOND, ?, UTC_TIMESTAMP()))',
    [sessionHash(sid), user.id, csrfToken, ttlSeconds]
  );
  return { sid, csrfToken, user };
}

async function getSession(sid) {
  const key = sessionHash(sid);
  if (!key) return null;
  const row = await db.queryOne(`SELECT ws.csrf_token,
    ws.expires_at <= TIMESTAMPADD(SECOND, ?, UTC_TIMESTAMP()) AS refresh_required,
    u.id, u.role_id, u.school_id, u.full_name, u.username, u.email, u.is_active,
    r.slug AS role, r.name AS role_name, s.school_name
    FROM web_sessions ws JOIN users u ON u.id = ws.user_id JOIN roles r ON r.id = u.role_id
    LEFT JOIN schools s ON s.id = u.school_id WHERE ws.session_hash = ? AND ws.expires_at > UTC_TIMESTAMP()
    AND (u.school_id IS NULL OR s.is_active = 1)`, [ttlSeconds - 60, key]);
  if (!row) return null;

  const { csrf_token: csrfToken, refresh_required, is_active, ...user } = row;
  if (Number(is_active) !== 1) {
    await destroySession(sid);
    return null;
  }
  if (Number(refresh_required)) {
    await db.query(`UPDATE web_sessions SET expires_at = TIMESTAMPADD(SECOND, ?, UTC_TIMESTAMP())
      WHERE session_hash = ? AND expires_at > UTC_TIMESTAMP()
      AND expires_at <= TIMESTAMPADD(SECOND, ?, UTC_TIMESTAMP())`, [ttlSeconds, key, ttlSeconds - 60]);
  }
  return { sid, csrfToken, user };
}

async function destroySession(sid) {
  const key = sessionHash(sid);
  if (key) await db.query('DELETE FROM web_sessions WHERE session_hash = ?', [key]);
}

async function revokeUserSessions(userId) {
  await db.query('DELETE FROM web_sessions WHERE user_id = ?', [userId]);
}

module.exports = { createSession, getSession, destroySession, revokeUserSessions };
