'use strict';

const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const config = require('./config');

const pool = mysql.createPool(config.db);

async function query(sql, params = []) {
  const [rows] = await pool.execute(sql, params);
  return rows;
}

async function queryOne(sql, params = []) {
  const [rows] = await pool.execute(sql, params);
  return rows[0] || null;
}

/**
 * Execute a callback inside a MySQL transaction.
 * Automatically commits on success and rolls back on error.
 */
async function withTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

async function ensureStudentWithdrawals(connection = pool) {
  const sql = fs.readFileSync(path.join(__dirname, '../database/student-withdrawals.sql'), 'utf8');
  await connection.query(sql);
}

async function ensureSchoolWorkflows(connection = pool) {
  await ensureStudentWithdrawals(connection);
  const sql = fs.readFileSync(path.join(__dirname, '../database/school-workflows.sql'), 'utf8');
  for (const statement of sql.split(';').map((value) => value.trim()).filter(Boolean)) {
    await connection.query(statement);
  }
  const [[category]] = await connection.query("SHOW COLUMNS FROM issues LIKE 'category'");
  if (!category.Type.includes("'Fitting Issue'")) {
    await connection.query(`ALTER TABLE issues MODIFY category
      ENUM('Loose Fitting','Tight Fitting','Stitching Issue','Fabric Issue','Other','Fitting Issue') NOT NULL`);
  }
}

async function ensureRuntimeTables(connection = pool) {
  const sql = fs.readFileSync(path.join(__dirname, '../database/runtime.sql'), 'utf8');
  for (const statement of sql.split(';').map(s => s.trim()).filter(Boolean)) {
    await connection.query(statement);
  }
  const indexes = [
    ['deliveries', 'idx_delivery_status_date', '(status, actual_delivery_date)'],
    ['issues', 'idx_issue_attachment_path', '(attachment_path)'],
  ];
  for (const [table, index, columns] of indexes) {
    const [[exists]] = await connection.execute(`SELECT INDEX_NAME FROM information_schema.statistics
      WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ? LIMIT 1`, [table, index]);
    if (!exists) {
      try { await connection.query('CREATE INDEX ' + index + ' ON ' + table + ' ' + columns); }
      catch (err) { if (err.code !== 'ER_DUP_KEYNAME') throw err; }
    }
  }
}

async function requireProductionSchema() {
  const version = await queryOne('SELECT version FROM schema_migrations WHERE version = ?', [config.schemaVersion]);
  if (!version) throw new Error('Run the Cloud SQL migration job before starting this revision.');
}

async function testConnection() {
  const conn = await pool.getConnection();
  try {
    await conn.ping();
  } finally {
    conn.release();
  }
}

module.exports = {
  pool,
  query,
  queryOne,
  withTransaction,
  testConnection,
  ensureSchoolWorkflows,
  ensureRuntimeTables,
  requireProductionSchema,
};
