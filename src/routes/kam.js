'use strict';

const config = require('../config');
const db = require('../db');
const { admissionDate, saveAdmission } = require('../admissions');
const {
  authenticateRequest,
  requireRoles,
  ensureUserActive,
  getKamSchoolPermissions,
  PERMISSION_KEYS,
  emptyPermissions,
} = require('../rbac');
const { generateCode, parseMultipartFormData } = require('../security');
const { readJsonBody, sendJson, sendError, cleanDate, todayDate, csvCell, logActivity } = require('../httpUtils');

const STUDENT_TEMPLATE_HEADERS = [
  'Admission Number / Student ID',
  'Student Name',
  'Gender',
  'Date of Birth',
  'Class',
  'Section',
  'Parent Name',
  'Parent Contact',
];

function parseCsvText(rawText) {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field.trim());
        if (row.some((c) => c !== '')) rows.push(row);
        row = [];
        field = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field.trim());
        if (row.some((c) => c !== '')) rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

function normalizeHeader(h) {
  return String(h || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeGender(val) {
  const v = String(val || '').trim().toLowerCase();
  if (v === 'male' || v === 'm') return 'Male';
  if (v === 'female' || v === 'f') return 'Female';
  return 'Other';
}

function normalizeMeasurementStatus(val) {
  const v = String(val || '').trim().toLowerCase();
  if (!v || v === 'no' || v === 'pending' || v === 'n') return 'Pending';
  if (v === 'yes' || v === 'completed' || v === 'y' || v === 'done') return 'Completed';
  return null;
}

function normalizeProductStatus(val) {
  const v = String(val || '').trim().toLowerCase();
  if (!v || v === 'pending') return 'Pending';
  if (v === 'processing') return 'Processing';
  if (v === 'ready for dispatch') return 'Ready for Dispatch';
  if (v === 'dispatched') return 'Dispatched';
  if (v === 'delivered') return 'Delivered';
  return null;
}

// ============================================================================
// 1. ASSIGNED SCHOOLS LIST (Dashboard & Orders Root)
// ============================================================================
async function listAssignedSchools(req, res) {
  const session = await authenticateRequest(req, res, false);
  if (!session || !requireRoles(session, res, ['kam'])) return;
  if (!(await ensureUserActive(session, res))) return;

  const schools = await db.query(
    `SELECT s.id, s.school_code, s.school_name, s.address, s.contact_person, s.contact_number,
            (SELECT COUNT(*) FROM classes c WHERE c.school_id = s.id) AS total_classes,
            (SELECT COUNT(*) FROM students st LEFT JOIN student_withdrawals sw ON sw.student_id = st.id WHERE st.school_id = s.id AND sw.student_id IS NULL) AS total_students,
            (SELECT COUNT(*) FROM measurements m
             INNER JOIN order_items oi ON oi.id = m.order_item_id AND oi.is_cancelled = 0
             INNER JOIN school_orders so ON so.id = oi.order_id
             WHERE so.school_id = s.id AND so.is_archived = 0 AND m.status = 'Completed') AS measurements_completed,
            (SELECT COUNT(*) FROM measurements m
             INNER JOIN order_items oi ON oi.id = m.order_item_id AND oi.is_cancelled = 0
             INNER JOIN school_orders so ON so.id = oi.order_id
             WHERE so.school_id = s.id AND so.is_archived = 0 AND m.status = 'Pending') AS measurements_pending,
            (SELECT COUNT(*) FROM deliveries d
             INNER JOIN order_items oi ON oi.id = d.order_item_id AND oi.is_cancelled = 0
             INNER JOIN school_orders so ON so.id = oi.order_id
             WHERE so.school_id = s.id AND so.is_archived = 0 AND d.status = 'Delivered') AS products_delivered,
            (SELECT COUNT(*) FROM deliveries d
             INNER JOIN order_items oi ON oi.id = d.order_item_id AND oi.is_cancelled = 0
             INNER JOIN school_orders so ON so.id = oi.order_id
             WHERE so.school_id = s.id AND so.is_archived = 0 AND d.status <> 'Delivered') AS products_pending,
            ksp.can_view_school, ksp.can_view_students, ksp.can_upload_excel, ksp.can_edit_students,
            ksp.can_update_measurement_status, ksp.can_update_measurement_date,
            ksp.can_update_product_status, ksp.can_update_delivery_date,
            ksp.can_view_issues, ksp.can_update_issue_status,
            ksp.can_add_products, ksp.can_edit_products, ksp.can_delete_products,
            ksp.can_manage_classes, ksp.can_manage_sections
     FROM kam_school_assignments ksa
     INNER JOIN schools s ON s.id = ksa.school_id AND s.is_active = 1
     LEFT JOIN kam_school_permissions ksp ON ksp.kam_user_id = ksa.kam_user_id AND ksp.school_id = s.id
     WHERE ksa.kam_user_id = ? AND ksa.is_active = 1
     ORDER BY s.school_name ASC`,
    [session.user.id]
  );

  const formatted = schools.map((row) => {
    const perms = emptyPermissions();
    for (const k of PERMISSION_KEYS) perms[k] = Number(row[k] || 0) === 1;
    return {
      id: Number(row.id),
      school_code: row.school_code,
      school_name: row.school_name,
      address: row.address,
      contact_person: row.contact_person,
      contact_number: row.contact_number,
      total_classes: Number(row.total_classes),
      total_students: Number(row.total_students),
      measurements_completed: Number(row.measurements_completed),
      measurements_pending: Number(row.measurements_pending),
      products_delivered: Number(row.products_delivered),
      products_pending: Number(row.products_pending),
      permissions: perms,
    };
  });

  sendJson(res, 200, { ok: true, schools: formatted });
}

// ============================================================================
// 2 & 3. SCHOOL WORKSPACE -> CLASS MANAGEMENT
// ============================================================================
async function getAssignedSchoolDetail(req, res, schoolId) {
  const session = await authenticateRequest(req, res, false);
  if (!session || !requireRoles(session, res, ['kam'])) return;
  if (!(await ensureUserActive(session, res))) return;

  const perms = await getKamSchoolPermissions(session.user.id, schoolId);
  if (!perms) return sendError(res, 403, 'Access denied. This school is not assigned to you.');
  if (!perms.can_view_school) return sendError(res, 403, 'Permission denied: View School Details is not granted.');

  const [school, classes, academicYears] = await Promise.all([
    db.queryOne(
      'SELECT id, school_code, school_name, address, contact_person, contact_number, email FROM schools WHERE id = ? LIMIT 1',
      [schoolId]
    ),
    db.query(
      `SELECT c.id, c.class_name, c.academic_year_id, c.remarks, c.sort_order, ay.year_label,
              (SELECT COUNT(*) FROM sections sec WHERE sec.class_id = c.id) AS section_count,
              (SELECT COUNT(*) FROM students st LEFT JOIN student_withdrawals sw ON sw.student_id = st.id WHERE st.class_id = c.id AND sw.student_id IS NULL) AS student_count
       FROM classes c
       LEFT JOIN academic_years ay ON ay.id = c.academic_year_id
       WHERE c.school_id = ?
       ORDER BY c.sort_order ASC, c.class_name ASC`,
      [schoolId]
    ),
    db.query('SELECT id, year_label, is_current FROM academic_years ORDER BY is_current DESC, year_label DESC'),
  ]);

  if (!school) return sendError(res, 404, 'School not found.');

  sendJson(res, 200, { ok: true, school, classes, academicYears, permissions: perms });
}

async function createClassByKam(req, res, schoolId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['kam'])) return;
  if (!(await ensureUserActive(session, res))) return;

  const perms = await getKamSchoolPermissions(session.user.id, schoolId);
  if (!perms || !perms.can_manage_classes) {
    return sendError(res, 403, 'Permission denied: Add/Edit Classes is not granted for this school.');
  }

  const b = await readJsonBody(req);
  const className = String(b.class_name || '').trim();
  const academicYearId = Number(b.academic_year_id || 0) || null;
  const remarks = String(b.remarks || '').trim() || null;

  if (!className) return sendError(res, 400, 'Class Name / Grade is required.');

  try {
    const result = await db.query(
      'INSERT INTO classes (school_id, academic_year_id, class_name, remarks) VALUES (?, ?, ?, ?)',
      [schoolId, academicYearId, className, remarks]
    );
    await logActivity(req, session.user, 'KAM_ADD_CLASS', 'class', result.insertId, `Created class "${className}"`, schoolId);
    sendJson(res, 201, { ok: true, class_id: result.insertId });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return sendError(res, 409, `Class "${className}" already exists in this school.`);
    }
    throw err;
  }
}

