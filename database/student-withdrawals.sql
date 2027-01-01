CREATE TABLE IF NOT EXISTS student_withdrawals (
  student_id INT UNSIGNED NOT NULL,
  exit_date DATE NOT NULL,
  reason ENUM('Left School','TC Issued') NOT NULL,
  tc_number VARCHAR(60) DEFAULT NULL,
  recorded_by INT UNSIGNED DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (student_id),
  FOREIGN KEY (student_id) REFERENCES students (id) ON DELETE RESTRICT,
  FOREIGN KEY (recorded_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
