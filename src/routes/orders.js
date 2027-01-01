'use strict';

const config = require('../config');
const db = require('../db');
const { authenticateRequest, requireRoles, canAccessSchool, schoolScopeSql } = require('../rbac');
const { generateCode } = require('../security');
const { readJsonBody, sendJson, sendError, cleanDate, todayDate, logActivity } = require('../httpUtils');

async function fetchOrderItems(user, searchParams) {
  const scope = await schoolScopeSql(user, 'so.school_id');
  const where = [scope.clause, 'so.is_archived = 0', 'oi.is_cancelled = 0'];
  const params = [...scope.params];

  const schoolId = Number(searchParams.get('school_id') || 0);
  if (schoolId > 0) {
    if (!(await canAccessSchool(user, schoolId))) {
      throw Object.assign(new Error('Access denied for requested school.'), { statusCode: 403 });
    }
    where.push('so.school_id = ?');
    params.push(schoolId);
  }

  const yearId = Number(searchParams.get('academic_year_id') || 0);
  if (yearId > 0) {
    where.push('so.academic_year_id = ?');
    params.push(yearId);
  }

  const className = (searchParams.get('class_name') || '').trim();
  if (className) {
    where.push('c.class_name = ?');
    params.push(className);
  }

  const sectionName = (searchParams.get('section_name') || '').trim();
  if (sectionName) {
    where.push('sec.section_name = ?');
    params.push(sectionName);
  }

  const productId = Number(searchParams.get('product_id') || 0);
  if (productId > 0) {
    where.push('oi.product_id = ?');
    params.push(productId);
  }

  const measStatus = (searchParams.get('measurement_status') || '').trim();
  if (measStatus) {
    where.push('m.status = ?');
    params.push(measStatus);
  }

  const delivStatus = (searchParams.get('delivery_status') || '').trim();
  if (delivStatus) {
    where.push('d.status = ?');
    params.push(delivStatus);
  }

  const q = (searchParams.get('q') || '').trim();
  if (q) {
    where.push('(st.student_name LIKE ? OR st.admission_no LIKE ? OR so.order_number LIKE ? OR s.school_name LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }

  return db.query(
    `SELECT oi.id AS order_item_id, oi.quantity, oi.unit_price,
            so.id AS order_id, so.order_number, so.order_date,
            ay.year_label,
            s.id AS school_id, s.school_name,
            st.id AS student_id, st.student_name, st.admission_no,
            c.class_name, sec.section_name,
            p.id AS product_id, p.product_name,
            m.status AS measurement_status, m.measurement_date, m.size_details,
            EXISTS (SELECT 1 FROM top_up_orders t WHERE t.order_id = so.id) AS is_top_up,
            d.id AS delivery_id, d.status AS delivery_status, d.expected_delivery_date, d.actual_delivery_date,
            d.status = 'Delivered' AND DATEDIFF(UTC_DATE(), d.actual_delivery_date) BETWEEN 0 AND ${config.alterationWindowDays} AS alteration_eligible
     FROM order_items oi
     INNER JOIN school_orders so ON so.id = oi.order_id
     INNER JOIN academic_years ay ON ay.id = so.academic_year_id
     INNER JOIN schools s ON s.id = so.school_id
     INNER JOIN students st ON st.id = so.student_id
     INNER JOIN classes c ON c.id = st.class_id
     INNER JOIN sections sec ON sec.id = st.section_id
     INNER JOIN products p ON p.id = oi.product_id
     INNER JOIN measurements m ON m.order_item_id = oi.id
     INNER JOIN deliveries d ON d.order_item_id = oi.id
     WHERE ${where.join(' AND ')}
     ORDER BY so.order_date DESC, st.student_name ASC, p.product_name ASC`,
    params
  );
}

async function listOrders(req, res, urlObj) {
  const session = await authenticateRequest(req, res, false);
  if (!session) return;
  const items = await fetchOrderItems(session.user, urlObj.searchParams);
  sendJson(res, 200, {
    ok: true,
    default_expected_delivery_days: config.defaultExpectedDeliveryDays,
    items,
  });
}

async function createOrder(req, res) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['admin'])) return;

  const b = await readJsonBody(req);
  const schoolId = Number(b.school_id || 0);
  const studentId = Number(b.student_id || 0);
  const academicYearId = Number(b.academic_year_id || 0);
  const orderDate = cleanDate(b.order_date) || todayDate();
  const defaultExp = new Date(Date.parse(orderDate + 'T00:00:00Z') + config.defaultExpectedDeliveryDays * 86400000)
    .toISOString()
    .slice(0, 10);
  const expectedDelivery = cleanDate(b.expected_delivery_date) || defaultExp;
  const notes = String(b.notes || '').trim();
  const itemsInput = Array.isArray(b.items) ? b.items : [];

  if (schoolId <= 0 || studentId <= 0 || academicYearId <= 0) {
    return sendError(res, 400, 'School, Student, and Academic Year are required.');
  }

  const validItems = [];
  const seenProducts = new Set();
  for (const it of itemsInput) {
    const pid = Number(it.product_id || 0);
    const qty = Math.min(50, Math.max(0, Number(it.quantity || 0)));
    if (pid > 0 && qty > 0 && !seenProducts.has(pid)) {
      seenProducts.add(pid);
      validItems.push({ product_id: pid, quantity: qty });
    }
  }
  if (validItems.length === 0) {
    return sendError(res, 400, 'Select at least one product with quantity 1 or more.');
  }

  const student = await db.queryOne('SELECT st.id, st.student_name FROM students st LEFT JOIN student_withdrawals sw ON sw.student_id = st.id WHERE st.id = ? AND st.school_id = ? AND sw.student_id IS NULL LIMIT 1', [
    studentId,
    schoolId,
  ]);
  if (!student) {
    return sendError(res, 400, 'Selected student does not belong to the chosen school.');
  }

  const orderNumber = generateCode('ORD');

  const orderId = await db.withTransaction(async (conn) => {
    const [ordRes] = await conn.execute(
      `INSERT INTO school_orders (order_number, school_id, academic_year_id, student_id, order_date, expected_delivery_date, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [orderNumber, schoolId, academicYearId, studentId, orderDate, expectedDelivery, notes || null, session.user.id]
    );
    const newOrderId = ordRes.insertId;

    for (const it of validItems) {
      const [[prod]] = await conn.execute('SELECT id, unit_price FROM products WHERE id = ? AND is_active = 1 LIMIT 1', [
        it.product_id,
      ]);
      if (!prod) continue;

      const [itemRes] = await conn.execute(
        'INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES (?, ?, ?, ?)',
        [newOrderId, prod.id, it.quantity, prod.unit_price]
      );
      const orderItemId = itemRes.insertId;

      await conn.execute("INSERT INTO measurements (order_item_id, status) VALUES (?, 'Pending')", [orderItemId]);
      await conn.execute(
        "INSERT INTO deliveries (order_item_id, status, expected_delivery_date) VALUES (?, 'Pending', ?)",
        [orderItemId, expectedDelivery]
      );
    }

    return newOrderId;
  });

  await logActivity(
    req,
    session.user,
    'CREATE_ORDER',
    'school_order',
    orderId,
    `Created ${orderNumber} for ${student.student_name} (${validItems.length} product(s))`,
    schoolId
  );

  sendJson(res, 201, { ok: true, order_id: orderId, order_number: orderNumber });
}

async function archiveOrder(req, res, orderId) {
  const session = await authenticateRequest(req, res, true);
  if (!session || !requireRoles(session, res, ['admin'])) return;

  const ord = await db.queryOne('SELECT id, order_number, school_id FROM school_orders WHERE id = ? LIMIT 1', [orderId]);
  if (!ord) return sendError(res, 404, 'Order not found.');

  // Soft-archive preserves all delivery and issue history
  await db.query('UPDATE school_orders SET is_archived = 1 WHERE id = ?', [orderId]);
  await logActivity(
    req,
    session.user,
    'ARCHIVE_ORDER',
    'school_order',
    orderId,
    `Archived ${ord.order_number} (delivery and issue history preserved)`,
    ord.school_id
  );

  sendJson(res, 200, { ok: true, message: `Order ${ord.order_number} archived safely.` });
}

module.exports = {
  fetchOrderItems,
  listOrders,
  createOrder,
  archiveOrder,
};