async function editClassByKam(req, res, schoolId, classId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['kam'])) return;
  if (!(await ensureUserActive(session, res))) return;

  const perms = await getKamSchoolPermissions(session.user.id, schoolId);
  if (!perms || !perms.can_manage_classes) {
    return sendError(res, 403, 'Permission denied: Add/Edit Classes is not granted for this school.');
  }

  const b = await readJsonBody(req);
  const className = String(b.class_name || '').trim();
  const academicYearId = Number(b.academic_year_id || 0) || null;
  const remarks = String(b.remarks || '').trim() || null;
  if (!className) return sendError(res, 400, 'Class Name / Grade is required.');

  const existing = await db.queryOne('SELECT id FROM classes WHERE id = ? AND school_id = ? LIMIT 1', [classId, schoolId]);
  if (!existing) return sendError(res, 404, 'Class not found in this school.');

  try {
    await db.query(
      'UPDATE classes SET class_name = ?, academic_year_id = ?, remarks = ? WHERE id = ? AND school_id = ?',
      [className, academicYearId, remarks, classId, schoolId]
    );
    await logActivity(req, session.user, 'KAM_EDIT_CLASS', 'class', classId, `Updated class to "${className}"`, schoolId);
    sendJson(res, 200, { ok: true });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return sendError(res, 409, `Class "${className}" already exists in this school.`);
    }
    throw err;
  }
}

// ============================================================================
// 4. SECTION MANAGEMENT (Inside a Class)
// ============================================================================
async function listSectionsByKam(req, res, schoolId, classId) {
  const session = await authenticateRequest(req, res, false);
  if (!session || !requireRoles(session, res, ['kam'])) return;
  if (!(await ensureUserActive(session, res))) return;

  const perms = await getKamSchoolPermissions(session.user.id, schoolId);
  if (!perms || !perms.can_view_school) {
    return sendError(res, 403, 'Permission denied for this school.');
  }

  const cls = await db.queryOne(
    `SELECT c.id, c.class_name, c.remarks, ay.year_label, s.school_name, s.school_code
     FROM classes c
     INNER JOIN schools s ON s.id = c.school_id
     LEFT JOIN academic_years ay ON ay.id = c.academic_year_id
     WHERE c.id = ? AND c.school_id = ? LIMIT 1`,
    [classId, schoolId]
  );
  if (!cls) return sendError(res, 404, 'Class not found in this school.');

  const sections = await db.query(
    `SELECT sec.id, sec.section_name,
            (SELECT COUNT(*) FROM students st LEFT JOIN student_withdrawals sw ON sw.student_id = st.id WHERE st.section_id = sec.id AND sw.student_id IS NULL) AS student_count,
            (SELECT COUNT(*) FROM order_items oi
             INNER JOIN school_orders so ON so.id = oi.order_id
             INNER JOIN students st ON st.id = so.student_id
             WHERE st.section_id = sec.id AND so.is_archived = 0 AND oi.is_cancelled = 0) AS product_count
     FROM sections sec
     WHERE sec.class_id = ?
     ORDER BY sec.section_name ASC`,
    [classId]
  );

  sendJson(res, 200, { ok: true, class_info: cls, sections, permissions: perms });
}

