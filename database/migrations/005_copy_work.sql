ALTER TABLE ls_copy
 ADD COLUMN shelvingTask CHAR(36) NULL,
 ADD CONSTRAINT fk_copy_shelving_task FOREIGN KEY (shelvingTask) REFERENCES ls_task(id) ON DELETE SET NULL,
 ADD INDEX ix_copy_place(location,status,bookId);
 
-- Returned copies already have an exact assignment. For bulk tasks associate the
-- oldest tasks first, splitting available copies by a running sum of planned units.
UPDATE ls_copy c JOIN ls_task t ON t.copyId=c.id
 SET c.shelvingTask=t.id
 WHERE t.kind='上架' AND c.status='待上架' AND t.status NOT IN ('已完成','已取消');
UPDATE ls_copy dest
 JOIN (
   SELECT id,bookId,status,ROW_NUMBER() OVER (PARTITION BY bookId,status ORDER BY id) AS pos
   FROM ls_copy WHERE status IN ('内部在库','待上架') AND reservedFor IS NULL AND shelvingTask IS NULL
 ) c ON c.id=dest.id
 JOIN (
   SELECT id,bookId,IF(kind='补货','内部在库','待上架') AS sourceStatus,planned,
     SUM(planned) OVER (PARTITION BY bookId,kind ORDER BY created,id) AS upto
   FROM ls_task WHERE kind IN ('上架','补货') AND copyId IS NULL AND status NOT IN ('已完成','已取消')
 ) t ON t.bookId=c.bookId AND t.sourceStatus=c.status AND c.pos<=t.upto AND c.pos>t.upto-t.planned
 SET dest.shelvingTask=t.id;
