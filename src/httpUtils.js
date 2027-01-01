'use strict';

const db = require('./db');

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = Object.create(null);
  if (!header) return cookies;
  for (const pair of header.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    try { cookies[key] = decodeURIComponent(val); } catch { /* Ignore malformed cookies. */ }
  }
  return cookies;
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        if (size - chunk.length <= maxBytes) {
          chunks.length = 0;
          reject(Object.assign(new Error('Request body too large.'), { statusCode: 413 }));
        }
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', reject);
    req.on('end', () => {
      if (size > maxBytes) return;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Invalid JSON payload.'), { statusCode: 400 }));
      }
    });
  });
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { ok: false, error: message });
}

function isValidDate(val) {
  if (!val || typeof val !== 'string') return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val.trim())) return false;
  const d = new Date(val.trim() + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === val.trim();
}

function cleanDate(val) {
  return isValidDate(val) ? val.trim() : null;
}

function todayDate() {
  return new Date().toISOString().slice(0, 10);
}

function isValidEmail(val) {
  return typeof val === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.trim());
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function csvCell(value) {
  const s = String(value ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

async function logActivity(req, user, action, entityType, entityId = null, details = null, schoolId = null) {
  try {
    const ip = req.socket?.remoteAddress || '127.0.0.1';
    await db.query(
      `INSERT INTO activity_logs (user_id, school_id, action, entity_type, entity_id, details, ip_address)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [user ? user.id : null, schoolId, action, entityType, entityId, details, ip]
    );
  } catch {
    // Never block primary business operation if logging fails
  }
}

module.exports = {
  parseCookies,
  readJsonBody,
  sendJson,
  sendError,
  isValidDate,
  cleanDate,
  todayDate,
  isValidEmail,
  escapeHtml,
  csvCell,
  logActivity,
};
