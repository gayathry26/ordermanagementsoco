'use strict';

const db = require('../db');
const { revokeUserSessions } = require('../sessions');
const { admissionDate, saveAdmission } = require('../admissions');
const { authenticateRequest, requireRoles, canAccessSchool, schoolScopeSql, ensureUserActive, hasKamPermission } = require('../rbac');
const { hashPassword, generateCode } = require('../security');
const { readJsonBody, sendJson, sendError, isValidEmail, todayDate, logActivity } = require('../httpUtils');

async function listSchools(req, res, urlObj) {
  const session = await authenticateRequest(req, res, false);
  if (!session || !requireRoles(session, res, ['admin'])) return;

  const scope = await schoolScopeSql(session.user, 's.id');
  const q = (urlObj.searchParams.get('q') || '').trim();
  const where = [scope.clause];
  const params = [...scope.params];

  if (q) {
    where.push('(s.school_name LIKE ? OR s.school_code LIKE ? OR s.contact_person LIKE ? OR s.contact_number LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }

  const schools = await db.query(
    `SELECT s.*,
            (SELECT GROUP_CONCAT(u.full_name SEPARATOR ', ')
             FROM kam_school_assignments ksa
             INNER JOIN users u ON u.id = ksa.kam_user_id
             WHERE ksa.school_id = s.id AND ksa.is_active = 1) AS assigned_kams,
            (SELECT COUNT(*) FROM students st LEFT JOIN student_withdrawals sw ON sw.student_id = st.id WHERE st.school_id = s.id AND sw.student_id IS NULL) AS total_students,
            (SELECT COUNT(*) FROM school_orders so WHERE so.school_id = s.id AND so.is_archived = 0) AS total_orders,
            (SELECT COUNT(*) FROM deliveries d
             INNER JOIN order_items oi ON oi.id = d.order_item_id
             INNER JOIN school_orders so ON so.id = oi.order_id
             WHERE so.school_id = s.id AND so.is_archived = 0) AS total_items,
            (SELECT COUNT(*) FROM deliveries d
             INNER JOIN order_items oi ON oi.id = d.order_item_id
             INNER JOIN school_orders so ON so.id = oi.order_id
             WHERE so.school_id = s.id AND so.is_archived = 0 AND d.status = 'Delivered') AS delivered_items
     FROM schools s
     WHERE ${where.join(' AND ')}
     ORDER BY s.created_at DESC`,
    params
  );

  sendJson(res, 200, { ok: true, schools });
}

async function getSchoolDetail(req, res, schoolId) {
  const session = await authenticateRequest(req, res, false);
  if (!session || !requireRoles(session, res, ['admin'])) return;

  const school = await db.queryOne('SELECT * FROM schools WHERE id = ? LIMIT 1', [schoolId]);
  if (!school) return sendError(res, 404, 'School not found.');

  const [principal, kamRow, schoolProducts, sections, students, academicYears] = await Promise.all([
    db.queryOne(
      `SELECT u.id, u.full_name, u.username, u.email, u.last_login_at
       FROM users u INNER JOIN roles r ON r.id = u.role_id
       WHERE u.school_id = ? AND r.slug = 'principal' LIMIT 1`,
      [schoolId]
    ),
    db.queryOne(
      'SELECT kam_user_id FROM kam_school_assignments WHERE school_id = ? AND is_active = 1 LIMIT 1',
      [schoolId]
    ),
    db.query('SELECT product_id FROM school_products WHERE school_id = ?', [schoolId]),
    db.query(
      `SELECT sec.id, c.id AS class_id, c.class_name, sec.section_name
       FROM sections sec INNER JOIN classes c ON c.id = sec.class_id
       WHERE c.school_id = ?
       ORDER BY c.sort_order ASC, c.class_name ASC, sec.section_name ASC`,
      [schoolId]
    ),
    db.query(
      `SELECT st.*, ad.admission_date, sw.exit_date, sw.reason AS exit_reason, sw.tc_number, c.class_name, sec.section_name, ay.year_label
       FROM students st
       LEFT JOIN student_withdrawals sw ON sw.student_id = st.id
       LEFT JOIN student_admissions ad ON ad.student_id = st.id
       INNER JOIN classes c ON c.id = st.class_id
       INNER JOIN sections sec ON sec.id = st.section_id
       INNER JOIN academic_years ay ON ay.id = st.academic_year_id
       WHERE st.school_id = ?
       ORDER BY c.sort_order ASC, c.class_name ASC, sec.section_name ASC, st.student_name ASC`,
      [schoolId]
    ),
    db.query('SELECT id, year_label, is_current FROM academic_years ORDER BY is_current DESC, year_label DESC'),
  ]);

  sendJson(res, 200, {
    ok: true,
    school,
    principal,
    assigned_kam_id: kamRow ? Number(kamRow.kam_user_id) : 0,
    product_ids: schoolProducts.map((p) => Number(p.product_id)),
    sections,
    students,
    academicYears,
  });
}

async function createSchool(req, res) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['admin'])) return;

  const b = await readJsonBody(req);
  const schoolName = String(b.school_name || '').trim();
  const address = String(b.address || '').trim();
  const contactPerson = String(b.contact_person || '').trim();
  const contactNumber = String(b.contact_number || '').trim();
  const email = String(b.email || '').trim();
  const kamUserId = Number(b.kam_user_id || 0);
  const username = String(b.username || '').trim();
  const password = String(b.password || '');
  const productIds = Array.isArray(b.products) ? b.products.map(Number).filter((n) => n > 0) : [];

  if (!schoolName || !address || !contactPerson || !contactNumber || !isValidEmail(email)) {
    return sendError(res, 400, 'School name, address, contact person, number, and valid email are required.');
  }
  if (username.length < 4 || password.length < 6) {
    return sendError(res, 400, 'Principal username (4+ chars) and password (6+ chars) are required.');
  }

  const existing = await db.queryOne('SELECT 1 FROM users WHERE username = ? LIMIT 1', [username]);
  if (existing) {
    return sendError(res, 409, 'Principal login username is already in use.');
  }

  const schoolCode = generateCode('SCH');

  const schoolId = await db.withTransaction(async (conn) => {
    const [sRes] = await conn.execute(
      `INSERT INTO schools (school_code, school_name, address, contact_person, contact_number, email, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [schoolCode, schoolName, address, contactPerson, contactNumber, email, session.user.id]
    );
    const newSchoolId = sRes.insertId;

    const [[roleRow]] = await conn.execute("SELECT id FROM roles WHERE slug = 'principal' LIMIT 1");
    await conn.execute(
      `INSERT INTO users (role_id, school_id, full_name, username, email, phone, password_hash, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
      [roleRow.id, newSchoolId, contactPerson, username, email, contactNumber, hashPassword(password)]
    );

    if (kamUserId > 0) {
      await conn.execute(
        `INSERT INTO kam_school_assignments (kam_user_id, school_id, assigned_by, is_active)
         VALUES (?, ?, ?, 1)`,
        [kamUserId, newSchoolId, session.user.id]
      );
    }

    for (const pid of productIds) {
      await conn.execute('INSERT IGNORE INTO school_products (school_id, product_id) VALUES (?, ?)', [newSchoolId, pid]);
    }

    // Create default starter classes & sections
    const starterClasses = ['Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5'];
    for (let i = 0; i < starterClasses.length; i++) {
      const [cRes] = await conn.execute(
        'INSERT INTO classes (school_id, class_name, sort_order) VALUES (?, ?, ?)',
        [newSchoolId, starterClasses[i], i + 1]
      );
      await conn.execute('INSERT INTO sections (class_id, section_name) VALUES (?, ?), (?, ?)', [
        cRes.insertId,
        'A',
        cRes.insertId,
        'B',
      ]);
    }

    return newSchoolId;
  });

  await logActivity(req, session.user, 'ADD_SCHOOL', 'school', schoolId, `Registered ${schoolName} (${schoolCode}) with Principal ${username}`, schoolId);

  sendJson(res, 201, {
    ok: true,
    school_id: schoolId,
    school_code: schoolCode,
    credentials: { school_name: schoolName, username, password },
  });
}

