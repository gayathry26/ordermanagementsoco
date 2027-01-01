'use strict';

const { pipeline } = require('node:stream/promises');
const config = require('../config');
const attachments = require('../attachments');
const db = require('../db');
const {
  authenticateRequest,
  requireRoles,
  ensureUserActive,
  canAccessSchool,
  schoolScopeSql,
  getKamPermittedSchoolIds,
  getKamSchoolPermissions,
} = require('../rbac');
const { generateCode, parseMultipartFormData } = require('../security');
const { readJsonBody, sendJson, sendError, todayDate, logActivity } = require('../httpUtils');

async function listIssues(req, res, urlObj) {
  const session = await authenticateRequest(req, res, false);
  if (!session) return;
  if (!(await ensureUserActive(session, res))) return;

  let where = [];
  let params = [];
  let kamUpdatePermMap = {};

  if (session.user.role === 'kam') {
    const viewSchoolIds = await getKamPermittedSchoolIds(session.user.id, 'can_view_issues');
    if (viewSchoolIds.length === 0) {
      return sendJson(res, 200, { ok: true, issues: [], assignees: [], kam_update_map: {} });
    }
    const updateSchoolIds = await getKamPermittedSchoolIds(session.user.id, 'can_update_issue_status');
    for (const sid of updateSchoolIds) kamUpdatePermMap[sid] = true;
    where.push(`i.school_id IN (${viewSchoolIds.map(() => '?').join(',')})`);
    params.push(...viewSchoolIds);
  } else {
    const scope = await schoolScopeSql(session.user, 'i.school_id');
    where.push(scope.clause);
    params.push(...scope.params);
  }

  const schoolId = Number(urlObj.searchParams.get('school_id') || 0);
  if (schoolId > 0) {
    if (!(await canAccessSchool(session.user, schoolId))) {
      return sendError(res, 403, 'Access denied for this school.');
    }
    where.push('i.school_id = ?');
    params.push(schoolId);
  }
  const status = (urlObj.searchParams.get('status') || '').trim();
  if (status) {
    where.push('i.status = ?');
    params.push(status);
  }
  const category = (urlObj.searchParams.get('category') || '').trim();
  if (category) {
    where.push('i.category = ?');
    params.push(category);
  }

  const issues = await db.query(
    `SELECT i.*, s.school_name, st.student_name, st.admission_no, c.class_name, sec.section_name,
            p.product_name, d.actual_delivery_date,
            DATEDIFF(i.reported_date, d.actual_delivery_date) BETWEEN 0 AND ${config.alterationGoodDays} AS reported_good,
            DATE_ADD(i.reported_date, INTERVAL ${config.alterationResolutionDays} DAY) AS resolution_due_date,
            DATEDIFF(DATE(i.resolved_at), i.reported_date) AS resolution_days,
            i.resolved_at IS NULL AND UTC_DATE() > DATE_ADD(i.reported_date, INTERVAL ${config.alterationResolutionDays} DAY) AS resolution_overdue,
            rep.full_name AS reported_by_name, asg.full_name AS assigned_to_name
     FROM issues i
     INNER JOIN schools s ON s.id = i.school_id
     INNER JOIN students st ON st.id = i.student_id
     INNER JOIN classes c ON c.id = st.class_id
     INNER JOIN sections sec ON sec.id = st.section_id
     INNER JOIN products p ON p.id = i.product_id
     INNER JOIN deliveries d ON d.id = i.delivery_id
     INNER JOIN users rep ON rep.id = i.reported_by
     LEFT JOIN users asg ON asg.id = i.assigned_to
     WHERE ${where.join(' AND ')}
     ORDER BY FIELD(i.status, 'Open','Under Review','In Progress','Resolved','Closed'), i.created_at DESC`,
    params
  );

  // Attach issue history for each ticket
  const issueIds = issues.map((i) => i.id);
  const historyMap = {};
  if (issueIds.length > 0) {
    const placeholders = issueIds.map(() => '?').join(',');
    const histRows = await db.query(
      `SELECT ih.*, u.full_name
       FROM issue_history ih
       INNER JOIN users u ON u.id = ih.changed_by
       WHERE ih.issue_id IN (${placeholders})
       ORDER BY ih.created_at DESC`,
      issueIds
    );
    for (const h of histRows) {
      if (!historyMap[h.issue_id]) historyMap[h.issue_id] = [];
      historyMap[h.issue_id].push(h);
    }
  }

  let assignees = [];
  if (session.user.role === 'admin') {
    assignees = await db.query(
      `SELECT u.id, u.full_name, r.name AS role_name
       FROM users u INNER JOIN roles r ON r.id = u.role_id
       WHERE r.slug IN ('admin','kam') AND u.is_active = 1
       ORDER BY u.full_name ASC`
    );
  }

  sendJson(res, 200, {
    ok: true,
    issues: issues.map((i) => ({
      ...i,
      can_update_status: session.user.role === 'admin' || Boolean(kamUpdatePermMap[Number(i.school_id)]),
      history: historyMap[i.id] || [],
    })),
    assignees,
  });
}

