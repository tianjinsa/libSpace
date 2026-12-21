ALTER TABLE ls_task
 ADD COLUMN simulated BOOLEAN NOT NULL DEFAULT FALSE,
 ADD INDEX ix_origin_status(simulated,status,priority,due),
 ADD INDEX ix_task_copy(copyId,status);
 
-- Only infer origin when a simulated reader and the originating action can be linked.
UPDATE ls_task t JOIN ls_user u ON u.id=t.requester SET t.simulated=1 WHERE u.bot=1;
UPDATE ls_task t JOIN ls_loan l ON l.copyId=t.copyId AND l.returned=t.created
 JOIN ls_user u ON u.id=l.userId SET t.simulated=1 WHERE t.kind='上架' AND u.bot=1;
UPDATE ls_task t JOIN ls_copy c ON c.bookId=t.bookId
 JOIN ls_loan l ON l.copyId=c.id AND l.created=t.created
 JOIN ls_user u ON u.id=l.userId SET t.simulated=1 WHERE t.kind='补货' AND u.bot=1;
