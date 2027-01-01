'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { readFileSync } = require('node:fs');
const { createServer } = require('node:net');
const path = require('node:path');
const { after, before, test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const mysql = require('mysql2/promise');
const { hashPassword } = require('../src/security');

const root = path.resolve(__dirname, '..');
const schemaName = 'soco_test_' + randomUUID().replaceAll('-', '');
const schemaIdentifier = '`' + schemaName + '`';
const users = {
  admin: ['admin', 'Admin@123'],
  kam: ['kam_rohan', 'Kam@123'],
  principal: ['principal_abc', 'Principal@123'],
  coordinator: ['workflow_coordinator', 'Coordinator-Test-2026'],
};
const today = new Date().toISOString().slice(0, 10);
const date = days => new Date(Date.parse(today + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);

let db;
let ownsSchema = false;
let server;
let apiUrl;
let admin;
let coordinator;
let school;
let section;
let product;
let trace = '';

async function availablePort() {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  return port;
}

async function request(route, session, { method = 'GET', body, csrf = true } = {}) {
  const response = await fetch(apiUrl + route, {
    method,
    headers: {
      ...(session ? { cookie: session.cookie } : {}),
      ...(session && csrf ? { 'x-csrf-token': session.csrf } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

function expect(result, status) {
  assert.equal(result.status, status, JSON.stringify(result.body));
  return result.body;
}

async function login(role) {
  const [username, password] = users[role];
  const result = await request('/auth/login', null, { method: 'POST', body: { username, password } });
  const credentials = expect(result, 200);
  assert.ok(result.cookie && credentials.csrfToken);
  return { cookie: result.cookie, csrf: credentials.csrfToken, user: credentials.user };
}

async function addStudent(admissionDate) {
  const body = {
    student_name: 'Test student ' + randomUUID().slice(0, 8),
    admission_no: 'QA-' + randomUUID().slice(0, 12),
    section_id: section.id,
    academic_year_id: school.academicYears[0].id,
    admission_date: admissionDate,
  };
  return expect(await request('/schools/101/students', admin, { method: 'POST', body }), 201).student_id;
}

function topUpRequest(studentId, fields = {}) {
  return {
    school_id: 101, student_id: studentId, reason: 'New Admission', request_key: randomUUID(),
    items: [{ product_id: product.id, quantity: 3 }], ...fields,
  };
}

async function createTopUp(body, session = admin) {
  return expect(await request('/top-ups', session, { method: 'POST', body }), 201);
}

async function fixtureDelivery(age) {
  const studentId = await addStudent(date(-30));
  const { order_id: orderId } = await createTopUp(topUpRequest(studentId));
  const [[item]] = await db.execute('SELECT id FROM order_items WHERE order_id = ?', [orderId]);
  expect(await request('/top-ups/items/' + item.id, admin, { method: 'PUT', body: { delivered_quantity: 3 } }), 200);
  await db.execute('UPDATE deliveries SET actual_delivery_date = ? WHERE order_item_id = ?', [date(-age), item.id]);
  return item.id;
}

before(async () => {
  const port = Number(process.env.SOCO_TEST_DB_PORT || 3306);
  const socketPath = process.env.SOCO_TEST_DB_SOCKET || undefined;
  const user = process.env.SOCO_TEST_DB_USER;
  const password = process.env.SOCO_TEST_DB_PASSWORD || '';
  if ((!socketPath && (!process.env.SOCO_TEST_DB_PORT || !Number.isSafeInteger(port) || port < 1 || port > 65535)) || !user) {
    throw new Error('Set SOCO_TEST_DB_USER and a test database port or socket for a dedicated MySQL or MariaDB server.');
  }
  db = await mysql.createConnection({ host: '127.0.0.1', port, socketPath, user, password, multipleStatements: true, dateStrings: true });
  await db.query('CREATE DATABASE ' + schemaIdentifier);
  ownsSchema = true;
  for (const file of ['schema.sql', 'seed_demo.sql']) {
    const sql = readFileSync(path.join(root, 'database', file), 'utf8');
    await db.query(sql.replaceAll('`soco_portal`', schemaIdentifier));
  }
  for (const role of ['admin', 'kam', 'principal']) {
    const [username, plain] = users[role];
    await db.execute('UPDATE users SET password_hash = ? WHERE username = ?', [hashPassword(plain), username]);
  }
  await db.execute('UPDATE users SET password_hash = ? WHERE username = ?', [hashPassword('Principal@123'), 'principal_green']);
  const httpPort = await availablePort();
  apiUrl = 'http://127.0.0.1:' + httpPort + '/api';
  server = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env, HOST: '127.0.0.1', PORT: String(httpPort),
      SOCO_DB_HOST: '127.0.0.1', SOCO_DB_PORT: String(port), SOCO_DB_USER: user,
      SOCO_DB_PASSWORD: password, SOCO_DB_NAME: schemaName, SOCO_DB_SOCKET: socketPath || '',
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const stream of [server.stdout, server.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', chunk => { trace = (trace + chunk).slice(-5000); });
  }
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (server.exitCode !== null) throw new Error('Test portal exited during startup.\n' + trace);
    try {
      const response = await fetch(apiUrl + '/auth/me', { signal: AbortSignal.timeout(500) });
      if (response.status === 401) break;
    } catch {
      // The app waits for MySQL and migrations before listening.
    }
    if (attempt === 119) throw new Error('Test portal did not start.\n' + trace);
    await delay(250);
  }

  admin = await login('admin');
  school = expect(await request('/schools/101', admin), 200);
  section = school.sections[0];
  const catalog = expect(await request('/schools/101/top-up-catalog', admin), 200);
  product = catalog.products[0];
  assert.ok(section && product);
  const [username, coordinatorPassword] = users.coordinator;
  expect(await request('/schools/101/coordinators', admin, { method: 'POST', body: {
    username, password: coordinatorPassword, full_name: 'Workflow Coordinator', email: 'coordinator@example.invalid',
  } }), 201);
  coordinator = await login('coordinator');
}, { timeout: 90000 });

after(async () => {
  if (server?.pid && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  if (db) {
    try {
      if (ownsSchema) await db.query('DROP DATABASE ' + schemaIdentifier);
    } finally {
      await db.end();
    }
  }
});

test('dated admissions are filterable and a TC preserves the record and reduces active strength', async () => {
  const studentId = await addStudent(date(-2));
  const filter = '/roster?school_id=101&class_id=' + section.class_id + '&mode=admissions&from=' + date(-2) + '&to=' + date(-2);
  const before = expect(await request(filter, admin), 200);
  assert.ok(before.students.some(student => student.id === studentId && student.admission_date === date(-2)));
  expect(await request('/schools/101/students/' + studentId + '/withdrawal', admin, {
    method: 'POST', body: { exit_date: today, reason: 'TC Issued', tc_number: 'QA-TC-001' },
  }), 200);
  const after = expect(await request(filter, admin), 200);
  assert.equal(after.totals.active, before.totals.active - 1);
  const exits = expect(await request('/roster?school_id=101&mode=withdrawals&from=' + today + '&to=' + today, admin), 200);
  assert.ok(exits.students.some(student => student.id === studentId && student.exit_date === today && student.tc_number === 'QA-TC-001'));
  expect(await request('/top-ups', admin, { method: 'POST', body: topUpRequest(studentId) }), 409);
});

test('two identical top-up submissions commit one order and changed input conflicts', async () => {
  const studentId = await addStudent(today);
  const body = topUpRequest(studentId);
  const results = await Promise.all([request('/top-ups', admin, { method: 'POST', body }), request('/top-ups', admin, { method: 'POST', body })]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 201], JSON.stringify(results));
  assert.equal(new Set(results.map(result => result.body.order_id)).size, 1);
  assert.equal(results[0].body.due_date, date(30));
  expect(await request('/top-ups', admin, { method: 'POST', body: { ...body, items: [{ product_id: product.id, quantity: 2 }] } }), 409);
});

test('partial top-up handovers reject overdelivery and become overdue only after the due date', async () => {
  const studentId = await addStudent(today);
  const { order_id: orderId } = await createTopUp(topUpRequest(studentId), coordinator);
  const [[item]] = await db.execute('SELECT id FROM order_items WHERE order_id = ?', [orderId]);
  const handover = delivered_quantity => request('/top-ups/items/' + item.id, coordinator, { method: 'PUT', body: { delivered_quantity } });
  expect(await handover(1), 200);
  expect(await handover(0), 400);
  expect(await handover(4), 400);
  await db.execute('UPDATE school_orders SET expected_delivery_date = ? WHERE id = ?', [today, orderId]);
  const pending = expect(await request('/top-ups?status=pending', coordinator), 200).orders.find(order => order.id === orderId);
  assert.equal(pending.delivered, 1);
  assert.equal(pending.pending, 2);
  assert.equal(pending.overdue, false);
  await db.execute('UPDATE school_orders SET expected_delivery_date = ? WHERE id = ?', [date(-1), orderId]);
  assert.ok(expect(await request('/top-ups?status=overdue', coordinator), 200).orders.some(order => order.id === orderId));
  expect(await handover(3), 200);
  const delivered = expect(await request('/top-ups?status=delivered', coordinator), 200).orders.find(order => order.id === orderId);
  assert.equal(delivered.pending, 0);
  assert.equal(delivered.overdue, false);
});

test('school coordinator can see own data and is blocked from another school', async () => {
  assert.equal(coordinator.user.role, 'coordinator');
  for (const route of ['/roster', '/orders', '/measurements', '/deliveries', '/top-ups', '/issues']) {
    expect(await request(route + '?school_id=101', coordinator), 200);
    expect(await request(route + '?school_id=102', coordinator), 403);
  }
  expect(await request('/schools/102/top-up-catalog', coordinator), 403);
  expect(await request('/schools/101/coordinators', coordinator), 403);
  expect(await request('/api-not-present', null), 404);
  expect(await request('/top-ups', null), 401);
  expect(await request('/top-ups', coordinator, { method: 'POST', body: {}, csrf: false }), 403);
});

test('alterations distinguish reporting and resolution deadlines at their boundaries', async () => {
  const [day4, day10, day11] = await Promise.all([4, 10, 11].map(fixtureDelivery));
  const eligible = expect(await request('/issues/eligible-items', coordinator), 200).items.map(item => item.order_item_id);
  assert.ok(eligible.includes(day4) && eligible.includes(day10) && !eligible.includes(day11));
  const followUps = expect(await request('/dashboard', coordinator), 200).alterationFollowUps;
  assert.ok(followUps.some(item => item.order_item_id === day4));
  const report = order_item_id => request('/issues', coordinator, {
    method: 'POST', body: { order_item_id, category: 'Fitting Issue', description: 'Fit verification' },
  });
  const good = expect(await report(day4), 201);
  assert.equal(good.reported_good, true);
  assert.equal(expect(await report(day10), 201).reported_good, false);
  expect(await report(day11), 409);
  await db.execute('UPDATE issues SET reported_date = ? WHERE id = ?', [date(-5), good.issue_id]);
  const currentIssue = async () => expect(await request('/issues', coordinator), 200).issues.find(issue => issue.id === good.issue_id);
  assert.equal(Number((await currentIssue()).resolution_overdue), 1);
  expect(await request('/issues/' + good.issue_id, admin, { method: 'PUT', body: { status: 'Resolved' } }), 200);
  const resolved = await currentIssue();
  assert.equal(resolved.resolution_days, 5);
  assert.equal(Number(resolved.resolution_overdue), 0);
  assert.equal(resolved.resolution_due_date, date(-1));
});

test('a withdrawal date must not precede the actual admission date', async () => {
  const studentId = await addStudent(today);
  expect(await request('/schools/101/students/' + studentId + '/withdrawal', admin, {
    method: 'POST', body: { exit_date: date(-1), reason: 'Left School' },
  }), 409);
});

test('a KAM without issue-view permission cannot see eligible alteration items', async () => {
  const itemId = await fixtureDelivery(2);
  await db.execute('UPDATE kam_school_permissions SET can_view_issues = 0 WHERE school_id = ? AND kam_user_id = (SELECT id FROM users WHERE username = ?)', [101, users.kam[0]]);
  const kam = await login('kam');
  assert.equal(expect(await request('/issues', kam), 200).issues.length, 0);
  const eligible = expect(await request('/issues/eligible-items', kam), 200).items;
  assert.ok(!eligible.some(item => item.order_item_id === itemId), 'A delivered item from a restricted school was returned.');
});