/**
 * Returns delivered order items within the alteration reporting window.
 */
async function listEligibleDeliveredItems(req, res) {
  const session = await authenticateRequest(req, res, false);
  if (!session) return;

  if (!(await ensureUserActive(session, res))) return;
  let scope;
  if (session.user.role === 'kam') {
    const ids = await getKamPermittedSchoolIds(session.user.id, 'can_view_issues');
    if (!ids.length) return sendJson(res, 200, { ok: true, items: [] });
    scope = { clause: `so.school_id IN (${ids.map(() => '?').join(',')})`, params: ids };
  } else {
    scope = await schoolScopeSql(session.user, 'so.school_id');
  }
  const today = todayDate();
  const items = await db.query(
    `SELECT oi.id AS order_item_id, so.school_id, s.school_name,
            st.student_name, st.admission_no, c.class_name, sec.section_name,
            p.product_name, d.actual_delivery_date,
            DATE_ADD(d.actual_delivery_date, INTERVAL ${config.alterationWindowDays} DAY) AS alteration_deadline
     FROM order_items oi
     INNER JOIN school_orders so ON so.id = oi.order_id
     INNER JOIN schools s ON s.id = so.school_id
     INNER JOIN students st ON st.id = so.student_id
     INNER JOIN classes c ON c.id = st.class_id
     INNER JOIN sections sec ON sec.id = st.section_id
     INNER JOIN products p ON p.id = oi.product_id
     INNER JOIN deliveries d ON d.order_item_id = oi.id
     WHERE ${scope.clause} AND d.status = 'Delivered' AND so.is_archived = 0 AND oi.is_cancelled = 0
       AND d.actual_delivery_date BETWEEN DATE_SUB(?, INTERVAL ${config.alterationWindowDays} DAY) AND ?
     ORDER BY d.actual_delivery_date DESC, st.student_name ASC`,
    [...scope.params, today, today]
  );

  sendJson(res, 200, { ok: true, items });
}

/**
 * Raise a Post-Delivery Issue (supports multipart/form-data with optional image OR JSON).
 * Requests must be filed within the alteration window for that delivery.
 */
