CREATE TABLE IF NOT EXISTS ls_machine_pass (
  codeHash CHAR(64) PRIMARY KEY,
  userId VARCHAR(40) NOT NULL,
  operation ENUM('borrow','return') NOT NULL,
  target VARCHAR(48) NOT NULL,
  expires BIGINT NOT NULL,
  FOREIGN KEY(userId) REFERENCES ls_user(id), INDEX(expires)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
