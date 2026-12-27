-- Existing bookings have no reliable early departure timestamp. Keep it unknown.
ALTER TABLE ls_booking ADD COLUMN finishedAt BIGINT NULL,
 ADD INDEX ix_booking_start (starts,userId);
ALTER TABLE ls_loan ADD INDEX ix_loan_created (created,userId,copyId);
ALTER TABLE ls_task ADD INDEX ix_task_finished (status,changed,simulated,kind);