async function createIssue(req, res) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['principal', 'kam', 'admin', 'coordinator'])) return;

  if (!(await ensureUserActive(session, res))) return;

  const contentType = req.headers['content-type'] || '';
  let fields = {};
  let attachmentFile = null;

  if (contentType.includes('multipart/form-data')) {
    const parsed = await parseMultipartFormData(req);
    fields = parsed.fields;
    attachmentFile = parsed.files.attachment || null;
  } else {
    fields = await readJsonBody(req);
  }

  const orderItemId = Number(fields.order_item_id || 0);
  const category = String(fields.category || '').trim();
  const description = String(fields.description || '').trim();
  const reportedDate = todayDate();

  if (orderItemId <= 0 || !config.enums.issueCategories.includes(category) || !description) {
    return sendError(res, 400, 'Delivered product, valid issue category, and description are required.');
  }

  const item = await db.queryOne(
    `SELECT oi.id AS order_item_id, oi.product_id, so.school_id, so.student_id,
            d.id AS delivery_id, d.status AS delivery_status,
            DATEDIFF(?, d.actual_delivery_date) AS days_since_delivery,
            st.student_name, p.product_name
     FROM order_items oi
     INNER JOIN school_orders so ON so.id = oi.order_id
     INNER JOIN deliveries d ON d.order_item_id = oi.id
     INNER JOIN students st ON st.id = so.student_id
     INNER JOIN products p ON p.id = oi.product_id
     WHERE oi.id = ? AND oi.is_cancelled = 0 AND so.is_archived = 0 LIMIT 1`,
    [reportedDate, orderItemId]
  );

  if (!item) return sendError(res, 404, 'Order product not found.');
  if (!(await canAccessSchool(session.user, item.school_id))) {
    return sendError(res, 403, 'Access denied for this school.');
  }
  if (session.user.role === 'kam' && !(await getKamSchoolPermissions(session.user.id, item.school_id))?.can_view_issues) {
    return sendError(res, 403, 'Issue access is not granted for this school.');
  }

  // Enforce Post-Delivery Lock on Backend
  if (item.delivery_status !== 'Delivered') {
    return sendError(
      res,
      400,
      `Issue reporting is locked for ${item.product_name} because its delivery status is '${item.delivery_status}'. Issues can only be raised after delivery.`
    );
  }

  let daysSinceDelivery = item.days_since_delivery;
  if (!Number.isInteger(daysSinceDelivery) || daysSinceDelivery < 0) {
    return sendError(res, 400, 'A valid actual delivery date is required to report an alteration.');
  }
  if (daysSinceDelivery > config.alterationWindowDays) {
    return sendError(res, 409, 'The ' + config.alterationWindowDays + '-day alteration window has ended.');
  }

  const attachmentPath = await attachments.save(attachmentFile);
  const issueCode = generateCode('ISS');
  let issueId;
  try {
    issueId = await db.withTransaction(async (conn) => {
      const [[currentDelivery]] = await conn.execute(`SELECT d.status, DATEDIFF(?, d.actual_delivery_date) AS days
        FROM deliveries d JOIN order_items oi ON oi.id = d.order_item_id
        JOIN school_orders so ON so.id = oi.order_id
        WHERE d.id = ? AND oi.is_cancelled = 0 AND so.is_archived = 0 FOR UPDATE`, [reportedDate, item.delivery_id]);
      if (!currentDelivery || currentDelivery.status !== 'Delivered' || currentDelivery.days == null ||
          currentDelivery.days < 0 || currentDelivery.days > config.alterationWindowDays) {
        throw Object.assign(new Error('The delivery is no longer eligible for an alteration.'), { statusCode: 409 });
      }
      daysSinceDelivery = Number(currentDelivery.days);
      const [[active]] = await conn.execute(`SELECT issue_code FROM issues WHERE order_item_id = ? AND category = ?
        AND status IN ('Open','Under Review','In Progress') LIMIT 1 FOR UPDATE`, [orderItemId, category]);
      if (active) throw Object.assign(new Error('An active issue already exists: ' + active.issue_code), { statusCode: 409 });
    const [insRes] = await conn.execute(
      `INSERT INTO issues
       (issue_code, order_item_id, delivery_id, school_id, student_id, product_id, category, description, attachment_path, status, reported_by, reported_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Open', ?, ?)`,
      [
        issueCode,
        orderItemId,
        item.delivery_id,
        item.school_id,
        item.student_id,
        item.product_id,
        category,
        description,
        attachmentPath,
        session.user.id,
        reportedDate,
      ]
    );
    const newIssueId = insRes.insertId;

    await conn.execute(
      `INSERT INTO issue_history (issue_id, old_status, new_status, changed_by, remarks)
       VALUES (?, NULL, 'Open', ?, ?)`,
      [newIssueId, session.user.id, `Issue reported: ${category}`]
    );

      return newIssueId;
    });
  } catch (err) {
    // A lost commit acknowledgment can leave the issue committed. Check before deleting its photo.
    if (attachmentPath) {
      try {
        const saved = await db.queryOne('SELECT id FROM issues WHERE issue_code = ? AND attachment_path = ?', [issueCode, attachmentPath]);
        if (!saved) await attachments.remove(attachmentPath);
      } catch (cleanupError) { console.warn('Issue attachment cleanup deferred:', cleanupError.code || 'storage unavailable'); }
    }
    throw err;
  }

  await logActivity(
    req,
    session.user,
    'RAISE_ISSUE',
    'issue',
    issueId,
    `Raised ${issueCode} (${category}) for ${item.student_name} - ${item.product_name}`,
    item.school_id
  );

  sendJson(res, 201, { ok: true, issue_id: issueId, issue_code: issueCode, reported_good: daysSinceDelivery <= config.alterationGoodDays });
}

