-- A single title may have several historical operations but only one current restriction.
-- Retired copies remain physically traceable, even after the shelf reservation is released.
CREATE TABLE ls_book_flow (
 id CHAR(36) PRIMARY KEY,
 bookId VARCHAR(40) NOT NULL,
 kind ENUM('新增','撤藏') NOT NULL,
 stage ENUM('待到货','待上架','已上架','转入内库','已撤单','已重订','待下架','已撤藏','已取消') NOT NULL,
 lockedBook VARCHAR(40) GENERATED ALWAYS AS
   (IF(stage IN ('待到货','待上架','已撤单','待下架','已撤藏'),bookId,NULL)) STORED,
 shelf VARCHAR(48),tier TINYINT NOT NULL,allocated SMALLINT NOT NULL,
 depot VARCHAR(48) NOT NULL,
 planned SMALLINT NOT NULL,reason VARCHAR(300) NOT NULL DEFAULT '',
 actor VARCHAR(40) NOT NULL,created BIGINT NOT NULL,
 receiptId CHAR(36),taskId CHAR(36),handler VARCHAR(40),finished BIGINT,
 UNIQUE KEY uq_book_locked(lockedBook),
 UNIQUE KEY uq_book_flow_task(taskId),UNIQUE KEY uq_book_flow_receipt(receiptId),
 KEY ix_book_flow_created(created,id), KEY ix_book_flow_stage(stage,created,id),
 FOREIGN KEY(bookId) REFERENCES ls_book(id), FOREIGN KEY(actor) REFERENCES ls_user(id),
 FOREIGN KEY(handler) REFERENCES ls_user(id),FOREIGN KEY(taskId) REFERENCES ls_task(id),
 FOREIGN KEY(receiptId) REFERENCES ls_receipt(id),
 CHECK (planned BETWEEN 0 AND 72 AND tier BETWEEN 1 AND 6 AND allocated BETWEEN 0 AND 72),
 CHECK ((kind='新增' AND stage IN ('待到货','待上架','已上架','转入内库','已撤单','已重订') AND planned>0 AND shelf IS NOT NULL)
     OR (kind='撤藏' AND stage IN ('待下架','已撤藏','已取消') AND receiptId IS NULL)),
 CHECK ((finished IS NULL) = (handler IS NULL)),
 CHECK ((finished IS NULL) = (stage IN ('待到货','待上架','待下架')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
