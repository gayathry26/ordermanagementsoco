'use strict';

const db = require('../db');
const { authenticateRequest, canAccessSchool, schoolScopeSql } = require('../rbac');
const { sendError, cleanDate, escapeHtml, csvCell, logActivity } = require('../httpUtils');

async function buildReport(user, type, qs) {
  const schoolId = Number(qs.get('school_id') || 0);
  if (schoolId > 0 && !(await canAccessSchool(user, schoolId))) {
    throw Object.assign(new Error('Access denied for requested school.'), { statusCode: 403 });
  }

  const yearId = Number(qs.get('academic_year_id') || 0);
  const className = (qs.get('class_name') || '').trim();
  const sectionName = (qs.get('section_name') || '').trim();
  const productId = Number(qs.get('product_id') || 0);
  const dateFrom = cleanDate(qs.get('date_from'));
  const dateTo = cleanDate(qs.get('date_to'));

  if (type === 'student') {
    const scope = await schoolScopeSql(user, 'st.school_id');
    const where = [scope.clause];
    const params = [...scope.params];
    if (schoolId > 0) { where.push('st.school_id = ?'); params.push(schoolId); }
    if (yearId > 0) { where.push('st.academic_year_id = ?'); params.push(yearId); }
    if (className) { where.push('c.class_name = ?'); params.push(className); }
    if (sectionName) { where.push('sec.section_name = ?'); params.push(sectionName); }

    const rows = await db.query(
      `SELECT s.school_name, ay.year_label, c.class_name, sec.section_name,
              st.admission_no, st.student_name, COALESCE(st.parent_phone, '') AS parent_phone
       FROM students st
       INNER JOIN schools s ON s.id = st.school_id
       INNER JOIN academic_years ay ON ay.id = st.academic_year_id
       INNER JOIN classes c ON c.id = st.class_id
       INNER JOIN sections sec ON sec.id = st.section_id
       WHERE ${where.join(' AND ')}
       ORDER BY s.school_name, c.sort_order, c.class_name, sec.section_name, st.student_name`,
      params
    );
    return {
      title: 'Student Report',
      headers: ['School', 'Academic Year', 'Class', 'Section', 'Admission No', 'Student Name', 'Parent Phone'],
      rows: rows.map((r) => [r.school_name, r.year_label, r.class_name, r.section_name, r.admission_no, r.student_name, r.parent_phone]),
    };
  }

  if (type === 'measurement') {
    const scope = await schoolScopeSql(user, 'so.school_id');
    const where = [scope.clause, 'so.is_archived = 0'];
    const params = [...scope.params];
    if (schoolId > 0) { where.push('so.school_id = ?'); params.push(schoolId); }
    if (yearId > 0) { where.push('so.academic_year_id = ?'); params.push(yearId); }
    if (className) { where.push('c.class_name = ?'); params.push(className); }
    if (sectionName) { where.push('sec.section_name = ?'); params.push(sectionName); }
    if (productId > 0) { where.push('oi.product_id = ?'); params.push(productId); }
    if (dateFrom) { where.push('so.order_date >= ?'); params.push(dateFrom); }
    if (dateTo) { where.push('so.order_date <= ?'); params.push(dateTo); }

    const rows = await db.query(
      `SELECT s.school_name, st.admission_no, st.student_name, c.class_name, sec.section_name,
              p.product_name, m.status, COALESCE(m.measurement_date, '') AS measurement_date, COALESCE(m.size_details, '') AS size_details
       FROM measurements m
       INNER JOIN order_items oi ON oi.id = m.order_item_id
       INNER JOIN school_orders so ON so.id = oi.order_id
       INNER JOIN schools s ON s.id = so.school_id
       INNER JOIN students st ON st.id = so.student_id
       INNER JOIN classes c ON c.id = st.class_id
       INNER JOIN sections sec ON sec.id = st.section_id
       INNER JOIN products p ON p.id = oi.product_id
       WHERE ${where.join(' AND ')}
       ORDER BY s.school_name, c.sort_order, st.student_name, p.product_name`,
      params
    );
    return {
      title: 'Measurement Report',
      headers: ['School', 'Student ID', 'Student Name', 'Class', 'Section', 'Product', 'Measurement Status', 'Measurement Date', 'Size Details'],
      rows: rows.map((r) => [r.school_name, r.admission_no, r.student_name, r.class_name, r.section_name, r.product_name, r.status, r.measurement_date, r.size_details]),
    };
  }

  if (type === 'product') {
    const scope = await schoolScopeSql(user, 'so.school_id');
    const where = [scope.clause, 'so.is_archived = 0'];
    const params = [...scope.params];
    if (schoolId > 0) { where.push('so.school_id = ?'); params.push(schoolId); }
    if (yearId > 0) { where.push('so.academic_year_id = ?'); params.push(yearId); }
    if (className) { where.push('c.class_name = ?'); params.push(className); }
    if (sectionName) { where.push('sec.section_name = ?'); params.push(sectionName); }
    if (productId > 0) { where.push('oi.product_id = ?'); params.push(productId); }
    if (dateFrom) { where.push('so.order_date >= ?'); params.push(dateFrom); }
    if (dateTo) { where.push('so.order_date <= ?'); params.push(dateTo); }

    const rows = await db.query(
      `SELECT so.order_number, s.school_name, st.student_name, CONCAT(c.class_name, '-', sec.section_name) AS class_sec,
              p.product_name, oi.quantity, so.order_date,
              COALESCE(d.expected_delivery_date, '') AS expected_date,
              COALESCE(d.actual_delivery_date, '') AS actual_date, d.status
       FROM order_items oi
       INNER JOIN school_orders so ON so.id = oi.order_id
       INNER JOIN schools s ON s.id = so.school_id
       INNER JOIN students st ON st.id = so.student_id
       INNER JOIN classes c ON c.id = st.class_id
       INNER JOIN sections sec ON sec.id = st.section_id
       INNER JOIN products p ON p.id = oi.product_id
       INNER JOIN deliveries d ON d.order_item_id = oi.id
       WHERE ${where.join(' AND ')}
       ORDER BY s.school_name, so.order_date DESC, st.student_name`,
      params
    );
    return {
      title: 'Product & Delivery Report',
      headers: ['Order #', 'School', 'Student', 'Class-Sec', 'Product', 'Qty', 'Order Date', 'Expected Delivery', 'Actual Delivery', 'Delivery Status'],
      rows: rows.map((r) => [r.order_number, r.school_name, r.student_name, r.class_sec, r.product_name, r.quantity, r.order_date, r.expected_date, r.actual_date, r.status]),
    };
  }

  if (type === 'issue') {
    const scope = await schoolScopeSql(user, 'i.school_id');
    const where = [scope.clause];
    const params = [...scope.params];
    if (schoolId > 0) { where.push('i.school_id = ?'); params.push(schoolId); }
    if (className) { where.push('c.class_name = ?'); params.push(className); }
    if (sectionName) { where.push('sec.section_name = ?'); params.push(sectionName); }
    if (productId > 0) { where.push('i.product_id = ?'); params.push(productId); }
    if (dateFrom) { where.push('i.reported_date >= ?'); params.push(dateFrom); }
    if (dateTo) { where.push('i.reported_date <= ?'); params.push(dateTo); }

    const rows = await db.query(
      `SELECT i.issue_code, s.school_name, st.student_name, CONCAT(c.class_name, '-', sec.section_name) AS class_sec,
              p.product_name, i.category, i.reported_date, i.status,
              COALESCE(asg.full_name, 'Unassigned') AS assigned_to,
              COALESCE(i.resolution_remarks, '') AS resolution_remarks
       FROM issues i
       INNER JOIN schools s ON s.id = i.school_id
       INNER JOIN students st ON st.id = i.student_id
       INNER JOIN classes c ON c.id = st.class_id
       INNER JOIN sections sec ON sec.id = st.section_id
       INNER JOIN products p ON p.id = i.product_id
       LEFT JOIN users asg ON asg.id = i.assigned_to
       WHERE ${where.join(' AND ')}
       ORDER BY i.reported_date DESC, i.id DESC`,
      params
    );
    return {
      title: 'Post-Delivery Issue Report',
      headers: ['Issue Code', 'School', 'Student', 'Class-Sec', 'Product', 'Category', 'Reported Date', 'Status', 'Assigned To', 'Resolution Remarks'],
      rows: rows.map((r) => [r.issue_code, r.school_name, r.student_name, r.class_sec, r.product_name, r.category, r.reported_date, r.status, r.assigned_to, r.resolution_remarks]),
    };
  }

  // Overall School Summary Report
  const scope = await schoolScopeSql(user, 's.id');
  const where = [scope.clause];
  const params = [...scope.params];
  if (schoolId > 0) { where.push('s.id = ?'); params.push(schoolId); }

  const rows = await db.query(
    `SELECT s.school_code, s.school_name, s.contact_person,
            (SELECT COUNT(*) FROM students st LEFT JOIN student_withdrawals sw ON sw.student_id = st.id WHERE st.school_id = s.id AND sw.student_id IS NULL) AS students_cnt,
            (SELECT COUNT(*) FROM school_orders so WHERE so.school_id = s.id AND so.is_archived = 0) AS orders_cnt,
            (SELECT COUNT(*) FROM measurements m INNER JOIN order_items oi ON oi.id = m.order_item_id INNER JOIN school_orders so ON so.id = oi.order_id WHERE so.school_id = s.id AND so.is_archived = 0 AND m.status = 'Completed') AS meas_done,
            (SELECT COUNT(*) FROM measurements m INNER JOIN order_items oi ON oi.id = m.order_item_id INNER JOIN school_orders so ON so.id = oi.order_id WHERE so.school_id = s.id AND so.is_archived = 0 AND m.status = 'Pending') AS meas_pending,
            (SELECT COUNT(*) FROM deliveries d INNER JOIN order_items oi ON oi.id = d.order_item_id INNER JOIN school_orders so ON so.id = oi.order_id WHERE so.school_id = s.id AND so.is_archived = 0 AND d.status = 'Delivered') AS deliv_done,
            (SELECT COUNT(*) FROM deliveries d INNER JOIN order_items oi ON oi.id = d.order_item_id INNER JOIN school_orders so ON so.id = oi.order_id WHERE so.school_id = s.id AND so.is_archived = 0 AND d.status <> 'Delivered') AS deliv_pending,
            (SELECT COUNT(*) FROM issues i WHERE i.school_id = s.id) AS total_issues,
            (SELECT COUNT(*) FROM issues i WHERE i.school_id = s.id AND i.status IN ('Open','Under Review','In Progress')) AS open_issues
     FROM schools s
     WHERE ${where.join(' AND ')}
     ORDER BY s.school_name ASC`,
    params
  );

  return {
    title: 'Overall School Summary Report',
    headers: ['School Code', 'School Name', 'Contact Person', 'Students', 'Orders', 'Meas. Completed', 'Meas. Pending', 'Products Delivered', 'Products Pending', 'Total Issues', 'Open Issues'],
    rows: rows.map((r) => [
      r.school_code, r.school_name, r.contact_person, r.students_cnt, r.orders_cnt,
      r.meas_done, r.meas_pending, r.deliv_done, r.deliv_pending, r.total_issues, r.open_issues,
    ]),
  };
}

