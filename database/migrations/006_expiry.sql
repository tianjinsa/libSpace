ALTER TABLE ls_penalty ADD COLUMN thresholdAt TINYINT NULL,
 ADD INDEX ix_student_ban(userId,revoked,untilAt);
UPDATE ls_penalty SET thresholdAt=JSON_LENGTH(bookings) WHERE thresholdAt IS NULL;
ALTER TABLE ls_claim ADD INDEX ix_task_claim(taskId,status);
ALTER TABLE ls_issue ADD INDEX ix_issue_status(status,target);
ALTER TABLE ls_task ADD INDEX ix_worker_queue(assignee,status,changed);
