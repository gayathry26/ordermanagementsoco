CREATE TABLE IF NOT EXISTS web_sessions (
  session_hash BINARY(32) NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  csrf_token CHAR(64) NOT NULL,
  expires_at DATETIME NOT NULL,
  PRIMARY KEY (session_hash),
  KEY idx_web_sessions_expiry (expires_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS login_attempts (
  user_id INT UNSIGNED NOT NULL,
  minute_start BIGINT UNSIGNED NOT NULL,
  attempts SMALLINT UNSIGNED NOT NULL,
  PRIMARY KEY (user_id, minute_start),
  KEY idx_login_attempts_minute (minute_start),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;
