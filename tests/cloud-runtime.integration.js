'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const path = require('node:path');
const { test } = require('node:test');
const mysql = require('mysql2/promise');

const root = path.join(__dirname, '..');

function run(args, env) {
  const child = spawn(process.execPath, args, { cwd: root, env });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const done = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', code => resolve({ code, output }));
  });
  return { child, done };
}

test('production jobs are repeatable and two replicas share login and logout',
  { skip: !process.env.SOCO_TEST_DB_PORT && !process.env.SOCO_TEST_DB_SOCKET, timeout: 120000 }, async () => {
    const dbOptions = {
      host: '127.0.0.1',
      port: Number(process.env.SOCO_TEST_DB_PORT || 3306),
      socketPath: process.env.SOCO_TEST_DB_SOCKET || undefined,
      user: process.env.SOCO_TEST_DB_USER || 'root',
      password: process.env.SOCO_TEST_DB_PASSWORD || '',
    };
    const db = await mysql.createConnection(dbOptions);
    const schema = 'soco_test_cloud_' + randomBytes(8).toString('hex');
    const runtimeUser = 'soco_app_' + randomBytes(8).toString('hex');
    const runtimePassword = randomBytes(20).toString('hex');
    const password = randomBytes(20).toString('hex');
    const replicas = [];
    const env = {
      ...process.env, NODE_ENV: 'production', PORT: '0', HOST: '127.0.0.1',
      SOCO_DB_HOST: dbOptions.host, SOCO_DB_PORT: String(dbOptions.port),
      SOCO_DB_USER: dbOptions.user, SOCO_DB_PASSWORD: dbOptions.password,
      SOCO_DB_NAME: schema, SOCO_DB_SOCKET: dbOptions.socketPath || '',
      SOCO_UPLOADS_BUCKET: 'soco-test-placeholder',
      SOCO_INITIAL_ACADEMIC_YEAR: '2026-2027',
      SOCO_ADMIN_USER: 'runtime_admin', SOCO_ADMIN_EMAIL: 'runtime@example.invalid', SOCO_ADMIN_PASS: password,
    };

    async function startReplica() {
      const { child, done } = run(['server.js'], {
        ...env, SOCO_DB_USER: runtimeUser, SOCO_DB_PASSWORD: runtimePassword,
      });
      replicas.push({ child, done });
      return new Promise((resolve, reject) => {
        const deadline = setTimeout(() => reject(new Error('Replica startup timed out')), 30000);
        child.stdout.on('data', chunk => {
          const match = /listening on port (\d+)/i.exec(chunk.toString());
          if (match) {
            clearTimeout(deadline);
            resolve(`http://127.0.0.1:${match[1]}`);
          }
        });
        done.then(result => {
          clearTimeout(deadline);
          reject(new Error(result.output || 'Replica exited'));
        }, reject);
      });
    }

    try {
      await db.query(`CREATE DATABASE \`${schema}\``);
      await db.query('CREATE USER ?@\'%\' IDENTIFIED BY ?', [runtimeUser, runtimePassword]);
      await db.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON \`${schema}\`.* TO ?@'%'`, [runtimeUser]);
      for (const task of ['migrate', 'migrate', 'bootstrap', 'bootstrap']) {
        const result = await run(['database/cloud.js', task], env).done;
        assert.equal(result.code, 0, result.output);
        assert.ok(!result.output.includes(password));
      }
      const [first, second] = await Promise.all([startReplica(), startReplica()]);
      assert.equal((await fetch(first + '/healthz')).status, 200);
      assert.equal((await fetch(second + '/readyz')).status, 200);
      const login = await fetch(first + '/api/auth/login', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'runtime_admin', password }),
      });
      const loginBody = await login.json();
      assert.equal(login.status, 200, JSON.stringify(loginBody));
      const setCookie = login.headers.get('set-cookie');
      assert.match(setCookie, /; Secure\b/i);
      const cookie = setCookie.split(';', 1)[0];
      const session = await fetch(second + '/api/auth/me', { headers: { cookie } });
      assert.equal(session.status, 200);
      assert.equal((await session.json()).csrfToken, loginBody.csrfToken);
      const logout = await fetch(second + '/api/auth/logout', {
        method: 'POST', headers: { cookie, 'x-csrf-token': loginBody.csrfToken },
      });
      assert.equal(logout.status, 200);
      assert.equal((await fetch(first + '/api/auth/me', { headers: { cookie } })).status, 401);
      const asset = await fetch(first + '/css/style.css', { headers: { 'accept-encoding': 'gzip' } });
      assert.equal(asset.status, 200);
      assert.equal(asset.headers.get('content-encoding'), 'gzip');
      await asset.arrayBuffer();
      const unchanged = await fetch(first + '/css/style.css', { headers: { 'if-none-match': asset.headers.get('etag') } });
      assert.equal(unchanged.status, 304);
    } finally {
      for (const replica of replicas) replica.child.kill();
      await Promise.allSettled(replicas.map(replica => replica.done));
      try {
        await db.query('DROP USER IF EXISTS ?@\'%\'', [runtimeUser]);
      } finally {
        try { await db.query(`DROP DATABASE IF EXISTS \`${schema}\``); } finally { await db.end(); }
      }
    }
  });