async function createSectionByKam(req, res, schoolId, classId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['kam'])) return;
  if (!(await ensureUserActive(session, res))) return;

  const perms = await getKamSchoolPermissions(session.user.id, schoolId);
  if (!perms || !perms.can_manage_sections) {
    return sendError(res, 403, 'Permission denied: Add/Edit Sections is not granted for this school.');
  }

  const cls = await db.queryOne('SELECT id, class_name FROM classes WHERE id = ? AND school_id = ? LIMIT 1', [classId, schoolId]);
  if (!cls) return sendError(res, 404, 'Class not found in this school.');

  const b = await readJsonBody(req);
  const sectionName = String(b.section_name || '').trim().toUpperCase();
  if (!sectionName) return sendError(res, 400, 'Section name is required (e.g. A, B, C).');

  try {
    const result = await db.query('INSERT INTO sections (class_id, section_name) VALUES (?, ?)', [classId, sectionName]);
    await logActivity(
      req,
      session.user,
      'KAM_ADD_SECTION',
      'section',
      result.insertId,
      `Created Section ${sectionName} in ${cls.class_name}`,
      schoolId
    );
    sendJson(res, 201, { ok: true, section_id: result.insertId });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return sendError(res, 409, `Section "${sectionName}" already exists in ${cls.class_name}.`);
    }
    throw err;
  }
}

async function editSectionByKam(req, res, schoolId, classId, sectionId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['kam'])) return;
  if (!(await ensureUserActive(session, res))) return;

  const perms = await getKamSchoolPermissions(session.user.id, schoolId);
  if (!perms || !perms.can_manage_sections) {
    return sendError(res, 403, 'Permission denied: Add/Edit Sections is not granted for this school.');
  }

  const existing = await db.queryOne(
    `SELECT sec.id FROM sections sec INNER JOIN classes c ON c.id = sec.class_id
     WHERE sec.id = ? AND sec.class_id = ? AND c.school_id = ? LIMIT 1`,
    [sectionId, classId, schoolId]
  );
  if (!existing) return sendError(res, 404, 'Section not found.');

  const b = await readJsonBody(req);
  const sectionName = String(b.section_name || '').trim().toUpperCase();
  if (!sectionName) return sendError(res, 400, 'Section name is required.');

  try {
    await db.query('UPDATE sections SET section_name = ? WHERE id = ?', [sectionName, sectionId]);
    await logActivity(req, session.user, 'KAM_EDIT_SECTION', 'section', sectionId, `Renamed section to ${sectionName}`, schoolId);
    sendJson(res, 200, { ok: true });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return sendError(res, 409, `Section "${sectionName}" already exists in this class.`);
    }
    throw err;
  }
}

// ============================================================================
// 5. SECTION STUDENTS + MANUAL ADD + EXCEL STUDENT UPLOAD
// ============================================================================
async function getSectionContext(schoolId, classId, sectionId) {
  return db.queryOne(
    `SELECT s.id AS school_id, s.school_name, s.school_code,
            c.id AS class_id, c.class_name, c.academic_year_id,
            sec.id AS section_id, sec.section_name
     FROM sections sec
     INNER JOIN classes c ON c.id = sec.class_id
     INNER JOIN schools s ON s.id = c.school_id
     WHERE s.id = ? AND c.id = ? AND sec.id = ? LIMIT 1`,
    [schoolId, classId, sectionId]
  );
}

