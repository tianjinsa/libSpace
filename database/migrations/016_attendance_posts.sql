-- Work assignments are independent of skills used to dispatch jobs.
ALTER TABLE ls_user ADD COLUMN workPost VARCHAR(24) NULL;
-- Only the three provisioned demonstration accounts have known initial assignments.
UPDATE ls_user SET workPost=CASE id
 WHEN 'librarian' THEN '图书管理' WHEN 'cleaner' THEN '环境保洁' WHEN 'staff' THEN '设施维修' END
 WHERE role='staff' AND bot=0 AND id IN ('librarian','cleaner','staff');

-- Null distinguishes records predating snapshots. Keep those historical values unknown.
ALTER TABLE ls_shift
 ADD COLUMN workPost VARCHAR(24) NULL,
 ADD INDEX ix_shift_post_time (workPost,started,id);
ALTER TABLE ls_schedule_change
 ADD COLUMN workPost VARCHAR(24) NULL,
 ADD COLUMN previousPost VARCHAR(24) NULL,
 ADD INDEX ix_change_post_time (workPost,created,id);
