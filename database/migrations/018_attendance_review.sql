-- Store the rule that applied on arrival. A null snapshot leaves historical
-- shifts and standalone overtime unclassified, even when the policy changes.
ALTER TABLE ls_shift_default
  ADD COLUMN lateGraceMinutes SMALLINT UNSIGNED NOT NULL DEFAULT 5,
  ADD COLUMN earlyStartMinute SMALLINT UNSIGNED NOT NULL DEFAULT 240,
  ADD COLUMN requirePunchScan BOOLEAN NOT NULL DEFAULT FALSE,
  ADD CONSTRAINT ck_default_grace CHECK (lateGraceMinutes < 1440 AND earlyStartMinute < 1440);
ALTER TABLE ls_schedule_change
  ADD COLUMN lateGraceMinutes SMALLINT UNSIGNED NULL,
  ADD COLUMN earlyStartMinute SMALLINT UNSIGNED NULL,
  ADD COLUMN requirePunchScan BOOLEAN NULL;
ALTER TABLE ls_shift
  ADD COLUMN lateGraceMinutes SMALLINT UNSIGNED NULL,
  ADD COLUMN earlyStartMinute SMALLINT UNSIGNED NULL,
  ADD COLUMN resumed BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN inScanned BOOLEAN NULL,
  ADD COLUMN outScanned BOOLEAN NULL,
  ADD COLUMN isLate TINYINT AS (IF(resumed,NULL,started > plannedStart + lateGraceMinutes * 60000)) STORED,
  ADD CONSTRAINT ck_shift_grace CHECK (lateGraceMinutes < 1440),
  ADD INDEX ix_shift_late_time (isLate, started, id);

-- Early departures and explicitly requested unscanned departures share one
-- review queue. The actual clock-out and work duration survive either verdict.
CREATE TABLE ls_clock_out_review (
  shiftId CHAR(36) PRIMARY KEY,
  kind ENUM('早退','未扫码下班') NOT NULL,
  reason VARCHAR(300) NOT NULL,
  decision ENUM('待审核','合理','不合理') NOT NULL DEFAULT '待审核',
  reviewer VARCHAR(40) NULL,
  reviewedAt BIGINT NULL,
  reviewNote VARCHAR(300) NULL,
  FOREIGN KEY (shiftId) REFERENCES ls_shift(id),
  FOREIGN KEY (reviewer) REFERENCES ls_user(id),
  INDEX ix_review_decision (decision, kind),
  CHECK (CHAR_LENGTH(TRIM(reason)) > 0),
  CHECK ((decision='待审核' AND reviewer IS NULL AND reviewedAt IS NULL AND reviewNote IS NULL)
    OR (decision IN ('合理','不合理') AND reviewer IS NOT NULL AND reviewedAt IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