async function listSectionStudentsByKam(req, res, schoolId, classId, sectionId, urlObj) {
  const session = await authenticateRequest(req, res, false);
  if (!session || !requireRoles(session, res, ['kam'])) return;
  if (!(await ensureUserActive(session, res))) return;

  const perms = await getKamSchoolPermissions(session.user.id, schoolId);
  if (!perms || !perms.can_view_students) {
    return sendError(res, 403, 'Permission denied: View Student Records is not granted for this school.');
  }

  const ctx = await getSectionContext(schoolId, classId, sectionId);
  if (!ctx) return sendError(res, 404, 'Section not found in this school.');

  const q = (urlObj.searchParams.get('q') || '').trim();
  const where = ['st.school_id = ?', 'st.class_id = ?', 'st.section_id = ?'];
  const params = [schoolId, classId, sectionId];
  if (q) {
    where.push('(st.student_name LIKE ? OR st.admission_no LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }

  const students = await db.query(
    `SELECT st.id, st.admission_no, st.student_name, st.gender, st.date_of_birth, st.parent_name, st.parent_phone, sw.exit_date, sw.reason AS exit_reason, sw.tc_number,
            (SELECT COUNT(*) FROM order_items oi
             INNER JOIN school_orders so ON so.id = oi.order_id
             WHERE so.student_id = st.id AND so.is_archived = 0 AND oi.is_cancelled = 0) AS product_count,
            (SELECT COUNT(*) FROM measurements m
             INNER JOIN order_items oi ON oi.id = m.order_item_id AND oi.is_cancelled = 0
             INNER JOIN school_orders so ON so.id = oi.order_id
             WHERE so.student_id = st.id AND so.is_archived = 0 AND m.status = 'Completed') AS meas_done,
            (SELECT COUNT(*) FROM deliveries d
             INNER JOIN order_items oi ON oi.id = d.order_item_id AND oi.is_cancelled = 0
             INNER JOIN school_orders so ON so.id = oi.order_id
             WHERE so.student_id = st.id AND so.is_archived = 0 AND d.status = 'Delivered') AS deliv_done
     FROM students st
     LEFT JOIN student_withdrawals sw ON sw.student_id = st.id
     WHERE ${where.join(' AND ')}
     ORDER BY st.student_name ASC`,
    params
  );

  sendJson(res, 200, { ok: true, context: ctx, students, permissions: perms });
}

async function addStudentManuallyByKam(req, res, schoolId, classId, sectionId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['kam'])) return;
  if (!(await ensureUserActive(session, res))) return;

  const perms = await getKamSchoolPermissions(session.user.id, schoolId);
  if (!perms || !perms.can_edit_students) {
    return sendError(res, 403, 'Permission denied: Add/Edit Student Details is not granted for this school.');
  }

  const ctx = await getSectionContext(schoolId, classId, sectionId);
  if (!ctx) return sendError(res, 404, 'Section not found.');

  const b = await readJsonBody(req);
  const admittedOn = admissionDate(b.admission_date);
  const admissionNo = String(b.admission_no || '').trim();
  const studentName = String(b.student_name || '').trim();
  const gender = normalizeGender(b.gender);
  const dob = cleanDate(b.date_of_birth);
  const parentName = String(b.parent_name || '').trim() || null;
  const parentPhone = String(b.parent_phone || '').trim() || null;

  if (!admissionNo || !studentName) {
    return sendError(res, 400, 'Admission Number / Student ID and Student Name are required.');
  }

  const ayRow =
    ctx.academic_year_id
      ? { id: ctx.academic_year_id }
      : await db.queryOne('SELECT id FROM academic_years ORDER BY is_current DESC, id DESC LIMIT 1');

  try {
    const result = await db.withTransaction(async (conn) => {
      const [created] = await conn.execute(
      `INSERT INTO students (school_id, academic_year_id, class_id, section_id, admission_no, student_name, gender, date_of_birth, parent_name, parent_phone)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [schoolId, ayRow.id, classId, sectionId, admissionNo, studentName, gender, dob, parentName, parentPhone]
      );
      await saveAdmission(conn, created.insertId, classId, admittedOn, session.user.id);
      return created;
    });
    await logActivity(
      req,
      session.user,
      'KAM_ADD_STUDENT',
      'student',
      result.insertId,
      `Added student ${studentName} (${admissionNo}) to ${ctx.class_name}-${ctx.section_name}`,
      schoolId
    );
    sendJson(res, 201, { ok: true, student_id: result.insertId });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return sendError(res, 409, `Admission Number "${admissionNo}" already exists in this school.`);
    }
    throw err;
  }
}

async function downloadSectionStudentTemplate(req, res, schoolId, classId, sectionId) {
  const session = await authenticateRequest(req, res, false);
  if (!session || !requireRoles(session, res, ['kam'])) return;
  if (!(await ensureUserActive(session, res))) return;

  const perms = await getKamSchoolPermissions(session.user.id, schoolId);
  if (!perms || !perms.can_upload_excel) {
    return sendError(res, 403, 'Permission denied: Upload Excel is not granted for this school.');
  }

  const ctx = await getSectionContext(schoolId, classId, sectionId);
  if (!ctx) return sendError(res, 404, 'Section not found.');

  const sampleRows = [
    ['ADM-2026-201', 'Riya Sharma', 'Female', '2015-04-12', ctx.class_name, ctx.section_name, 'Suresh Sharma', '+91 98450 22334'],
    ['ADM-2026-202', 'Dev Patel', 'Male', '2015-08-25', ctx.class_name, ctx.section_name, 'Mahesh Patel', '+91 98450 55667'],
  ];

  const lines = [
    [...STUDENT_TEMPLATE_HEADERS, 'Admission Date (YYYY-MM-DD)'].map(csvCell).join(','),
    ...sampleRows.map((r) => [...r, ''].map(csvCell).join(',')),
  ];
  const csvBody = '\uFEFF' + lines.join('\r\n');
  const filename = `soco_students_${ctx.school_code}_${ctx.class_name.replace(/\s+/g, '')}_${ctx.section_name}.csv`;

  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-store',
  });
  res.end(csvBody);
}

async function previewSectionStudentExcel(req, res, schoolId, classId, sectionId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['kam'])) return;
  if (!(await ensureUserActive(session, res))) return;

  const perms = await getKamSchoolPermissions(session.user.id, schoolId);
  if (!perms || !perms.can_upload_excel) {
    return sendError(res, 403, 'Permission denied: Upload Excel is not granted for this school.');
  }

  const ctx = await getSectionContext(schoolId, classId, sectionId);
  if (!ctx) return sendError(res, 404, 'Section not found.');

  let csvText = '';
  const contentType = req.headers['content-type'] || '';
  if (contentType.includes('multipart/form-data')) {
    const parsed = await parseMultipartFormData(req, 5 * 1024 * 1024);
    const file = parsed.files.file;
    if (!file || !file.buffer || file.size === 0) return sendError(res, 400, 'Please select a CSV file.');
    const lower = String(file.originalName || '').toLowerCase();
    if (!lower.endsWith('.csv') && !lower.endsWith('.txt')) {
      return sendError(res, 400, 'Invalid file format. Please upload an Excel-compatible .csv file.');
    }
    csvText = file.buffer.toString('utf8');
  } else {
    const body = await readJsonBody(req, 5 * 1024 * 1024);
    csvText = String(body.csv_text || '');
  }

  const parsedRows = parseCsvText(csvText);
  if (parsedRows.length < 2) {
    return sendError(res, 400, 'Uploaded file must contain header row and at least one student record.');
  }

  const headerRow = parsedRows[0].map(normalizeHeader);
  const findCol = (matchers) => headerRow.findIndex((h) => matchers.some((m) => h.includes(m)));

  const idxAdm = headerRow.findIndex((header) => !header.includes('date') && (header.includes('admission') || header.includes('student id')));
  const idxAdmissionDate = findCol(['admission date']);
  const idxName = findCol(['student name', 'name']);
  const idxGender = findCol(['gender']);
  const idxDob = findCol(['date of birth', 'dob']);
  const idxParentName = findCol(['parent name']);
  const idxParentContact = findCol(['parent contact', 'parent phone', 'contact', 'phone']);

  const missing = [];
  if (idxAdm === -1) missing.push('Admission Number / Student ID');
  if (idxName === -1) missing.push('Student Name');
  if (missing.length > 0) {
    return sendError(res, 400, `Missing required column(s): ${missing.join(', ')}. Download the standard student template.`);
  }

  const existingStudents = await db.query('SELECT id, admission_no, student_name FROM students WHERE school_id = ?', [schoolId]);
  const existingByAdm = new Map();
  for (const st of existingStudents) existingByAdm.set(st.admission_no.toLowerCase(), st);

  const seenInFile = new Set();
  const previewRows = [];
  const errors = [];
  let validCount = 0;
  let skippedCount = 0;
  let overwriteCount = 0;

  for (let r = 1; r < parsedRows.length; r++) {
    const rowNum = r + 1;
    const cells = parsedRows[r];
    const admissionNo = (cells[idxAdm] || '').trim();
    const studentName = (cells[idxName] || '').trim();
    const gender = idxGender !== -1 ? normalizeGender(cells[idxGender]) : 'Other';
    const dobRaw = idxDob !== -1 ? (cells[idxDob] || '').trim() : '';
    const parentName = idxParentName !== -1 ? (cells[idxParentName] || '').trim() : '';
    const parentPhone = idxParentContact !== -1 ? (cells[idxParentContact] || '').trim() : '';

    const rowErrors = [];
    const rawAdmissionDate = idxAdmissionDate >= 0 ? (cells[idxAdmissionDate] || '').trim() : '';
    let admittedOn = null;
    try { admittedOn = admissionDate(rawAdmissionDate); } catch (err) { rowErrors.push(err.message); }
    if (!admissionNo) rowErrors.push('Missing Admission Number / Student ID');
    if (!studentName) rowErrors.push('Missing Student Name');
    const dob = dobRaw ? cleanDate(dobRaw) : null;
    if (dobRaw && !dob) rowErrors.push(`Invalid Date of Birth "${dobRaw}" (use YYYY-MM-DD)`);

    if (rowErrors.length > 0) {
      const reason = rowErrors.join('; ');
      errors.push({ row_number: rowNum, admission_no: admissionNo, student_name: studentName, reason });
      previewRows.push({
        row_number: rowNum,
        admission_no: admissionNo,
        student_name: studentName,
        gender,
        date_of_birth: dobRaw,
        parent_name: parentName,
        parent_phone: parentPhone,
        valid: false,
        action: 'Error',
        note: reason,
      });
      continue;
    }

    const key = admissionNo.toLowerCase();
    if (seenInFile.has(key)) {
      skippedCount++;
      previewRows.push({
        row_number: rowNum,
        admission_no: admissionNo,
        student_name: studentName,
        gender,
        date_of_birth: dob || '',
        parent_name: parentName,
        parent_phone: parentPhone,
        valid: false,
        action: 'Skip (Duplicate in File)',
        note: 'Duplicate Student ID within the uploaded file',
      });
      continue;
    }
    seenInFile.add(key);

    const existing = existingByAdm.get(key);
    let action = 'New Student';
    let note = `Will be added to ${ctx.class_name} - Section ${ctx.section_name}`;
    let isOverwrite = false;

    if (existing) {
      isOverwrite = true;
      overwriteCount++;
      action = 'Existing Student';
      note = `Student ID already exists (${existing.student_name}) — will be skipped unless overwrite is confirmed`;
    }

    validCount++;
    previewRows.push({
      row_number: rowNum,
      admission_no: admissionNo,
      student_name: studentName,
      gender,
      date_of_birth: dob || '',
      parent_name: parentName,
      parent_phone: parentPhone,
      admission_date: admittedOn,
      valid: true,
      is_overwrite: isOverwrite,
      action,
      note,
    });
  }

  sendJson(res, 200, {
    ok: true,
    summary: {
      total_rows: parsedRows.length - 1,
      valid_rows: validCount,
      skipped_rows: skippedCount,
      error_rows: errors.length,
      overwrite_conflicts: overwriteCount,
    },
    preview_rows: previewRows,
    errors,
  });
}

async function commitSectionStudentExcel(req, res, schoolId, classId, sectionId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['kam'])) return;
  if (!(await ensureUserActive(session, res))) return;

  const perms = await getKamSchoolPermissions(session.user.id, schoolId);
  if (!perms || !perms.can_upload_excel) {
    return sendError(res, 403, 'Permission denied: Upload Excel is not granted for this school.');
  }

  const ctx = await getSectionContext(schoolId, classId, sectionId);
  if (!ctx) return sendError(res, 404, 'Section not found.');

  const body = await readJsonBody(req, 5 * 1024 * 1024);
  const rows = Array.isArray(body.rows) ? body.rows : [];
  const confirmOverwrite = Boolean(body.confirm_overwrite);
  if (rows.length === 0) return sendError(res, 400, 'No valid student rows to import.');

  const ayRow =
    ctx.academic_year_id
      ? { id: ctx.academic_year_id }
      : await db.queryOne('SELECT id FROM academic_years ORDER BY is_current DESC, id DESC LIMIT 1');

  let imported = 0;
  let updated = 0;
  let skipped = 0;

  await db.withTransaction(async (conn) => {
    for (const r of rows) {
      if (!r || !r.valid || !r.admission_no || !r.student_name) {
        skipped++;
        continue;
      }
      const admNo = String(r.admission_no).trim();
      const name = String(r.student_name).trim();
      const gender = normalizeGender(r.gender);
      const dob = cleanDate(r.date_of_birth);
      const admittedOn = admissionDate(r.admission_date);
      const parentName = String(r.parent_name || '').trim() || null;
      const parentPhone = String(r.parent_phone || '').trim() || null;

      const [[existing]] = await conn.execute('SELECT id FROM students WHERE school_id = ? AND admission_no = ? LIMIT 1', [
        schoolId,
        admNo,
      ]);

      if (existing) {
        if (!confirmOverwrite) {
          skipped++;
          continue;
        }
        await conn.execute(
          `UPDATE students SET student_name = ?, gender = ?, date_of_birth = COALESCE(?, date_of_birth),
           parent_name = COALESCE(?, parent_name), parent_phone = COALESCE(?, parent_phone),
           class_id = ?, section_id = ?
           WHERE id = ?`,
          [name, gender, dob, parentName, parentPhone, classId, sectionId, existing.id]
        );
        if (admittedOn) {
          const [[withdrawal]] = await conn.execute('SELECT exit_date FROM student_withdrawals WHERE student_id = ?', [existing.id]);
          if (withdrawal && admittedOn > withdrawal.exit_date) {
            throw Object.assign(new Error('Admission cannot be dated after the student left.'), { statusCode: 400 });
          }
          await saveAdmission(conn, existing.id, classId, admittedOn, session.user.id);
        }
        updated++;
      } else {
        const [created] = await conn.execute(
          `INSERT INTO students (school_id, academic_year_id, class_id, section_id, admission_no, student_name, gender, date_of_birth, parent_name, parent_phone)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [schoolId, ayRow.id, classId, sectionId, admNo, name, gender, dob, parentName, parentPhone]
        );
        await saveAdmission(conn, created.insertId, classId, admittedOn, session.user.id);
        imported++;
      }
    }
  });

  await logActivity(
    req,
    session.user,
    'KAM_STUDENT_EXCEL_IMPORT',
    'section',
    sectionId,
    `Imported ${imported} new, updated ${updated}, skipped ${skipped} students into ${ctx.class_name}-${ctx.section_name}`,
    schoolId
  );

  sendJson(res, 200, { ok: true, imported, updated, skipped });
}