async function updateSchool(req, res, schoolId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['admin'])) return;

  const b = await readJsonBody(req);
  const schoolName = String(b.school_name || '').trim();
  const address = String(b.address || '').trim();
  const contactPerson = String(b.contact_person || '').trim();
  const contactNumber = String(b.contact_number || '').trim();
  const email = String(b.email || '').trim();
  const kamUserId = Number(b.kam_user_id || 0);
  const productIds = Array.isArray(b.products) ? b.products.map(Number).filter((n) => n > 0) : [];

  if (!schoolName || !address || !contactPerson || !contactNumber || !isValidEmail(email)) {
    return sendError(res, 400, 'All school profile fields and a valid email are required.');
  }

  await db.withTransaction(async (conn) => {
    await conn.execute(
      `UPDATE schools SET school_name = ?, address = ?, contact_person = ?, contact_number = ?, email = ? WHERE id = ?`,
      [schoolName, address, contactPerson, contactNumber, email, schoolId]
    );
    await conn.execute('UPDATE kam_school_assignments SET is_active = 0 WHERE school_id = ?', [schoolId]);
    if (kamUserId > 0) {
      await conn.execute(
        `INSERT INTO kam_school_assignments (kam_user_id, school_id, assigned_by, is_active)
         VALUES (?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE is_active = 1, assigned_by = VALUES(assigned_by)`,
        [kamUserId, schoolId, session.user.id]
      );
    }
    await conn.execute('DELETE FROM school_products WHERE school_id = ?', [schoolId]);
    for (const pid of productIds) {
      await conn.execute('INSERT IGNORE INTO school_products (school_id, product_id) VALUES (?, ?)', [schoolId, pid]);
    }
  });

  await logActivity(req, session.user, 'UPDATE_SCHOOL', 'school', schoolId, `Updated school ${schoolName}`, schoolId);
  sendJson(res, 200, { ok: true });
}

