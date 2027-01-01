'use strict';

const { createHash, randomUUID } = require('node:crypto');
const config = require('../config');
const db = require('../db');
const { authenticateRequest, ensureUserActive, canAccessSchool, getKamPermittedSchoolIds, getKamSchoolPermissions } = require('../rbac');
const { readJsonBody, sendJson, sendError, todayDate, logActivity } = require('../httpUtils');
const { generateCode } = require('../security');
const { rosterScope } = require('./roster');

const reasons = ['Existing Student', 'New Admission'];

function domainError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

async function canManage(user, schoolId) {
  if (!(await canAccessSchool(user, schoolId))) return false;
  if (user.role === 'admin' || user.role === 'coordinator') return true;
  if (user.role !== 'kam') return false;
  const permissions = await getKamSchoolPermissions(user.id, schoolId);
  return Boolean(permissions?.can_view_students && permissions.can_add_products);
}

async function listTopUps(req, res, url) {
  const session = await authenticateRequest(req, res, false);
  if (!session || !(await ensureUserActive(session, res))) return;
  const scope = await rosterScope(session.user, 's.id');
  const schoolId = Number(url.searchParams.get('school_id') || 0);
  const status = url.searchParams.get('status') || 'all';
  const page = Math.min(10000, Math.max(1, Math.trunc(Number(url.searchParams.get('page'))) || 1));
  const pageSize = 20;
  const schools = await db.query(`SELECT s.id, s.school_name FROM schools s
     WHERE ${scope.clause} AND s.is_active = 1 ORDER BY s.school_name`, scope.params);
  if (!Number.isSafeInteger(schoolId) || schoolId < 0 || (schoolId && !schools.some((school) => school.id === schoolId))) {
    return sendError(res, 403, 'School is outside your top-up access.');
  }
  if (!['all', 'pending', 'delivered', 'overdue'].includes(status)) return sendError(res, 400, 'Invalid top-up status.');
  const manageable = session.user.role === 'admin' || session.user.role === 'coordinator'
    ? schools.map((school) => school.id)
    : session.user.role === 'kam' ? await getKamPermittedSchoolIds(session.user.id, 'can_add_products') : [];
  const conditions = [scope.clause, 'so.is_archived = 0'];
  const args = [...scope.params];
  if (schoolId) { conditions.push('so.school_id = ?'); args.push(schoolId); }
  const pending = `EXISTS (SELECT 1 FROM order_items oi JOIN top_up_fulfillment f ON f.order_item_id = oi.id
    WHERE oi.order_id = so.id AND oi.is_cancelled = 0 AND f.delivered_quantity < oi.quantity)`;
  if (status === 'pending' || status === 'overdue') conditions.push(pending);
  if (status === 'delivered') conditions.push('NOT ' + pending);
  if (status === 'overdue') { conditions.push('so.expected_delivery_date < ?'); args.push(todayDate()); }

  const orders = await db.query(`SELECT so.id, so.school_id, s.school_name, st.student_name, st.admission_no, so.order_number,
    so.order_date, so.expected_delivery_date AS due_date, t.reason
    FROM top_up_orders t JOIN school_orders so ON so.id = t.order_id JOIN schools s ON s.id = so.school_id
    JOIN students st ON st.id = so.student_id WHERE ${conditions.join(' AND ')}
    ORDER BY so.expected_delivery_date ASC, so.id DESC LIMIT ? OFFSET ?`, [...args, pageSize + 1, (page - 1) * pageSize]);
  const currentPage = orders.slice(0, pageSize);
  const byId = new Map(currentPage.map((order) => [order.id, { ...order, can_manage: manageable.includes(order.school_id), items: [], delivered: 0, pending: 0 }]));
  if (currentPage.length) {
    const ids = currentPage.map((order) => order.id);
    const lines = await db.query(`SELECT oi.id, oi.order_id, oi.quantity, p.product_name, f.delivered_quantity, d.actual_delivery_date
       FROM order_items oi JOIN top_up_fulfillment f ON f.order_item_id = oi.id
       JOIN products p ON p.id = oi.product_id JOIN deliveries d ON d.order_item_id = oi.id
       WHERE oi.is_cancelled = 0 AND oi.order_id IN (${ids.map(() => '?').join(',')}) ORDER BY oi.id`, ids);
    for (const item of lines) {
      const order = byId.get(item.order_id);
      order.items.push(item);
      order.delivered += Number(item.delivered_quantity);
      order.pending += Number(item.quantity) - Number(item.delivered_quantity);
    }
  }
  const today = todayDate();
  sendJson(res, 200, { ok: true, schools, manageable, more: orders.length > pageSize, orders: [...byId.values()].map((order) => ({
    ...order, overdue: order.pending > 0 && order.due_date < today
  })) });
}

