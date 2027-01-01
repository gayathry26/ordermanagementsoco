'use strict';

const config = require('../config');
const db = require('../db');
const { authenticateRequest, requireRoles, ensureUserActive, getKamSchoolPermissions } = require('../rbac');
const { readJsonBody, sendJson, sendError, cleanDate, todayDate, logActivity } = require('../httpUtils');
const { fetchOrderItems } = require('./orders');

async function listMeasurements(req, res, urlObj) {
  const session = await authenticateRequest(req, res, false);
  if (!session || !requireRoles(session, res, ['admin', 'principal', 'coordinator'])) return;

  const items = await fetchOrderItems(session.user, urlObj.searchParams);
  const completed = items.filter((i) => i.measurement_status === 'Completed').length;
  const pending = items.length - completed;

  sendJson(res, 200, {
    ok: true,
    summary: {
      total: items.length,
      completed,
      pending,
      completion_pct: items.length > 0 ? Math.round((completed / items.length) * 100) : 0,
    },
    items,
  });
}

async function updateMeasurement(req, res, orderItemId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['admin', 'kam'])) return;
  if (!(await ensureUserActive(session, res))) return;

  const b = await readJsonBody(req);
  const hasStatusInput = b.status !== undefined && b.status !== null && String(b.status).trim() !== '';
  const hasDateInput = b.measurement_date !== undefined;
  const sizeDetails = b.size_details !== undefined ? String(b.size_details).trim() : null;

  const row = await db.queryOne(
    `SELECT oi.id, so.school_id, st.student_name, p.product_name,
            m.status AS old_status, m.measurement_date AS old_date
     FROM order_items oi
     INNER JOIN school_orders so ON so.id = oi.order_id
     INNER JOIN students st ON st.id = so.student_id
     INNER JOIN products p ON p.id = oi.product_id
     INNER JOIN measurements m ON m.order_item_id = oi.id
     WHERE oi.id = ? LIMIT 1`,
    [orderItemId]
  );

  if (!row) return sendError(res, 404, 'Order item not found.');

  let nextStatus = hasStatusInput ? String(b.status).trim() : row.old_status;
  let nextDate = hasDateInput ? cleanDate(b.measurement_date) : row.old_date;

  if (!config.enums.measurementStatuses.includes(nextStatus)) {
    return sendError(res, 400, 'Invalid measurement status.');
  }

  // Fine-grained backend permission enforcement for KAM
  if (session.user.role === 'kam') {
    const perms = await getKamSchoolPermissions(session.user.id, row.school_id);
    if (!perms) {
      return sendError(res, 403, 'Access denied. This school is not assigned to you.');
    }
    const statusChanged = nextStatus !== row.old_status;
    const dateChanged = (nextDate || null) !== (row.old_date || null);

    if (statusChanged && !perms.can_update_measurement_status) {
      return sendError(res, 403, 'Permission denied: Update Measurement Status is disabled for this school.');
    }
    if (dateChanged && !perms.can_update_measurement_date) {
      return sendError(res, 403, 'Permission denied: Update Measurement Date is disabled for this school.');
    }
    if (!statusChanged && !dateChanged && !perms.can_update_measurement_status && !perms.can_update_measurement_date) {
      return sendError(res, 403, 'Permission denied: Measurement editing is disabled for this school.');
    }
  }

  if (nextStatus === 'Completed' && !nextDate && (session.user.role === 'admin' || !hasDateInput)) {
    nextDate = todayDate();
  }

  await db.query(
    `UPDATE measurements
     SET status = ?, measurement_date = ?, size_details = COALESCE(?, size_details), recorded_by = ?
     WHERE order_item_id = ?`,
    [nextStatus, nextDate, sizeDetails, session.user.id, orderItemId]
  );

  await logActivity(
    req,
    session.user,
    'UPDATE_MEASUREMENT',
    'measurement',
    orderItemId,
    `${row.student_name} - ${row.product_name}: ${row.old_status} -> ${nextStatus}${nextDate ? ` (${nextDate})` : ''}`,
    row.school_id
  );

  sendJson(res, 200, { ok: true, status: nextStatus, measurement_date: nextDate });
}

module.exports = {
  listMeasurements,
  updateMeasurement,
};
