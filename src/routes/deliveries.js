'use strict';

const config = require('../config');
const db = require('../db');
const { authenticateRequest, requireRoles, ensureUserActive, getKamSchoolPermissions } = require('../rbac');
const { readJsonBody, sendJson, sendError, cleanDate, todayDate, logActivity } = require('../httpUtils');
const { fetchOrderItems } = require('./orders');

async function listDeliveries(req, res, urlObj) {
  const session = await authenticateRequest(req, res, false);
  if (!session || !requireRoles(session, res, ['admin', 'principal', 'coordinator'])) return;
  const items = await fetchOrderItems(session.user, urlObj.searchParams);
  sendJson(res, 200, { ok: true, items });
}

async function updateDelivery(req, res, orderItemId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['admin', 'kam'])) return;
  if (!(await ensureUserActive(session, res))) return;

  const b = await readJsonBody(req);
  const hasStatusInput = b.status !== undefined && b.status !== null && String(b.status).trim() !== '';
  const hasActualDateInput = b.actual_delivery_date !== undefined;
  const expectedDate = cleanDate(b.expected_delivery_date);

  const row = await db.queryOne(
    `SELECT oi.id, so.school_id, st.student_name, p.product_name,
            d.status AS old_status, d.actual_delivery_date AS old_actual_date,
            EXISTS (SELECT 1 FROM top_up_orders t WHERE t.order_id = so.id) AS is_top_up
     FROM order_items oi
     INNER JOIN school_orders so ON so.id = oi.order_id
     INNER JOIN students st ON st.id = so.student_id
     INNER JOIN products p ON p.id = oi.product_id
     INNER JOIN deliveries d ON d.order_item_id = oi.id
     WHERE oi.id = ? LIMIT 1`,
    [orderItemId]
  );

  if (!row) return sendError(res, 404, 'Delivery record not found.');
  if (Number(row.is_top_up)) return sendError(res, 409, 'Record delivered quantities on the Top-up Orders page.');

  const nextStatus = hasStatusInput ? String(b.status).trim() : row.old_status;
  let nextActualDate = hasActualDateInput ? cleanDate(b.actual_delivery_date) : row.old_actual_date;

  if (!config.enums.deliveryStatuses.includes(nextStatus)) {
    return sendError(res, 400, 'Invalid delivery status.');
  }

  // Fine-grained backend permission enforcement for KAM
  if (session.user.role === 'kam') {
    const perms = await getKamSchoolPermissions(session.user.id, row.school_id);
    if (!perms) {
      return sendError(res, 403, 'Access denied. This school is not assigned to you.');
    }
    const statusChanged = nextStatus !== row.old_status;
    const dateChanged = (nextActualDate || null) !== (row.old_actual_date || null);

    if (statusChanged && !perms.can_update_product_status) {
      return sendError(res, 403, 'Permission denied: Update Product Status is disabled for this school.');
    }
    if (dateChanged && !perms.can_update_delivery_date) {
      return sendError(res, 403, 'Permission denied: Update Delivery Date is disabled for this school.');
    }
    if (!statusChanged && !dateChanged && !perms.can_update_product_status && !perms.can_update_delivery_date) {
      return sendError(res, 403, 'Permission denied: Delivery editing is disabled for this school.');
    }
  }

  if (nextStatus === 'Delivered' && !nextActualDate) {
    nextActualDate = todayDate();
  } else if (nextStatus !== 'Delivered') {
    nextActualDate = null;
  }

  await db.query(
    `UPDATE deliveries
     SET status = ?, expected_delivery_date = COALESCE(?, expected_delivery_date), actual_delivery_date = ?, updated_by = ?
     WHERE order_item_id = ?`,
    [nextStatus, expectedDate, nextActualDate, session.user.id, orderItemId]
  );

  await logActivity(
    req,
    session.user,
    'UPDATE_DELIVERY',
    'delivery',
    orderItemId,
    `${row.student_name} - ${row.product_name}: ${row.old_status} -> ${nextStatus}`,
    row.school_id
  );

  sendJson(res, 200, { ok: true, status: nextStatus, actual_delivery_date: nextActualDate });
}

module.exports = {
  listDeliveries,
  updateDelivery,
};