async function resetPrincipalPassword(req, res, schoolId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['admin'])) return;

  const b = await readJsonBody(req);
  const newPassword = String(b.new_password || '');
  if (newPassword.length < 6) {
    return sendError(res, 400, 'New password must be at least 6 characters.');
  }

  const principal = await db.queryOne(
    `SELECT u.id, u.username FROM users u INNER JOIN roles r ON r.id = u.role_id
     WHERE u.school_id = ? AND r.slug = 'principal' LIMIT 1`,
    [schoolId]
  );
  if (!principal) return sendError(res, 404, 'Principal account not found for this school.');

  await db.query('UPDATE users SET password_hash = ? WHERE id = ?', [hashPassword(newPassword), principal.id]);
  await revokeUserSessions(principal.id);
  await logActivity(req, session.user, 'RESET_PRINCIPAL_PASSWORD', 'user', principal.id, `Reset password for ${principal.username}`, schoolId);

  sendJson(res, 200, { ok: true, username: principal.username, password: newPassword });
}

async function addClassAndSections(req, res, schoolId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['admin'])) return;

  const b = await readJsonBody(req);
  const className = String(b.class_name || '').trim();
  const sectionsRaw = String(b.sections || 'A,B');
  if (!className) return sendError(res, 400, 'Class name is required.');

  await db.withTransaction(async (conn) => {
    await conn.execute(
      'INSERT INTO classes (school_id, class_name) VALUES (?, ?) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)',
      [schoolId, className]
    );
    const [[cRow]] = await conn.execute('SELECT id FROM classes WHERE school_id = ? AND class_name = ? LIMIT 1', [
      schoolId,
      className,
    ]);
    for (const raw of sectionsRaw.split(',')) {
      const sec = raw.trim().toUpperCase();
      if (sec) {
        await conn.execute('INSERT IGNORE INTO sections (class_id, section_name) VALUES (?, ?)', [cRow.id, sec]);
      }
    }
  });

  sendJson(res, 201, { ok: true });
}

