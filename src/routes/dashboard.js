'use strict';

const config = require('../config');
const db = require('../db');
const { authenticateRequest, schoolScopeSql, getKamPermittedSchoolIds } = require('../rbac');
const { sendJson, todayDate } = require('../httpUtils');

async function handleDashboard(req, res) {
  const session = await authenticateRequest(req, res, false);
  if (!session) return;
  const user = session.user;

  const scId = await schoolScopeSql(user, 'id');
  const scSchool = await schoolScopeSql(user, 'school_id');
  const scOrder = await schoolScopeSql(user, 'so.school_id');
  const issueIds = user.role === 'kam' ? await getKamPermittedSchoolIds(user.id, 'can_view_issues') : null;
  const issueScope = column => issueIds === null ? schoolScopeSql(user, column) : {
    clause: issueIds.length ? column + ' IN (' + issueIds.map(() => '?').join(',') + ')' : '1=0',
    params: issueIds,
  };
  const scIssue = await issueScope('i.school_id');
  const scFollowUps = await issueScope('so.school_id');
  const today = todayDate();

  const scalar = async (sql, params) => {
    const row = await db.queryOne(sql, params);
    return row ? Number(Object.values(row)[0]) : 0;
  };

  const [
    totalSchools,
    totalStudents,
    totalOrders,
    measurementsCompleted,
    measurementsPending,
    productsDelivered,
    productsPending,
    totalIssues,
    openIssues,
  ] = await Promise.all([
    scalar(`SELECT COUNT(*) FROM schools WHERE ${scId.clause} AND is_active = 1`, scId.params),
    scalar(`SELECT COUNT(*) FROM students WHERE (${scSchool.clause}) AND NOT EXISTS (SELECT 1 FROM student_withdrawals sw WHERE sw.student_id = students.id)`, scSchool.params),
    scalar(`SELECT COUNT(*) FROM school_orders WHERE ${scSchool.clause} AND is_archived = 0`, scSchool.params),
    scalar(
      `SELECT COUNT(*) FROM measurements m
       INNER JOIN order_items oi ON oi.id = m.order_item_id
       INNER JOIN school_orders so ON so.id = oi.order_id
       WHERE ${scOrder.clause} AND so.is_archived = 0 AND oi.is_cancelled = 0 AND m.status = 'Completed'`,
      scOrder.params
    ),
    scalar(
      `SELECT COUNT(*) FROM measurements m
       INNER JOIN order_items oi ON oi.id = m.order_item_id
       INNER JOIN school_orders so ON so.id = oi.order_id
       WHERE ${scOrder.clause} AND so.is_archived = 0 AND oi.is_cancelled = 0 AND m.status = 'Pending'`,
      scOrder.params
    ),
    scalar(
      `SELECT COUNT(*) FROM deliveries d
       INNER JOIN order_items oi ON oi.id = d.order_item_id
       INNER JOIN school_orders so ON so.id = oi.order_id
       WHERE ${scOrder.clause} AND so.is_archived = 0 AND oi.is_cancelled = 0 AND d.status = 'Delivered'`,
      scOrder.params
    ),
    scalar(
      `SELECT COUNT(*) FROM deliveries d
       INNER JOIN order_items oi ON oi.id = d.order_item_id
       INNER JOIN school_orders so ON so.id = oi.order_id
       WHERE ${scOrder.clause} AND so.is_archived = 0 AND oi.is_cancelled = 0 AND d.status <> 'Delivered'`,
      scOrder.params
    ),
    scalar(`SELECT COUNT(*) FROM issues i WHERE ${scIssue.clause}`, scIssue.params),
    scalar(
      `SELECT COUNT(*) FROM issues i WHERE ${scIssue.clause} AND status IN ('Open','Under Review','In Progress')`,
      scIssue.params
    ),
  ]);

  const delivRows = await db.query(
    `SELECT d.status, COUNT(*) AS cnt
     FROM deliveries d
     INNER JOIN order_items oi ON oi.id = d.order_item_id
     INNER JOIN school_orders so ON so.id = oi.order_id
     WHERE ${scOrder.clause} AND so.is_archived = 0
     GROUP BY d.status`,
    scOrder.params
  );
  const deliveryBreakdown = {};
  for (const st of config.enums.deliveryStatuses) deliveryBreakdown[st] = 0;
  for (const r of delivRows) deliveryBreakdown[r.status] = Number(r.cnt);

  const issueRows = await db.query(
    `SELECT category, COUNT(*) AS cnt FROM issues i WHERE ${scIssue.clause} GROUP BY category`,
    scIssue.params
  );
  const issueBreakdown = {};
  for (const cat of config.enums.issueCategories) issueBreakdown[cat] = 0;
  for (const r of issueRows) issueBreakdown[r.category] = Number(r.cnt);

  const recentIssues = await db.query(
    `SELECT i.id, i.issue_code, i.category, i.status, i.reported_date,
            s.school_name, st.student_name, p.product_name,
            DATEDIFF(i.reported_date, d.actual_delivery_date) BETWEEN 0 AND ${config.alterationGoodDays} AS reported_good
     FROM issues i
     INNER JOIN schools s ON s.id = i.school_id
     INNER JOIN students st ON st.id = i.student_id
     INNER JOIN products p ON p.id = i.product_id
     INNER JOIN deliveries d ON d.id = i.delivery_id
     WHERE ${scIssue.clause}
     ORDER BY i.created_at DESC
     LIMIT 6`,
    scIssue.params
  );

  const alterationFollowUps = await db.query(
    `SELECT oi.id AS order_item_id, s.school_name, st.student_name, p.product_name, d.actual_delivery_date,
            DATE_ADD(d.actual_delivery_date, INTERVAL ${config.alterationGoodDays} DAY) AS follow_up_by
     FROM deliveries d
     INNER JOIN order_items oi ON oi.id = d.order_item_id
     INNER JOIN school_orders so ON so.id = oi.order_id
     INNER JOIN schools s ON s.id = so.school_id
     INNER JOIN students st ON st.id = so.student_id
     INNER JOIN products p ON p.id = oi.product_id
     WHERE ${scFollowUps.clause} AND d.status = 'Delivered' AND oi.is_cancelled = 0 AND so.is_archived = 0
       AND d.actual_delivery_date BETWEEN DATE_SUB(?, INTERVAL ${config.alterationGoodDays} DAY) AND ?
       AND NOT EXISTS (SELECT 1 FROM issues i WHERE i.order_item_id = oi.id)
     ORDER BY d.actual_delivery_date ASC, oi.id ASC`,
    [...scFollowUps.params, today, today]
  );

  let recentLogs = [];
  if (user.role === 'admin') {
    recentLogs = await db.query(
      `SELECT a.action, a.details, a.created_at, u.full_name
       FROM activity_logs a
       LEFT JOIN users u ON u.id = a.user_id
       ORDER BY a.created_at DESC
       LIMIT 8`
    );
  } else {
    const scLog = await schoolScopeSql(user, 'a.school_id');
    recentLogs = await db.query(
      `SELECT a.action, a.details, a.created_at, u.full_name
       FROM activity_logs a
       LEFT JOIN users u ON u.id = a.user_id
       WHERE ${scLog.clause}
       ORDER BY a.created_at DESC
       LIMIT 8`,
      scLog.params
    );
  }

  sendJson(res, 200, {
    ok: true,
    stats: {
      total_schools: totalSchools,
      total_students: totalStudents,
      total_orders: totalOrders,
      measurements_completed: measurementsCompleted,
      measurements_pending: measurementsPending,
      products_delivered: productsDelivered,
      products_pending: productsPending,
      total_issues: totalIssues,
      open_issues: openIssues,
      delivery_breakdown: deliveryBreakdown,
      issue_breakdown: issueBreakdown,
    },
    recentIssues,
    alterationFollowUps,
    recentLogs,
  });
}

module.exports = { handleDashboard };