async function exportReport(req, res, urlObj) {
  const session = await authenticateRequest(req, res, false);
  if (!session) return;
  if (!['admin', 'principal'].includes(session.user.role)) {
    return sendError(res, 403, 'Access denied. Reports Management is not available for your role.');
  }

  const allowedTypes = ['student', 'measurement', 'product', 'issue', 'overall'];
  const rawType = (urlObj.searchParams.get('type') || 'overall').trim();
  const type = allowedTypes.includes(rawType) ? rawType : 'overall';
  const format = (urlObj.searchParams.get('format') || 'csv').trim().toLowerCase();

  let report;
  try {
    report = await buildReport(session.user, type, urlObj.searchParams);
  } catch (err) {
    return sendError(res, err.statusCode || 400, err.message);
  }

  if (format === 'html' || format === 'pdf') {
    await logActivity(req, session.user, 'EXPORT_PDF_VIEW', 'report', null, `Opened printable ${report.title}`, session.user.school_id);
    const thead = report.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
    const tbody = report.rows.length
      ? report.rows.map((row) => `<tr>${row.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('')
      : `<tr><td colspan="${report.headers.length}" style="text-align:center;color:#666;padding:24px;">No records found for selected filters.</td></tr>`;

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${escapeHtml(report.title)} — SoCo Portal</title>
<link rel="stylesheet" href="/css/style.css">
<style>
body { background:#fff; padding:24px; }
.pdf-header { display:flex; justify-content:space-between; align-items:center; border-bottom:2px solid #111; padding-bottom:12px; margin-bottom:18px; }
.pdf-meta { text-align:right; font-size:12px; color:#555; }
@media print { .no-print { display:none !important; } body { padding:0; } }
</style>
</head>
<body>
  <div class="no-print" style="margin-bottom:16px;display:flex;gap:10px;">
    <button type="button" onclick="window.print()" class="btn btn-primary">Print / Save as PDF</button>
    <button type="button" onclick="window.close()" class="btn btn-outline">Close</button>
  </div>
  <div class="pdf-header">
    <div>
      <img src="/images/soco-logo.svg" alt="SoCo Logo" style="max-width:160px;">
      <h1 style="margin:8px 0 0;font-size:19px;">${escapeHtml(report.title)}</h1>
    </div>
    <div class="pdf-meta">
      <div><strong>Generated By:</strong> ${escapeHtml(session.user.full_name)} (${escapeHtml(session.user.role_name)})</div>
      <div><strong>Generated On:</strong> ${escapeHtml(new Date().toLocaleString())}</div>
      <div><strong>Total Records:</strong> ${report.rows.length}</div>
    </div>
  </div>
  <table class="data-table">
    <thead><tr>${thead}</tr></thead>
    <tbody>${tbody}</tbody>
  </table>
</body>
</html>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' });
    res.end(html);
    return;
  }

  await logActivity(req, session.user, 'EXPORT_CSV', 'report', null, `Downloaded CSV ${report.title}`, session.user.school_id);
  const lines = [
    report.headers.map(csvCell).join(','),
    ...report.rows.map((r) => r.map(csvCell).join(',')),
  ];
  const csvBody = '\uFEFF' + lines.join('\r\n');
  const filename = `soco_${type}_report_${Date.now()}.csv`;

  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-store',
  });
  res.end(csvBody);
}

module.exports = { exportReport };
