CREATE TABLE IF NOT EXISTS ls_schedule (
  userId VARCHAR(40) PRIMARY KEY,
  endMinute SMALLINT UNSIGNED NOT NULL DEFAULT 1320,
  FOREIGN KEY(userId) REFERENCES ls_user(id), CHECK(endMinute < 1440)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS ls_shift (
  id CHAR(36) PRIMARY KEY,
  userId VARCHAR(40) NOT NULL,
  started BIGINT NOT NULL,
  planned BIGINT NOT NULL,
  untilAt BIGINT NOT NULL,
  ended BIGINT NULL,
  resting BIGINT NULL,
  restMs BIGINT NOT NULL DEFAULT 0,
  restExtra BIGINT NOT NULL DEFAULT 0,
  reason VARCHAR(40) NOT NULL DEFAULT '',
  stopped SMALLINT NOT NULL DEFAULT 0,
  activeUser VARCHAR(40) AS (IF(ended IS NULL,userId,NULL)) STORED,
  UNIQUE(activeUser), INDEX(ended,untilAt), INDEX(userId,started),
  FOREIGN KEY(userId) REFERENCES ls_user(id),
  CHECK(untilAt>started AND untilAt>=planned AND (ended IS NULL OR ended>=started))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
UPDATE ls_user SET duty='下班' WHERE role='staff' AND bot=0 AND NOT EXISTS (SELECT 1 FROM ls_shift WHERE activeUser=ls_user.id);
