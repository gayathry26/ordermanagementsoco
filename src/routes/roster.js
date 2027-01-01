'use strict';

const db = require('../db');
const { revokeUserSessions } = require('../sessions');
const { authenticateRequest, ensureUserActive, requireRoles, getKamPermittedSchoolIds, hasKamPermission, schoolScopeSql } = require('../rbac');
const { readJsonBody, sendJson, sendError, cleanDate, logActivity, isValidEmail } = require('../httpUtils');
const { admissionDate, saveAdmission } = require('../admissions');
const { hashPassword } = require('../security');

async function rosterScope(user, column) {
  if (user.role !== 'kam') return schoolScopeSql(user, column);
  const ids = await getKamPermittedSchoolIds(user.id, 'can_view_students');
  return ids.length ? { clause: column + ' IN (' + ids.map(() => '?').join(',') + ')', params: ids } : { clause: '1=0', params: [] };
}

async function listRoster(req, res, url) {
  const session = await authenticateRequest(req, res, false);
  if (!session || !(await ensureUserActive(session, res))) return;
  const scope = await rosterScope(session.user, 's.id');
  const params = url.searchParams;
  const mode = params.get('mode') || 'roster';
  if (!['roster', 'admissions', 'withdrawals'].includes(mode)) return sendError(res, 400, 'Invalid roster view.');
  const schoolId = Number(params.get('school_id') || 0);
  const classId = Number(params.get('class_id') || 0);
  const from = cleanDate(params.get('from')) || '1000-01-01';
  const to = cleanDate(params.get('to')) || '9999-12-31';
  if ((params.get('from') && !cleanDate(params.get('from'))) || (params.get('to') && !cleanDate(params.get('to'))) || from > to) {
    return sendError(res, 400, 'Enter a valid date range.');
  }
  const page = Math.min(10000, Math.max(1, Math.trunc(Number(params.get('page'))) || 1));
  const limit = 50;
  const schools = await db.query('SELECT s.id, s.school_name FROM schools s WHERE ' + scope.clause + ' ORDER BY s.school_name', scope.params);
  if (!Number.isSafeInteger(schoolId) || schoolId < 0 || (schoolId && !schools.some((school) => Number(school.id) === schoolId))) {
    return sendError(res, 403, 'School is outside your roster access.');
  }
  if (!Number.isSafeInteger(classId) || classId < 0) return sendError(res, 400, 'Invalid class.');
  const where = [scope.clause];
  const values = [...scope.params];
  if (schoolId) { where.push('s.id = ?'); values.push(schoolId); }
  const scopeWhere = where.join(' AND ');
  const classFilter = (field) => classId ? field + ' = ?' : '1=1';
  const classArg = classId ? [classId] : [];
  const rosterJoin = `FROM students st JOIN schools s ON s.id = st.school_id
    JOIN classes c ON c.id = st.class_id JOIN sections sec ON sec.id = st.section_id
    LEFT JOIN student_admissions ad ON ad.student_id = st.id
    LEFT JOIN classes ac ON ac.id = ad.class_id
    LEFT JOIN student_withdrawals sw ON sw.student_id = st.id`;
  const event = {
    roster: { clause: classFilter('st.class_id'), args: classArg, sort: 'st.student_name ASC' },
    admissions: { clause: classFilter('ad.class_id') + ' AND ad.admission_date BETWEEN ? AND ?', args: [...classArg, from, to], sort: 'ad.admission_date DESC' },
    withdrawals: { clause: classFilter('st.class_id') + ' AND sw.exit_date BETWEEN ? AND ?', args: [...classArg, from, to], sort: 'sw.exit_date DESC' }
  }[mode];
  const q = (params.get('q') || '').trim().slice(0, 100);
  const search = q ? ' AND (st.student_name LIKE ? OR st.admission_no LIKE ?)' : '';
  const searchArgs = q ? ['%' + q + '%', '%' + q + '%'] : [];
  const [classes, students, totals] = await Promise.all([
    db.query(`SELECT c.id, c.class_name, s.id AS school_id FROM classes c JOIN schools s ON s.id = c.school_id
      WHERE ${scopeWhere} ORDER BY s.school_name, c.sort_order, c.class_name`, values),
    db.query(`SELECT st.id, st.school_id, s.school_name, st.student_name, st.admission_no, c.class_name, sec.section_name,
      ad.admission_date, ac.class_name AS admission_class, sw.exit_date, sw.reason AS exit_reason, sw.tc_number
      ${rosterJoin} WHERE ${scopeWhere} AND ${event.clause}${search}
      ORDER BY ${event.sort}, st.id DESC LIMIT ? OFFSET ?`, [...values, ...event.args, ...searchArgs, limit + 1, (page - 1) * limit]),
    db.queryOne(`SELECT
      COUNT(CASE WHEN sw.student_id IS NULL AND ${classFilter('st.class_id')} THEN 1 END) AS active,
      COUNT(CASE WHEN ad.admission_date BETWEEN ? AND ? AND ${classFilter('ad.class_id')} THEN 1 END) AS admissions,
      COUNT(CASE WHEN sw.exit_date BETWEEN ? AND ? AND ${classFilter('st.class_id')} THEN 1 END) AS withdrawals
      ${rosterJoin} WHERE ${scopeWhere}`, [...classArg, from, to, ...classArg, from, to, ...classArg, ...values])
  ]);
  const editableSchools = session.user.role === 'admin' ? schools.map((school) => school.id) :
    session.user.role === 'kam' ? await getKamPermittedSchoolIds(session.user.id, 'can_edit_students') : [];
  sendJson(res, 200, { ok: true, schools, classes, students: students.slice(0, limit), totals, editableSchools, more: students.length > limit });
}

