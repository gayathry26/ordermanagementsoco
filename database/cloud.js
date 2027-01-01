'use strict';

const { readFile } = require('node:fs/promises');
const path = require('node:path');
const mysql = require('mysql2/promise');
const config = require('../src/config');
const db = require('../src/db');
const { hashPassword } = require('../src/security');
const { isValidEmail } = require('../src/httpUtils');

async function migrate(conn) {
  await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version VARCHAR(80) PRIMARY KEY, applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB`);
  const [[existing]] = await conn.execute('SELECT version FROM schema_migrations WHERE version = ?', [config.schemaVersion]);
  if (!existing) {
    const repoSchema = await readFile(path.join(__dirname, 'schema.sql'), 'utf8');
    const schema = repoSchema.slice(0, repoSchema.indexOf('INSERT INTO'));
    await conn.query(schema.replace(/CREATE DATABASE IF NOT EXISTS [^;]+;/i, '').replace(/USE [^;]+;/i, ''));
    await conn.execute(`INSERT INTO roles (name, slug) VALUES
      ('SoCo Admin','admin'), ('Key Account Manager','kam'), ('School Principal','principal')
      ON DUPLICATE KEY UPDATE slug = VALUES(slug)`);
    await db.ensureSchoolWorkflows(conn);
    await db.ensureRuntimeTables(conn);
  }

  const [[year]] = await conn.execute('SELECT id FROM academic_years WHERE is_current = 1 LIMIT 1');
  if (!year) {
    const label = process.env.SOCO_INITIAL_ACADEMIC_YEAR || '';
    if (!/^\d{4}-\d{4}$/.test(label) || Number(label.slice(5)) !== Number(label.slice(0, 4)) + 1) {
      throw new Error('Set SOCO_INITIAL_ACADEMIC_YEAR to consecutive years, for example 2027-2028.');
    }
    await conn.execute(`INSERT INTO academic_years (year_label, start_date, end_date, is_current) VALUES (?, ?, ?, 1)
      ON DUPLICATE KEY UPDATE is_current = 1`, [label, label.slice(0, 4) + '-04-01', label.slice(5) + '-03-31']);
  }
  if (!existing) await conn.execute('INSERT INTO schema_migrations (version) VALUES (?)', [config.schemaVersion]);
  console.log('Database schema ready:', config.schemaVersion);
}

async function bootstrap(conn) {
  const [[existing]] = await conn.query("SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.slug='admin' LIMIT 1");
  if (existing) {
    console.log('An administrator already exists.');
    return;
  }
  const username = (process.env.SOCO_ADMIN_USER || '').trim();
  const email = (process.env.SOCO_ADMIN_EMAIL || '').trim();
  const password = process.env.SOCO_ADMIN_PASS || '';
  if (!/^[a-zA-Z0-9_.-]{3,50}$/.test(username) || !isValidEmail(email) || email.length > 150 ||
      password.length < 12 || password.length > 128 || password === 'Admin@123') {
    throw new Error('Set a valid SOCO_ADMIN_USER, SOCO_ADMIN_EMAIL and a unique SOCO_ADMIN_PASS of at least 12 characters.');
  }
  const [result] = await conn.execute(`INSERT INTO users (role_id, full_name, username, email, password_hash)
    SELECT id, 'SoCo Operations Admin', ?, ?, ? FROM roles WHERE slug = 'admin'`, [username, email, hashPassword(password)]);
  if (!result.affectedRows) throw new Error('Run the migration job before creating the first administrator.');
  console.log('Initial administrator created.');
}

async function prune(conn) {
  for (const sql of [
    'DELETE FROM web_sessions WHERE expires_at <= UTC_TIMESTAMP() LIMIT 1000',
    'DELETE FROM login_attempts WHERE minute_start < FLOOR(UNIX_TIMESTAMP() / 60) - 10 LIMIT 1000',
  ]) {
    for (let batch = 0; batch < 30; batch++) {
      const [result] = await conn.query(sql);
      if (result.affectedRows < 1000) break;
    }
  }
  console.log('Expired authentication data pruned.');
}

async function main() {
  const command = process.argv[2];
  if (!['migrate', 'bootstrap', 'prune'].includes(command)) throw new Error('Choose migrate, bootstrap or prune.');
  const conn = await mysql.createConnection({ ...config.db, multipleStatements: command === 'migrate' });
  try {
    if (command === 'prune') return await prune(conn);
    const [[lock]] = await conn.execute("SELECT GET_LOCK(SHA2(CONCAT('soco-schema:', DATABASE()), 256), 30) AS acquired");
    if (Number(lock.acquired) !== 1) throw new Error('The database migration lock could not be acquired.');
    if (command === 'migrate') await migrate(conn);
    else await bootstrap(conn);
  } finally {
    await conn.end();
  }
}

main().catch(error => {
  console.error('Database job failed:', error.code || error.message);
  process.exitCode = 1;
});
