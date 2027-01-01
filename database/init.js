'use strict';

/**
 * SoCo Portal - MySQL Database Initializer (Node.js + mysql2)
 * Usage:
 *   npm run db:init   -> Creates schema + clean Production SoCo Admin account
 *   npm run db:demo   -> Creates schema + loads separate realistic demo dataset
 */

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const config = require('../src/config');
const { hashPassword } = require('../src/security');

async function main() {
  if (config.production) throw new Error('Use the production migration and bootstrap jobs.');
  const loadDemo = process.argv.includes('--demo');
  const adminUsername = process.env.SOCO_ADMIN_USER || 'admin';
  const adminPassword = process.env.SOCO_ADMIN_PASS || 'Admin@123';

  console.log(`Connecting to MySQL at ${config.db.host}:${config.db.port} as "${config.db.user}"...`);

  const conn = await mysql.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    multipleStatements: true,
  });

  try {
    // 1. Run Production Schema
    const schemaSql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
    await conn.query(schemaSql);
    console.log('✓ Production database schema imported successfully.');

    await conn.query(`USE \`${config.db.database}\``);

    const db = require('../src/db');
    await db.ensureSchoolWorkflows(conn);
    await db.ensureRuntimeTables(conn);

    // 2. Create/update Production Admin account with Node crypto.scrypt hash
    const [[adminRole]] = await conn.query("SELECT id FROM roles WHERE slug = 'admin' LIMIT 1");
    await conn.execute(
      `INSERT INTO users (role_id, school_id, full_name, username, email, password_hash, is_active)
       VALUES (?, NULL, 'SoCo Operations Admin', ?, 'admin@soco.in', ?, 1)
       ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), is_active = 1`,
      [adminRole.id, adminUsername, hashPassword(adminPassword)]
    );
    console.log(`✓ SoCo Admin configured: username="${adminUsername}" password="${adminPassword}"`);

    // 3. Optionally load separate Demo Dataset
    if (loadDemo) {
      const demoSql = fs.readFileSync(path.join(__dirname, 'seed_demo.sql'), 'utf8');
      await conn.query(demoSql);

      const demoUsers = [
        ['admin', adminPassword],
        ['kam_rohan', 'Kam@123'],
        ['kam_priya', 'Kam@123'],
        ['principal_abc', 'Principal@123'],
        ['principal_green', 'Principal@123'],
      ];
      for (const [uname, plain] of demoUsers) {
        await conn.execute('UPDATE users SET password_hash = ? WHERE username = ?', [hashPassword(plain), uname]);
      }
      console.log('✓ Demo dataset loaded with scrypt-hashed demo accounts:');
      console.log('    Admin:     admin / ' + adminPassword);
      console.log('    KAM 1:     kam_rohan / Kam@123 (ABC Public School only)');
      console.log('    KAM 2:     kam_priya / Kam@123 (Greenfield Academy only)');
      console.log('    Principal: principal_abc / Principal@123 (ABC Public School only)');
      console.log('    Principal: principal_green / Principal@123 (Greenfield Academy only)');
    }

    console.log('\nDatabase initialization complete. Start the server with: npm start');
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error('Database initialization failed:', err.message);
  console.error('Make sure XAMPP MySQL is running on 127.0.0.1:3306.');
  process.exit(1);
});
