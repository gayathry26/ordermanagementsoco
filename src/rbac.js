'use strict';

const config = require('./config');
const db = require('./db');
const { getSession, destroySession } = require('./sessions');
const { parseCookies, sendError } = require('./httpUtils');

const PERMISSION_KEYS = [
  'can_view_school',
  'can_view_students',
  'can_upload_excel',
  'can_edit_students',
  'can_update_measurement_status',
  'can_update_measurement_date',
  'can_update_product_status',
  'can_update_delivery_date',
  'can_view_issues',
  'can_update_issue_status',
  'can_add_products',
  'can_edit_products',
  'can_delete_products',
  'can_manage_classes',
  'can_manage_sections',
];

function emptyPermissions() {
  const obj = {};
  for (const k of PERMISSION_KEYS) obj[k] = false;
  return obj;
}

function allPermissions() {
  const obj = {};
  for (const k of PERMISSION_KEYS) obj[k] = true;
  return obj;
}

/**
 * Authenticate request via HttpOnly session cookie.
 * For state-changing requests (POST/PUT/DELETE), also verifies CSRF header.
 */
async function authenticateRequest(req, res, requireCsrf = true) {
  const cookies = parseCookies(req);
  const sid = cookies[config.sessionCookieName];
  const session = await getSession(sid);

  if (!session) {
    sendError(res, 401, 'Authentication required. Please sign in.');
    return null;
  }

  if (requireCsrf && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const headerToken = req.headers['x-csrf-token'] || '';
    if (!headerToken || headerToken !== session.csrfToken) {
      sendError(res, 403, 'Invalid or missing CSRF token. Refresh and try again.');
      return null;
    }
  }

  return session;
}

function requireRoles(session, res, allowedRoles) {
  if (!allowedRoles.includes(session.user.role)) {
    sendError(res, 403, 'Access denied for your role.');
    return false;
  }
  return true;
}

/**
 * Verify that the logged-in user is still active in MySQL.
 * Immediately blocks deactivated KAM accounts even if they hold an active cookie.
 */
async function ensureUserActive(session, res) {
  const row = await db.queryOne('SELECT is_active FROM users WHERE id = ? LIMIT 1', [session.user.id]);
  if (!row || Number(row.is_active) !== 1) {
    await destroySession(session.sid);
    sendError(res, 403, 'Your account has been deactivated by SoCo Admin.');
    return false;
  }
  return true;
}

/**
 * Return accessible school IDs for the logged-in user:
 * - admin: null (unrestricted)
 * - principal: [school_id]
 * - kam: array of active assigned school IDs
 */
async function getAccessibleSchoolIds(user) {
  if (user.role === 'admin') return null;
  if (user.role === 'coordinator') {
    const assignment = await db.queryOne(
      `SELECT u.school_id FROM users u JOIN schools s ON s.id = u.school_id AND s.is_active = 1
       JOIN roles r ON r.id = u.role_id AND r.slug = 'coordinator' WHERE u.id = ? AND u.is_active = 1`,
      [user.id]
    );
    return assignment ? [Number(assignment.school_id)] : [];
  }
  if (user.role === 'principal') {
    return user.school_id ? [Number(user.school_id)] : [];
  }
  if (user.role === 'kam') {
    const activeUser = await db.queryOne('SELECT is_active FROM users WHERE id = ? LIMIT 1', [user.id]);
    if (!activeUser || Number(activeUser.is_active) !== 1) return [];
    const rows = await db.query(
      'SELECT school_id FROM kam_school_assignments WHERE kam_user_id = ? AND is_active = 1',
      [user.id]
    );
    return rows.map((r) => Number(r.school_id));
  }
  return [];
}

async function canAccessSchool(user, schoolId) {
  const allowed = await getAccessibleSchoolIds(user);
  if (allowed === null) return true;
  return allowed.includes(Number(schoolId));
}

async function schoolScopeSql(user, column = 'school_id') {
  const allowed = await getAccessibleSchoolIds(user);
  if (allowed === null) return { clause: '1=1', params: [] };
  if (allowed.length === 0) return { clause: '1=0', params: [] };
  const placeholders = allowed.map(() => '?').join(',');
  return { clause: `${column} IN (${placeholders})`, params: allowed };
}

/**
 * Return explicit school-wise permissions for a KAM on a given school.
 * Returns null if school is not assigned or KAM is inactive.
 */
async function getKamSchoolPermissions(kamUserId, schoolId) {
  const row = await db.queryOne(
    `SELECT u.is_active AS user_active, ksa.is_active AS assigned,
            ksp.can_view_school, ksp.can_view_students, ksp.can_upload_excel, ksp.can_edit_students,
            ksp.can_update_measurement_status, ksp.can_update_measurement_date,
            ksp.can_update_product_status, ksp.can_update_delivery_date,
            ksp.can_view_issues, ksp.can_update_issue_status,
            ksp.can_add_products, ksp.can_edit_products, ksp.can_delete_products,
            ksp.can_manage_classes, ksp.can_manage_sections
     FROM users u
     INNER JOIN kam_school_assignments ksa ON ksa.kam_user_id = u.id AND ksa.school_id = ? AND ksa.is_active = 1
     LEFT JOIN kam_school_permissions ksp ON ksp.kam_user_id = u.id AND ksp.school_id = ksa.school_id
     WHERE u.id = ? AND u.is_active = 1
     LIMIT 1`,
    [schoolId, kamUserId]
  );

  if (!row) return null;

  const perms = emptyPermissions();
  for (const k of PERMISSION_KEYS) {
    perms[k] = Number(row[k] || 0) === 1;
  }
  return perms;
}

async function hasKamPermission(user, schoolId, permissionKey) {
  if (user.role === 'admin') return true;
  if (user.role !== 'kam') return false;
  const perms = await getKamSchoolPermissions(user.id, schoolId);
  if (!perms) return false;
  return Boolean(perms[permissionKey]);
}

async function getKamPermittedSchoolIds(kamUserId, permissionKey) {
  if (!PERMISSION_KEYS.includes(permissionKey)) return [];
  const rows = await db.query(
    `SELECT ksa.school_id
     FROM kam_school_assignments ksa
     INNER JOIN users u ON u.id = ksa.kam_user_id AND u.is_active = 1
     INNER JOIN kam_school_permissions ksp ON ksp.kam_user_id = ksa.kam_user_id AND ksp.school_id = ksa.school_id
     WHERE ksa.kam_user_id = ? AND ksa.is_active = 1 AND ksp.\`${permissionKey}\` = 1`,
    [kamUserId]
  );
  return rows.map((r) => Number(r.school_id));
}

module.exports = {
  PERMISSION_KEYS,
  emptyPermissions,
  allPermissions,
  authenticateRequest,
  requireRoles,
  ensureUserActive,
  getAccessibleSchoolIds,
  canAccessSchool,
  schoolScopeSql,
  getKamSchoolPermissions,
  hasKamPermission,
  getKamPermittedSchoolIds,
};
