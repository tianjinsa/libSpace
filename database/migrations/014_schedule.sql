CREATE TABLE ls_shift_default (
  id TINYINT PRIMARY KEY,
  startMinute SMALLINT NOT NULL,
  endMinute SMALLINT NOT NULL,
  CHECK (id=1 AND startMinute>=0 AND startMinute<endMinute AND endMinute<1440)
) ENGINE=InnoDB;
INSERT INTO ls_shift_default VALUES(1,480,1320);
ALTER TABLE ls_schedule ADD COLUMN startMinute SMALLINT UNSIGNED NOT NULL DEFAULT 480;
UPDATE ls_schedule SET startMinute=0 WHERE endMinute<=480;
ALTER TABLE ls_shift ADD COLUMN plannedStart BIGINT NULL, ADD COLUMN scheduleKind VARCHAR(16) NULL,
  ADD INDEX ix_shift_start(started, id);
CREATE TABLE ls_schedule_change (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  userId VARCHAR(40) NULL,
  actor VARCHAR(40) NOT NULL,
  created BIGINT NOT NULL,
  kind VARCHAR(16) NOT NULL,
  startMinute SMALLINT NOT NULL,
  endMinute SMALLINT NOT NULL,
  INDEX (userId,created), INDEX(created),
  FOREIGN KEY (actor) REFERENCES ls_user(id),
  FOREIGN KEY (userId) REFERENCES ls_user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