async function updateIssue(req, res, issueId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['admin', 'kam'])) return;
  if (!(await ensureUserActive(session, res))) return;

  const b = await readJsonBody(req);
  const newStatus = String(b.status || '').trim();
  const assignedTo = Number(b.assigned_to || 0);
  const remarks = String(b.resolution_remarks || '').trim();

  if (!config.enums.issueStatuses.includes(newStatus)) {
    return sendError(res, 400, 'Invalid issue status.');
  }

  const cur = await db.queryOne('SELECT id, issue_code, school_id, status, assigned_to FROM issues WHERE id = ? LIMIT 1', [issueId]);
  if (!cur) return sendError(res, 404, 'Issue not found.');

  if (session.user.role === 'kam') {
    const perms = await getKamSchoolPermissions(session.user.id, cur.school_id);
    if (!perms || !perms.can_update_issue_status) {
      return sendError(res, 403, 'Permission denied: Update Issue Status is not granted for this school.');
    }
  }

  const isResolved = newStatus === 'Resolved' || newStatus === 'Closed';
  const nextAssigned = session.user.role === 'admin' ? (assignedTo > 0 ? assignedTo : null) : cur.assigned_to;

  await db.withTransaction(async (conn) => {
    await conn.execute(
      `UPDATE issues
       SET status = ?, assigned_to = ?, resolution_remarks = COALESCE(?, resolution_remarks),
           resolved_at = CASE WHEN ? = 1 THEN COALESCE(resolved_at, UTC_TIMESTAMP()) ELSE NULL END
       WHERE id = ?`,
      [newStatus, nextAssigned, remarks || null, isResolved ? 1 : 0, issueId]
    );
    await conn.execute(
      `INSERT INTO issue_history (issue_id, old_status, new_status, changed_by, remarks)
       VALUES (?, ?, ?, ?, ?)`,
      [issueId, cur.status, newStatus, session.user.id, remarks || `Status updated by ${session.user.role_name}`]
    );
  });

  await logActivity(
    req,
    session.user,
    'UPDATE_ISSUE',
    'issue',
    issueId,
    `${cur.issue_code}: ${cur.status} -> ${newStatus}`,
    cur.school_id
  );

  sendJson(res, 200, { ok: true });
}

async function serveAttachment(req, res, pathname) {
  const session = await authenticateRequest(req, res, false);
  if (!session) return;
  const name = attachments.getAttachmentName(pathname);
  if (!name) return sendError(res, 404, 'Attachment not found.');
  const issue = await db.queryOne('SELECT school_id FROM issues WHERE attachment_path = ? LIMIT 1', [pathname]);
  if (!issue || !(await canAccessSchool(session.user, issue.school_id)) ||
    (session.user.role === 'kam' && !(await getKamSchoolPermissions(session.user.id, issue.school_id))?.can_view_issues)) {
    return sendError(res, 404, 'Attachment not found.');
  }
  let file;
  try { file = await attachments.open(name); }
  catch (err) {
    if (err.code === 'ENOENT' || Number(err.code) === 404) return sendError(res, 404, 'Attachment not found.');
    throw err;
  }
  res.writeHead(200, {
    'Content-Type': file.contentType,
    'Content-Length': file.size,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') return res.end();
  await pipeline(file.stream(), res);
}

module.exports = {
  serveAttachment,
  listIssues,
  listEligibleDeliveredItems,
  createIssue,
  updateIssue,
};