// ============================================================================
// 6, 7, 8, 9. INDIVIDUAL STUDENT PROFILE & INDEPENDENT PRODUCTS
// ============================================================================
async function getStudentProfileByKam(req, res, schoolId, studentId) {
  const session = await authenticateRequest(req, res, false);
  if (!session || !requireRoles(session, res, ['kam'])) return;
  if (!(await ensureUserActive(session, res))) return;

  const perms = await getKamSchoolPermissions(session.user.id, schoolId);
  if (!perms || !perms.can_view_students) {
    return sendError(res, 403, 'Permission denied: View Student Records is not granted for this school.');
  }

  const student = await db.queryOne(
    `SELECT st.*, sw.exit_date, sw.reason AS exit_reason, sw.tc_number, s.school_name, s.school_code, c.class_name, sec.section_name, ay.year_label
     FROM students st
     LEFT JOIN student_withdrawals sw ON sw.student_id = st.id
     INNER JOIN schools s ON s.id = st.school_id
     INNER JOIN classes c ON c.id = st.class_id
     INNER JOIN sections sec ON sec.id = st.section_id
     INNER JOIN academic_years ay ON ay.id = st.academic_year_id
     WHERE st.id = ? AND st.school_id = ? LIMIT 1`,
    [studentId, schoolId]
  );
  if (!student) return sendError(res, 404, 'Student not found in this school.');

  const [products, catalogProducts] = await Promise.all([
    db.query(
      `SELECT oi.id AS order_item_id, oi.quantity, oi.unit_price,
              so.order_number, so.order_date,
              p.id AS product_id, p.product_name,
              m.status AS measurement_status, m.measurement_date,
              d.status AS delivery_status, d.expected_delivery_date, d.actual_delivery_date,
              d.status = 'Delivered' AND DATEDIFF(UTC_DATE(), d.actual_delivery_date) BETWEEN 0 AND ${config.alterationWindowDays} AS alteration_eligible,
              (SELECT COUNT(*) FROM issues i WHERE i.order_item_id = oi.id) AS issue_count
       FROM order_items oi
       INNER JOIN school_orders so ON so.id = oi.order_id
       INNER JOIN products p ON p.id = oi.product_id
       INNER JOIN measurements m ON m.order_item_id = oi.id
       INNER JOIN deliveries d ON d.order_item_id = oi.id
       WHERE so.student_id = ? AND so.school_id = ? AND so.is_archived = 0 AND oi.is_cancelled = 0
       ORDER BY oi.id ASC`,
      [studentId, schoolId]
    ),
    db.query('SELECT id, product_name, product_code FROM products WHERE is_active = 1 ORDER BY product_name ASC'),
  ]);

  const measCompleted = products.filter((p) => p.measurement_status === 'Completed').length;
  const delivCompleted = products.filter((p) => p.delivery_status === 'Delivered').length;

  sendJson(res, 200, {
    ok: true,
    student,
    summary: {
      total_products: products.length,
      measurements_completed: measCompleted,
      measurements_pending: products.length - measCompleted,
      products_delivered: delivCompleted,
      products_pending: products.length - delivCompleted,
    },
    products,
    catalog_products: catalogProducts,
    permissions: perms,
    default_expected_delivery_days: config.defaultExpectedDeliveryDays,
  });
}