async function getCatalog(req, res, schoolId, url) {
  const session = await authenticateRequest(req, res, false);
  if (!session || !(await ensureUserActive(session, res))) return;
  if (!(await canManage(session.user, schoolId))) return sendError(res, 403, 'Top-up access is not granted for this school.');
  const q = '%' + (url.searchParams.get('q') || '').trim().slice(0, 100) + '%';
  const [students, products] = await Promise.all([
    db.query(`SELECT st.id, st.student_name, st.admission_no, c.class_name, ad.admission_date
      FROM students st JOIN classes c ON c.id = st.class_id
      LEFT JOIN student_admissions ad ON ad.student_id = st.id LEFT JOIN student_withdrawals sw ON sw.student_id = st.id
      WHERE st.school_id = ? AND sw.student_id IS NULL AND (st.student_name LIKE ? OR st.admission_no LIKE ?)
      ORDER BY st.student_name, st.id LIMIT 100`, [schoolId, q, q]),
    db.query(`SELECT p.id, p.product_name FROM products p JOIN school_products sp ON sp.product_id = p.id
      WHERE sp.school_id = ? AND p.is_active = 1 ORDER BY p.product_name`, [schoolId])
  ]);
  sendJson(res, 200, { ok: true, students, products });
}

async function createTopUp(req, res) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !(await ensureUserActive(session, res))) return;
  const body = await readJsonBody(req);
  const { school_id: schoolId, student_id: studentId, reason, request_key: clientKey } = body;
  if (![schoolId, studentId].every((id) => Number.isSafeInteger(id) && id > 0) || !reasons.includes(reason)) {
    return sendError(res, 400, 'A school, student and top-up reason are required.');
  }
  if (!(await canManage(session.user, schoolId))) return sendError(res, 403, 'Top-up access is not granted for this school.');
  const key = clientKey ?? randomUUID();
  if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(key)) return sendError(res, 400, 'Invalid top-up request key.');
  const lines = body.items;
  if (!Array.isArray(lines) || !lines.length || lines.length > 20 ||
      lines.some((item) => !item || !Number.isSafeInteger(item.product_id) || item.product_id < 1 ||
        !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 50) ||
      new Set(lines.map((item) => item.product_id)).size !== lines.length) {
    return sendError(res, 400, 'Select up to 20 distinct products with quantities from 1 to 50.');
  }
  const ordered = lines.map((item) => [item.product_id, item.quantity]).sort((a, b) => a[0] - b[0]);
  const fingerprint = createHash('sha256').update(JSON.stringify([schoolId, studentId, reason, ordered])).digest('hex');
  const orderDate = todayDate();
  const dueDate = new Date(Date.parse(orderDate + 'T00:00:00Z') + config.topUpDeliveryDays * 86400000).toISOString().slice(0, 10);
  function replay(row) {
    if (row.request_hash !== fingerprint) throw domainError(409, 'This top-up request key already has different details.');
    return { ...row, replayed: true };
  }
  const existingSql = `SELECT t.order_id, t.request_hash, so.order_number, so.expected_delivery_date AS due_date
    FROM top_up_orders t JOIN school_orders so ON so.id = t.order_id WHERE t.requested_by = ? AND t.request_key = ?`;
  let order;
  try {
    order = await db.withTransaction(async (conn) => {
      const [[student]] = await conn.execute('SELECT id, academic_year_id FROM students WHERE id = ? AND school_id = ? FOR UPDATE', [studentId, schoolId]);
      if (!student) throw domainError(404, 'Student not found in this school.');
      const [[existing]] = await conn.execute(existingSql, [session.user.id, key]);
      if (existing) return replay(existing);
      const [[withdrawn]] = await conn.execute('SELECT student_id FROM student_withdrawals WHERE student_id = ? FOR UPDATE', [studentId]);
      if (withdrawn) throw domainError(409, 'This student has left the school.');
      if (reason === 'New Admission') {
        const [[admission]] = await conn.execute('SELECT admission_date FROM student_admissions WHERE student_id = ?', [studentId]);
        if (!admission) throw domainError(400, 'Record the actual admission date before creating a new-admission top-up.');
      }
      const ids = ordered.map(([id]) => id);
      const [products] = await conn.execute(`SELECT p.id, p.unit_price FROM products p
        JOIN school_products sp ON sp.product_id = p.id WHERE sp.school_id = ? AND p.is_active = 1
        AND p.id IN (${ids.map(() => '?').join(',')})`, [schoolId, ...ids]);
      if (products.length !== ids.length) throw domainError(400, 'An item is unavailable in this school’s uniform catalog.');
      const prices = new Map(products.map((product) => [product.id, product.unit_price]));
      const orderNumber = generateCode('TOP');
      const [header] = await conn.execute(`INSERT INTO school_orders
        (order_number, school_id, academic_year_id, student_id, order_date, expected_delivery_date, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?)`, [orderNumber, schoolId, student.academic_year_id, studentId, orderDate, dueDate, session.user.id]);
      await conn.execute('INSERT INTO top_up_orders (order_id, reason, requested_by, request_key, request_hash) VALUES (?, ?, ?, ?, ?)',
        [header.insertId, reason, session.user.id, key, fingerprint]);
      for (const [id, quantity] of ordered) {
        const [line] = await conn.execute('INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES (?, ?, ?, ?)',
          [header.insertId, id, quantity, prices.get(id)]);
        await conn.execute('INSERT INTO top_up_fulfillment (order_item_id) VALUES (?)', [line.insertId]);
        await conn.execute('INSERT INTO measurements (order_item_id) VALUES (?)', [line.insertId]);
        await conn.execute('INSERT INTO deliveries (order_item_id, expected_delivery_date) VALUES (?, ?)', [line.insertId, dueDate]);
      }
      return { order_id: header.insertId, order_number: orderNumber, due_date: dueDate, replayed: false };
    });
  } catch (err) {
    if (err.code !== 'ER_DUP_ENTRY') throw err;
    const existing = await db.queryOne(existingSql, [session.user.id, key]);
    if (!existing) throw err;
    order = replay(existing);
  }
  if (!order.replayed) await logActivity(req, session.user, 'CREATE_TOP_UP', 'school_order', order.order_id, order.order_number, schoolId);
  sendJson(res, order.replayed ? 200 : 201, { ok: true, order_id: order.order_id, order_number: order.order_number, due_date: order.due_date });
}

