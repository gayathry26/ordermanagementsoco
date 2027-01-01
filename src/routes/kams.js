'use strict';

const db = require('../db');
const { revokeUserSessions } = require('../sessions');
const { authenticateRequest, requireRoles, PERMISSION_KEYS, emptyPermissions } = require('../rbac');
const { hashPassword } = require('../security');
const { readJsonBody, sendJson, sendError, logActivity } = require('../httpUtils');

async function listKams(req, res) {
  const session = await authenticateRequest(req, res, false);
  if (!session || !requireRoles(session, res, ['admin'])) return;

  const [kams, schools, links, permsRows] = await Promise.all([
    db.query(
      `SELECT u.id, u.full_name, u.username, u.email, u.phone, u.is_active, u.last_login_at
       FROM users u INNER JOIN roles r ON r.id = u.role_id
       WHERE r.slug = 'kam'
       ORDER BY u.full_name ASC`
    ),
    db.query('SELECT id, school_name, school_code FROM schools WHERE is_active = 1 ORDER BY school_name ASC'),
    db.query('SELECT kam_user_id, school_id FROM kam_school_assignments WHERE is_active = 1'),
    db.query('SELECT * FROM kam_school_permissions'),
  ]);

  const assignMap = {};
  for (const row of links) {
    const kid = Number(row.kam_user_id);
    if (!assignMap[kid]) assignMap[kid] = [];
    assignMap[kid].push(Number(row.school_id));
  }

  const permMap = {};
  for (const p of permsRows) {
    const kid = Number(p.kam_user_id);
    const sid = Number(p.school_id);
    if (!permMap[kid]) permMap[kid] = {};
    const obj = emptyPermissions();
    for (const k of PERMISSION_KEYS) obj[k] = Number(p[k] || 0) === 1;
    permMap[kid][sid] = obj;
  }

  const enriched = kams.map((k) => ({
    ...k,
    is_active: Number(k.is_active) === 1,
    assigned_school_ids: assignMap[Number(k.id)] || [],
    permissions: permMap[Number(k.id)] || {},
  }));

  sendJson(res, 200, { ok: true, kams: enriched, schools, permission_keys: PERMISSION_KEYS });
}

async function createKam(req, res) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['admin'])) return;

  const b = await readJsonBody(req);
  const fullName = String(b.full_name || '').trim();
  const username = String(b.username || '').trim();
  const email = String(b.email || '').trim();
  const phone = String(b.phone || '').trim();
  const password = String(b.password || '');

  if (!fullName || username.length < 4 || password.length < 6) {
    return sendError(res, 400, 'Full name, username (4+ chars), and password (6+ chars) are required.');
  }

  const roleRow = await db.queryOne("SELECT id FROM roles WHERE slug = 'kam' LIMIT 1");
  try {
    const result = await db.query(
      `INSERT INTO users (role_id, school_id, full_name, username, email, phone, password_hash, is_active)
       VALUES (?, NULL, ?, ?, ?, ?, ?, 1)`,
      [roleRow.id, fullName, username, email || null, phone || null, hashPassword(password)]
    );
    await logActivity(req, session.user, 'CREATE_KAM', 'user', result.insertId, `Created KAM ${fullName} (${username})`);
    sendJson(res, 201, { ok: true, kam_id: result.insertId, credentials: { username, password } });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return sendError(res, 409, 'Username already exists.');
    }
    throw err;
  }
}

/**
 * Save assigned schools AND explicit per-school permissions for a KAM.
 * Payload: { assignments: [ { school_id: 101, permissions: { can_view_school: true, ... } } ] }
 * Permissions NOT explicitly checked remain 0 (denied).
 */