async function addProductToStudentByKam(req, res, schoolId, studentId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['kam'])) return;
  if (!(await ensureUserActive(session, res))) return;

  const perms = await getKamSchoolPermissions(session.user.id, schoolId);
  if (!perms || !perms.can_add_products) {
    return sendError(res, 403, 'Permission denied: Add Products is not granted for this school.');
  }

  const student = await db.queryOne(
    'SELECT st.id, st.student_name, st.academic_year_id FROM students st LEFT JOIN student_withdrawals sw ON sw.student_id = st.id WHERE st.id = ? AND st.school_id = ? AND sw.student_id IS NULL LIMIT 1',
    [studentId, schoolId]
  );
  if (!student) return sendError(res, 404, 'Student not found in this school.');

  const b = await readJsonBody(req);
  const productName = String(b.product_name || '').trim();
  const quantity = Math.min(50, Math.max(1, Number(b.quantity || 1)));
  const measStatus = normalizeMeasurementStatus(b.measurement_status || 'No');
  const measDate = cleanDate(b.measurement_date);
  const delivStatus = normalizeProductStatus(b.product_status || 'Pending');
  const expectedDelivery =
    cleanDate(b.expected_delivery_date) ||
    new Date(Date.now() + config.defaultExpectedDeliveryDays * 86400000).toISOString().slice(0, 10);
  const actualDelivery = delivStatus === 'Delivered' ? cleanDate(b.actual_delivery_date) || todayDate() : null;

  if (!productName) return sendError(res, 400, 'Product Name is required.');
  if (!measStatus) return sendError(res, 400, 'Invalid Measurement Status (Yes / No).');
  if (!delivStatus) return sendError(res, 400, 'Invalid Product Status.');

  const created = await db.withTransaction(async (conn) => {
    let [[prod]] = await conn.execute('SELECT id, product_name, unit_price FROM products WHERE LOWER(product_name) = LOWER(?) LIMIT 1', [
      productName,
    ]);
    if (!prod) {
      const code = generateCode('PRD');
      const [pIns] = await conn.execute(
        `INSERT INTO products (product_code, product_name, category, description, unit_price, is_active)
         VALUES (?, ?, 'Uniform', 'Added dynamically by KAM', 0.00, 1)`,
        [code, productName]
      );
      prod = { id: pIns.insertId, product_name: productName, unit_price: 0.0 };
    }
    await conn.execute('INSERT IGNORE INTO school_products (school_id, product_id) VALUES (?, ?)', [schoolId, prod.id]);

    let [[order]] = await conn.execute(
      'SELECT so.id FROM school_orders so LEFT JOIN top_up_orders t ON t.order_id = so.id WHERE so.school_id = ? AND so.student_id = ? AND so.academic_year_id = ? AND so.is_archived = 0 AND t.order_id IS NULL LIMIT 1',
      [schoolId, student.id, student.academic_year_id]
    );
    if (!order) {
      const ordNum = generateCode('ORD');
      const [ordIns] = await conn.execute(
        `INSERT INTO school_orders (order_number, school_id, academic_year_id, student_id, order_date, expected_delivery_date, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?, 'Student product order', ?)`,
        [ordNum, schoolId, student.academic_year_id, student.id, todayDate(), expectedDelivery, session.user.id]
      );
      order = { id: ordIns.insertId };
    }

    const [[existingItem]] = await conn.execute(
      'SELECT id, is_cancelled FROM order_items WHERE order_id = ? AND product_id = ? LIMIT 1',
      [order.id, prod.id]
    );

    const finalMeasDate = measDate || (measStatus === 'Completed' ? todayDate() : null);
    let orderItemId;

    if (existingItem && Number(existingItem.is_cancelled) === 0) {
      throw Object.assign(
        new Error(`${student.student_name} already has "${prod.product_name}". Edit that product row instead.`),
        { statusCode: 409 }
      );
    } else if (existingItem && Number(existingItem.is_cancelled) === 1) {
      orderItemId = existingItem.id;
      await conn.execute('UPDATE order_items SET quantity = ?, is_cancelled = 0 WHERE id = ?', [quantity, orderItemId]);
      await conn.execute('UPDATE measurements SET status = ?, measurement_date = ?, recorded_by = ? WHERE order_item_id = ?', [
        measStatus,
        finalMeasDate,
        session.user.id,
        orderItemId,
      ]);
      await conn.execute(
        'UPDATE deliveries SET status = ?, expected_delivery_date = ?, actual_delivery_date = ?, updated_by = ? WHERE order_item_id = ?',
        [delivStatus, expectedDelivery, actualDelivery, session.user.id, orderItemId]
      );
    } else {
      const [oiIns] = await conn.execute(
        'INSERT INTO order_items (order_id, product_id, quantity, unit_price, is_cancelled) VALUES (?, ?, ?, ?, 0)',
        [order.id, prod.id, quantity, prod.unit_price]
      );
      orderItemId = oiIns.insertId;
      await conn.execute(
        'INSERT INTO measurements (order_item_id, status, measurement_date, recorded_by) VALUES (?, ?, ?, ?)',
        [orderItemId, measStatus, finalMeasDate, session.user.id]
      );
      await conn.execute(
        'INSERT INTO deliveries (order_item_id, status, expected_delivery_date, actual_delivery_date, updated_by) VALUES (?, ?, ?, ?, ?)',
        [orderItemId, delivStatus, expectedDelivery, actualDelivery, session.user.id]
      );
    }

    return { order_item_id: orderItemId, product_name: prod.product_name };
  });

  await logActivity(
    req,
    session.user,
    'KAM_ADD_STUDENT_PRODUCT',
    'order_item',
    created.order_item_id,
    `Added "${created.product_name}" (qty ${quantity}) to ${student.student_name}`,
    schoolId
  );

  sendJson(res, 201, { ok: true, ...created });
}