async function addStudent(req, res, schoolId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['admin'])) return;

  const b = await readJsonBody(req);
  const studentName = String(b.student_name || '').trim();
  const admissionNo = String(b.admission_no || '').trim();
  const sectionId = Number(b.section_id || 0);
  const academicYearId = Number(b.academic_year_id || 0);
  const admittedOn = admissionDate(b.admission_date);
  const parentPhone = String(b.parent_phone || '').trim();

  if (!studentName || !admissionNo || sectionId <= 0 || academicYearId <= 0) {
    return sendError(res, 400, 'Student name, admission number, class/section, and academic year are required.');
  }

  const sec = await db.queryOne(
    `SELECT sec.id, sec.class_id FROM sections sec
     INNER JOIN classes c ON c.id = sec.class_id
     WHERE sec.id = ? AND c.school_id = ? LIMIT 1`,
    [sectionId, schoolId]
  );
  if (!sec) return sendError(res, 400, 'Selected class/section does not belong to this school.');

  try {
    const result = await db.withTransaction(async (conn) => {
      const [created] = await conn.execute(
      `INSERT INTO students (school_id, academic_year_id, class_id, section_id, admission_no, student_name, parent_phone)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [schoolId, academicYearId, sec.class_id, sec.id, admissionNo, studentName, parentPhone || null]
      );
      await saveAdmission(conn, created.insertId, sec.class_id, admittedOn, session.user.id);
      return created;
    });
    await logActivity(req, session.user, 'ADD_STUDENT', 'student', result.insertId, `Added student ${studentName} (${admissionNo})`, schoolId);
    sendJson(res, 201, { ok: true, student_id: result.insertId });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return sendError(res, 409, 'Admission number already exists in this school.');
    }
    throw err;
  }
}

async function recordWithdrawal(req, res, schoolId, studentId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['admin', 'kam'])) return;
  if (!(await ensureUserActive(session, res))) return;
  if (!(await hasKamPermission(session.user, schoolId, 'can_edit_students'))) {
    return sendError(res, 403, 'Student edit permission is required for this school.');
  }

  const { exit_date: exitDate, reason, tc_number: certificate } = await readJsonBody(req);
  const tcNumber = typeof certificate === 'string' ? certificate.trim() : '';
  const parsedDate = typeof exitDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(exitDate)
    ? new Date(exitDate + 'T00:00:00Z') : new Date(NaN);
  const today = todayDate();
  if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== exitDate ||
      exitDate < '1000-01-01' || exitDate > today ||
      !['Left School', 'TC Issued'].includes(reason) || tcNumber.length > 60 ||
      (tcNumber && reason !== 'TC Issued')) {
    return sendError(res, 400, 'Enter a valid leaving date, reason and optional TC number.');
  }

  const { withdrawal, created, invalidDate } = await db.withTransaction(async (conn) => {
    const [[student]] = await conn.execute('SELECT id FROM students WHERE id = ? AND school_id = ? FOR UPDATE', [studentId, schoolId]);
    if (!student) return { withdrawal: null };
    const [[admission]] = await conn.execute('SELECT admission_date FROM student_admissions WHERE student_id = ?', [studentId]);
    if (admission && exitDate < admission.admission_date) return { invalidDate: true };
    const [[existing]] = await conn.execute('SELECT exit_date, reason, tc_number FROM student_withdrawals WHERE student_id = ?', [studentId]);
    if (existing) return { withdrawal: existing, created: false };

    await conn.execute(
      'INSERT INTO student_withdrawals (student_id, exit_date, reason, tc_number, recorded_by) VALUES (?, ?, ?, ?, ?)',
      [studentId, exitDate, reason, tcNumber || null, session.user.id]
    );
    return { withdrawal: { exit_date: exitDate, reason, tc_number: tcNumber || null }, created: true };
  });
  if (invalidDate) return sendError(res, 409, 'Leaving date cannot be earlier than the actual admission date.');
  if (!withdrawal) return sendError(res, 404, 'Student not found in this school.');
  if (withdrawal.exit_date !== exitDate || withdrawal.reason !== reason || (withdrawal.tc_number || '') !== tcNumber) {
    return sendError(res, 409, 'A different withdrawal is already recorded for this student.');
  }
  if (created) await logActivity(req, session.user, 'STUDENT_WITHDRAWAL', 'student', studentId, reason + ' on ' + exitDate, schoolId);
  sendJson(res, 200, { ok: true, withdrawal });
}

module.exports = {
  recordWithdrawal,
  listSchools,
  getSchoolDetail,
  createSchool,
  updateSchool,
  resetPrincipalPassword,
  addClassAndSections,
  addStudent,
};
