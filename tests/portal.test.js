'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { Script } = require('node:vm');
const { admissionDate } = require('../src/admissions');
const { todayDate } = require('../src/httpUtils');

test('admission dates accept real calendar dates and leave unknown legacy dates empty', () => {
  assert.equal(admissionDate('2024-02-29'), '2024-02-29');
  assert.equal(admissionDate(todayDate()), todayDate());
  assert.equal(admissionDate(''), null);
  assert.equal(admissionDate(undefined), null);
  for (const value of ['2025-02-29', '2024-02-30', '31/12/2025', '9999-01-01', '0999-12-31', 123]) {
    assert.throws(() => admissionDate(value), { statusCode: 400 });
  }
});

test('the portal includes browser scripts in load order and they parse as JavaScript', () => {
  const publicDir = path.resolve(__dirname, '../public');
  const html = readFileSync(path.join(publicDir, 'app.html'), 'utf8');
  const scripts = [...html.matchAll(/<script src="\/(js\/[^"]+)"[^>]*><\/script>/g)].map((match) => match[1]);
  assert.deepEqual(scripts, ['js/api.js', 'js/views.js', 'js/school-workflows.js', 'js/app.js']);
  for (const script of scripts) {
    assert.doesNotThrow(() => new Script(readFileSync(path.join(publicDir, script), 'utf8'), { filename: script }));
  }
});