async function updateFulfillment(req, res, itemId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !(await ensureUserActive(session, res))) return;
  const { delivered_quantity: quantity } = await readJsonBody(req);
  const scope = await db.queryOne(`SELECT so.school_id FROM order_items oi JOIN school_orders so ON so.id = oi.order_id
    JOIN top_up_orders t ON t.order_id = so.id WHERE oi.id = ?`, [itemId]);
  if (!scope) return sendError(res, 404, 'Top-up product not found.');
  if (!(await canManage(session.user, scope.school_id))) return sendError(res, 403, 'Top-up access is not granted for this school.');
  const changed = await db.withTransaction(async (conn) => {
    const [[item]] = await conn.execute(`SELECT oi.quantity, f.delivered_quantity FROM top_up_fulfillment f
      JOIN order_items oi ON oi.id = f.order_item_id JOIN school_orders so ON so.id = oi.order_id
      WHERE oi.id = ? AND oi.is_cancelled = 0 AND so.is_archived = 0 FOR UPDATE`, [itemId]);
    if (!item) throw domainError(404, 'Active top-up product not found.');
    if (!Number.isSafeInteger(quantity) || quantity < item.delivered_quantity || quantity > item.quantity) {
      throw domainError(400, 'Enter the cumulative delivered quantity, up to the ordered quantity.');
    }
    if (quantity === item.delivered_quantity) return false;
    const complete = quantity === item.quantity;
    await conn.execute('UPDATE top_up_fulfillment SET delivered_quantity = ? WHERE order_item_id = ?', [quantity, itemId]);
    await conn.execute('UPDATE deliveries SET status = ?, actual_delivery_date = ?, updated_by = ? WHERE order_item_id = ?',
      [complete ? 'Delivered' : 'Processing', complete ? todayDate() : null, session.user.id, itemId]);
    return true;
  });
  if (changed) await logActivity(req, session.user, 'TOP_UP_HANDOVER', 'order_item', itemId, 'Delivered quantity: ' + quantity, scope.school_id);
  sendJson(res, 200, { ok: true, delivered_quantity: quantity });
}

module.exports = { listTopUps, getCatalog, createTopUp, updateFulfillment };
