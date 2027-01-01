CREATE TABLE IF NOT EXISTS student_admissions (
  student_id INT UNSIGNED NOT NULL,
  class_id INT UNSIGNED NOT NULL,
  admission_date DATE NOT NULL,
  recorded_by INT UNSIGNED DEFAULT NULL,
  PRIMARY KEY (student_id),
  KEY idx_admissions_class_date (class_id, admission_date),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE RESTRICT,
  FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS top_up_orders (
  order_id INT UNSIGNED NOT NULL,
  reason ENUM('Existing Student','New Admission') NOT NULL,
  requested_by INT UNSIGNED NOT NULL,
  request_key VARCHAR(80) NOT NULL,
  request_hash CHAR(64) NOT NULL,
  PRIMARY KEY (order_id),
  UNIQUE KEY uq_top_up_request (requested_by, request_key),
  FOREIGN KEY (order_id) REFERENCES school_orders(id) ON DELETE RESTRICT,
  FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS top_up_fulfillment (
  order_item_id INT UNSIGNED NOT NULL,
  delivered_quantity SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (order_item_id),
  FOREIGN KEY (order_item_id) REFERENCES order_items(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO roles (name, slug, description)
VALUES ('Uniform Coordinator', 'coordinator', 'School-scoped uniform operations')
ON DUPLICATE KEY UPDATE slug = VALUES(slug);