async function recordAdmission(req, res, schoolId, studentId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['admin', 'kam']) || !(await ensureUserActive(session, res))) return;
  if (!(await hasKamPermission(session.user, schoolId, 'can_edit_students'))) {
    return sendError(res, 403, 'Student edit access is required for this school.');
  }
  const body = await readJsonBody(req);
  const date = admissionDate(body.admission_date);
  if (!date) return sendError(res, 400, 'An actual admission date is required.');
  const status = await db.withTransaction(async (conn) => {
    const [[student]] = await conn.execute('SELECT id, class_id FROM students WHERE id = ? AND school_id = ? FOR UPDATE', [studentId, schoolId]);
    if (!student) return 404;
    const [[withdrawal]] = await conn.execute('SELECT exit_date FROM student_withdrawals WHERE student_id = ?', [studentId]);
    if (withdrawal && date > withdrawal.exit_date) return 409;
    await saveAdmission(conn, student.id, student.class_id, date, session.user.id);
    return 200;
  });
  if (status === 404) return sendError(res, 404, 'Student not found in this school.');
  if (status === 409) return sendError(res, 409, 'Admission cannot be dated after the student left.');
  await logActivity(req, session.user, 'RECORD_ADMISSION', 'student', studentId, 'Actual admission date: ' + date, schoolId);
  sendJson(res, 200, { ok: true, admission_date: date });
}

async function manageCoordinator(req, res, schoolId) {
  const session = await authenticateRequest(req, res, req.method !== 'GET');
  if (!session || !requireRoles(session, res, ['admin']) || !(await ensureUserActive(session, res))) return;
  if (req.method === 'GET') {
    const coordinators = await db.query(`SELECT u.id, u.full_name, u.username, u.is_active FROM users u
      JOIN roles r ON r.id = u.role_id WHERE r.slug = 'coordinator' AND u.school_id = ? ORDER BY u.full_name`, [schoolId]);
    return sendJson(res, 200, { ok: true, coordinators });
  }
  const body = await readJsonBody(req);
  if (req.method === 'PUT') {
    if (!Number.isSafeInteger(body.id) || typeof body.is_active !== 'boolean') return sendError(res, 400, 'A coordinator and account status are required.');
    const result = await db.query(`UPDATE users u JOIN roles r ON r.id = u.role_id
      SET u.is_active = ? WHERE r.slug = 'coordinator' AND u.school_id = ? AND u.id = ?`, [body.is_active ? 1 : 0, schoolId, body.id]);
    if (!result.affectedRows) return sendError(res, 404, 'Coordinator not found for this school.');
    if (!body.is_active) await revokeUserSessions(body.id);
    await logActivity(req, session.user, 'COORDINATOR_STATUS', 'user', body.id, body.is_active ? 'Activated' : 'Deactivated', schoolId);
    return sendJson(res, 200, { ok: true });
  }
  const name = String(body.full_name || '').trim();
  const username = String(body.username || '').trim();
  const email = String(body.email || '').trim();
  const password = body.password;
  if (!name || name.length > 120 || !/^[a-zA-Z0-9_.-]{3,50}$/.test(username) ||
      !isValidEmail(email) || email.length > 150 || typeof password !== 'string' || password.length < 12 || password.length > 128) {
    return sendError(res, 400, 'Enter a name, valid username and email, and a password of at least 12 characters.');
  }
  try {
    const result = await db.query(`INSERT INTO users (role_id, school_id, full_name, username, email, password_hash)
      SELECT r.id, s.id, ?, ?, ?, ? FROM roles r CROSS JOIN schools s
      WHERE r.slug = 'coordinator' AND s.id = ? AND s.is_active = 1`, [name, username, email, hashPassword(password), schoolId]);
    if (!result.affectedRows) return sendError(res, 404, 'Active school not found.');
    await logActivity(req, session.user, 'ADD_COORDINATOR', 'user', result.insertId, 'Created uniform coordinator', schoolId);
    return sendJson(res, 201, { ok: true, coordinator_id: result.insertId });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return sendError(res, 409, 'That coordinator username is already in use.');
    throw err;
  }
}

module.exports = { listRoster, recordAdmission, manageCoordinator, rosterScope };