async function updateKamAssignments(req, res, kamId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['admin'])) return;

  const b = await readJsonBody(req);
  const assignments = Array.isArray(b.assignments)
    ? b.assignments
    : Array.isArray(b.school_ids)
    ? b.school_ids.map((sid) => ({ school_id: Number(sid), permissions: {} }))
    : [];

  await db.withTransaction(async (conn) => {
    // Revoke all previous assignments first
    await conn.execute('UPDATE kam_school_assignments SET is_active = 0 WHERE kam_user_id = ?', [kamId]);

    const activeSchoolIds = [];
    for (const item of assignments) {
      const sid = Number(item.school_id || 0);
      if (sid <= 0) continue;
      activeSchoolIds.push(sid);

      await conn.execute(
        `INSERT INTO kam_school_assignments (kam_user_id, school_id, assigned_by, is_active)
         VALUES (?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE is_active = 1, assigned_by = VALUES(assigned_by)`,
        [kamId, sid, session.user.id]
      );

      const p = item.permissions || {};
      const vals = PERMISSION_KEYS.map((k) => (p[k] ? 1 : 0));
      await conn.execute(
        `INSERT INTO kam_school_permissions (
           kam_user_id, school_id,
           can_view_school, can_view_students, can_upload_excel, can_edit_students,
           can_update_measurement_status, can_update_measurement_date,
           can_update_product_status, can_update_delivery_date,
           can_view_issues, can_update_issue_status,
           can_add_products, can_edit_products, can_delete_products,
           can_manage_classes, can_manage_sections, updated_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           can_view_school = VALUES(can_view_school),
           can_view_students = VALUES(can_view_students),
           can_upload_excel = VALUES(can_upload_excel),
           can_edit_students = VALUES(can_edit_students),
           can_update_measurement_status = VALUES(can_update_measurement_status),
           can_update_measurement_date = VALUES(can_update_measurement_date),
           can_update_product_status = VALUES(can_update_product_status),
           can_update_delivery_date = VALUES(can_update_delivery_date),
           can_view_issues = VALUES(can_view_issues),
           can_update_issue_status = VALUES(can_update_issue_status),
           can_add_products = VALUES(can_add_products),
           can_edit_products = VALUES(can_edit_products),
           can_delete_products = VALUES(can_delete_products),
           can_manage_classes = VALUES(can_manage_classes),
           can_manage_sections = VALUES(can_manage_sections),
           updated_by = VALUES(updated_by)`,
        [kamId, sid, ...vals, session.user.id]
      );
    }

    // Clear permissions for revoked schools
    if (activeSchoolIds.length > 0) {
      const ph = activeSchoolIds.map(() => '?').join(',');
      await conn.execute(
        `DELETE FROM kam_school_permissions WHERE kam_user_id = ? AND school_id NOT IN (${ph})`,
        [kamId, ...activeSchoolIds]
      );
    } else {
      await conn.execute('DELETE FROM kam_school_permissions WHERE kam_user_id = ?', [kamId]);
    }
  });

  await logActivity(
    req,
    session.user,
    'UPDATE_KAM_PERMISSIONS',
    'user',
    kamId,
    `Updated school assignments and explicit permissions for KAM #${kamId} (${assignments.length} school(s))`
  );
  sendJson(res, 200, { ok: true });
}

async function toggleKamActive(req, res, kamId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['admin'])) return;

  const kam = await db.queryOne(
    `SELECT u.id, u.full_name, u.is_active FROM users u INNER JOIN roles r ON r.id = u.role_id
     WHERE u.id = ? AND r.slug = 'kam' LIMIT 1`,
    [kamId]
  );
  if (!kam) return sendError(res, 404, 'KAM account not found.');

  const nextActive = Number(kam.is_active) === 1 ? 0 : 1;
  await db.query('UPDATE users SET is_active = ? WHERE id = ?', [nextActive, kamId]);
  if (!nextActive) await revokeUserSessions(kamId);
  await logActivity(
    req,
    session.user,
    nextActive ? 'ACTIVATE_KAM' : 'DEACTIVATE_KAM',
    'user',
    kamId,
    `${nextActive ? 'Activated' : 'Deactivated'} KAM ${kam.full_name}`
  );

  sendJson(res, 200, { ok: true, is_active: nextActive === 1 });
}

async function resetKamPassword(req, res, kamId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['admin'])) return;

  const b = await readJsonBody(req);
  const newPassword = String(b.new_password || '');
  if (newPassword.length < 6) {
    return sendError(res, 400, 'New password must be at least 6 characters.');
  }

  const kam = await db.queryOne(
    `SELECT u.id, u.username FROM users u INNER JOIN roles r ON r.id = u.role_id
     WHERE u.id = ? AND r.slug = 'kam' LIMIT 1`,
    [kamId]
  );
  if (!kam) return sendError(res, 404, 'KAM account not found.');

  await db.query('UPDATE users SET password_hash = ? WHERE id = ?', [hashPassword(newPassword), kamId]);
  await revokeUserSessions(kamId);
  await logActivity(req, session.user, 'RESET_KAM_PASSWORD', 'user', kamId, `Reset password for KAM ${kam.username}`);
  sendJson(res, 200, { ok: true, username: kam.username, password: newPassword });
}

module.exports = {
  listKams,
  createKam,
  updateKamAssignments,
  toggleKamActive,
  resetKamPassword,
};
