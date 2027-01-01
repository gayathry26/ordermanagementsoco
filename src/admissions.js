'use strict';

const { cleanDate, todayDate } = require('./httpUtils');

function admissionDate(value) {
  if (value == null || value === '') return null;
  const date = cleanDate(value);
  if (!date || date < '1000-01-01' || date > todayDate()) {
    throw Object.assign(new Error('Enter an actual admission date on or before today.'), { statusCode: 400 });
  }
  return date;
}

async function saveAdmission(conn, studentId, classId, date, actorId) {
  if (!date) return;
  await conn.execute(
    `INSERT INTO student_admissions (student_id, class_id, admission_date, recorded_by)
     VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE admission_date = VALUES(admission_date), recorded_by = VALUES(recorded_by)`,
    [studentId, classId, date, actorId]
  );
}

module.exports = { admissionDate, saveAdmission };