async function editProductItemByKam(req, res, schoolId, orderItemId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['kam'])) return;
  if (!(await ensureUserActive(session, res))) return;

  const perms = await getKamSchoolPermissions(session.user.id, schoolId);
  if (!perms || !perms.can_edit_products) {
    return sendError(res, 403, 'Permission denied: Edit Products is not granted for this school.');
  }

  const b = await readJsonBody(req);
  const newProductName = String(b.product_name || '').trim();
  const newQty = Math.min(50, Math.max(1, Number(b.quantity || 1)));
  if (!newProductName) return sendError(res, 400, 'Product name is required.');

  const existing = await db.queryOne(
    `SELECT oi.id, oi.order_id, oi.product_id, so.school_id, p.product_name AS old_name
     FROM order_items oi
     INNER JOIN school_orders so ON so.id = oi.order_id
     INNER JOIN products p ON p.id = oi.product_id
     WHERE oi.id = ? AND so.school_id = ? AND oi.is_cancelled = 0 AND NOT EXISTS (SELECT 1 FROM top_up_orders t WHERE t.order_id = so.id) LIMIT 1`,
    [orderItemId, schoolId]
  );
  if (!existing) return sendError(res, 404, 'Product order item not found in this school.');

  await db.withTransaction(async (conn) => {
    let [[prod]] = await conn.execute('SELECT id, unit_price FROM products WHERE LOWER(product_name) = LOWER(?) LIMIT 1', [
      newProductName,
    ]);
    if (!prod) {
      const code = generateCode('PRD');
      const [pIns] = await conn.execute(
        `INSERT INTO products (product_code, product_name, category, description, unit_price, is_active)
         VALUES (?, ?, 'Uniform', 'Added dynamically by KAM', 0.00, 1)`,
        [code, newProductName]
      );
      prod = { id: pIns.insertId, unit_price: 0.0 };
    }
    await conn.execute('INSERT IGNORE INTO school_products (school_id, product_id) VALUES (?, ?)', [schoolId, prod.id]);

    if (Number(prod.id) !== Number(existing.product_id)) {
      const [[dup]] = await conn.execute(
        'SELECT id FROM order_items WHERE order_id = ? AND product_id = ? AND id <> ? LIMIT 1',
        [existing.order_id, prod.id, orderItemId]
      );
      if (dup) {
        throw Object.assign(new Error(`This student already has "${newProductName}" in this order.`), { statusCode: 409 });
      }
    }

    await conn.execute('UPDATE order_items SET product_id = ?, quantity = ? WHERE id = ?', [prod.id, newQty, orderItemId]);
  });

  await logActivity(
    req,
    session.user,
    'KAM_EDIT_PRODUCT',
    'order_item',
    orderItemId,
    `Edited product: ${existing.old_name} -> ${newProductName} (qty ${newQty})`,
    schoolId
  );

  sendJson(res, 200, { ok: true });
}

async function removeOrCancelProductItemByKam(req, res, schoolId, orderItemId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['kam'])) return;
  if (!(await ensureUserActive(session, res))) return;

  const perms = await getKamSchoolPermissions(session.user.id, schoolId);
  if (!perms || !perms.can_delete_products) {
    return sendError(res, 403, 'Permission denied: Remove or Cancel Products is not granted for this school.');
  }

  const row = await db.queryOne(
    `SELECT oi.id, so.school_id, st.student_name, p.product_name,
            d.status AS delivery_status, d.actual_delivery_date,
            (SELECT COUNT(*) FROM issues i WHERE i.order_item_id = oi.id) AS issue_count
     FROM order_items oi
     INNER JOIN school_orders so ON so.id = oi.order_id
     INNER JOIN students st ON st.id = so.student_id
     INNER JOIN products p ON p.id = oi.product_id
     INNER JOIN deliveries d ON d.order_item_id = oi.id
     WHERE oi.id = ? AND so.school_id = ? AND oi.is_cancelled = 0 AND NOT EXISTS (SELECT 1 FROM top_up_orders t WHERE t.order_id = so.id) LIMIT 1`,
    [orderItemId, schoolId]
  );
  if (!row) return sendError(res, 404, 'Product order item not found in this school.');

  const hasHistory =
    Number(row.issue_count) > 0 || row.delivery_status !== 'Pending' || Boolean(row.actual_delivery_date);

  if (hasHistory) {
    await db.query('UPDATE order_items SET is_cancelled = 1 WHERE id = ?', [orderItemId]);
    await logActivity(
      req,
      session.user,
      'KAM_CANCEL_PRODUCT',
      'order_item',
      orderItemId,
      `Cancelled/archived "${row.product_name}" for ${row.student_name} (history preserved)`,
      schoolId
    );
    return sendJson(res, 200, {
      ok: true,
      mode: 'archived',
      message: `"${row.product_name}" safely cancelled/archived. Delivery and issue history preserved.`,
    });
  }

  await db.withTransaction(async (conn) => {
    await conn.execute('DELETE FROM deliveries WHERE order_item_id = ?', [orderItemId]);
    await conn.execute('DELETE FROM measurements WHERE order_item_id = ?', [orderItemId]);
    await conn.execute('DELETE FROM order_items WHERE id = ?', [orderItemId]);
  });

  await logActivity(
    req,
    session.user,
    'KAM_DELETE_PRODUCT',
    'order_item',
    orderItemId,
    `Removed pending product "${row.product_name}" for ${row.student_name}`,
    schoolId
  );

  sendJson(res, 200, { ok: true, mode: 'deleted', message: `"${row.product_name}" removed.` });
}

module.exports = {
  listAssignedSchools,
  getAssignedSchoolDetail,
  createClassByKam,
  editClassByKam,
  listSectionsByKam,
  createSectionByKam,
  editSectionByKam,
  listSectionStudentsByKam,
  addStudentManuallyByKam,
  downloadSectionStudentTemplate,
  previewSectionStudentExcel,
  commitSectionStudentExcel,
  getStudentProfileByKam,
  addProductToStudentByKam,
  editProductItemByKam,
  removeOrCancelProductItemByKam,
};
