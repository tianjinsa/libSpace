-- Provenance starts at receipt. Existing inventory has no known vendor or valuation.
ALTER TABLE ls_supply ADD COLUMN category VARCHAR(40) NOT NULL DEFAULT '其他';
UPDATE ls_supply SET category=CASE id
 WHEN 'S01' THEN '家具备件' WHEN 'S02' THEN '电气备件' WHEN 'S03' THEN '照明配件'
 WHEN 'S04' THEN '网络配件' WHEN 'S05' THEN '多媒体配件' WHEN 'S06' THEN '保洁耗材'
 WHEN 'S07' THEN '图书整理耗材' WHEN 'S08' THEN '维修工具' ELSE '其他' END;

CREATE TABLE ls_receipt(
 id CHAR(36) PRIMARY KEY,bookId VARCHAR(40),supplyId VARCHAR(40),
 supplier VARCHAR(100) NOT NULL,batchNo VARCHAR(64) NOT NULL,referenceNo VARCHAR(80) NOT NULL DEFAULT '',
 unitCents INT UNSIGNED NOT NULL,qty INT NOT NULL,remaining INT,
 actor VARCHAR(40) NOT NULL,created BIGINT NOT NULL,note VARCHAR(400) NOT NULL DEFAULT '',
 FOREIGN KEY(bookId) REFERENCES ls_book(id),FOREIGN KEY(supplyId) REFERENCES ls_supply(id),
 FOREIGN KEY(actor) REFERENCES ls_user(id),INDEX(created,id),INDEX(supplyId,created,id),
 UNIQUE(supplier,batchNo,bookId),UNIQUE(supplier,batchNo,supplyId),
 CHECK(qty>0 AND ((bookId IS NOT NULL AND supplyId IS NULL AND remaining IS NULL)
 OR (bookId IS NULL AND supplyId IS NOT NULL AND remaining IS NOT NULL AND remaining BETWEEN 0 AND qty)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
ALTER TABLE ls_copy ADD COLUMN receiptId CHAR(36),ADD FOREIGN KEY(receiptId) REFERENCES ls_receipt(id);
ALTER TABLE ls_claim ADD COLUMN purpose VARCHAR(300) NOT NULL DEFAULT '',
 ADD COLUMN decidedBy VARCHAR(40),ADD COLUMN decidedAt BIGINT,
 ADD COLUMN decisionNote VARCHAR(400) NOT NULL DEFAULT '',ADD COLUMN automatic BOOLEAN,
 ADD COLUMN returnedQty INT NOT NULL DEFAULT 0,ADD CHECK(returnedQty BETWEEN 0 AND qty),
 ADD FOREIGN KEY(decidedBy) REFERENCES ls_user(id),
 ADD INDEX ix_claim_time(created,id),ADD INDEX ix_claim_status(status,created),
 ADD INDEX ix_claim_owner(userId,created),ADD INDEX ix_claim_decision(decidedAt);
UPDATE ls_claim SET returnedQty=qty WHERE status='已归还';
ALTER TABLE ls_movement ADD COLUMN receiptId CHAR(36), ADD COLUMN claimId CHAR(36),
 ADD COLUMN delta INT NOT NULL DEFAULT 0,ADD COLUMN balance INT,ADD COLUMN automatic BOOLEAN,
 ADD COLUMN note VARCHAR(400) NOT NULL DEFAULT '',
 ADD FOREIGN KEY(receiptId) REFERENCES ls_receipt(id),ADD FOREIGN KEY(claimId) REFERENCES ls_claim(id),
 ADD INDEX ix_move_kind(kind,created),ADD INDEX ix_move_supply(supplyId,created);
UPDATE ls_movement SET delta=CASE kind WHEN '入库' THEN qty WHEN '归还' THEN qty WHEN '领用' THEN -qty ELSE 0 END;
-- Only unambiguous matches. Do not invent historical balances, approvers or batch data.
UPDATE ls_movement m JOIN (
 SELECT taskId,supplyId,MIN(id) claimId,MIN(qty) amount FROM ls_claim
 WHERE status IN ('已领用','已归还','已消耗') GROUP BY taskId,supplyId HAVING COUNT(*)=1
) x ON x.taskId=m.taskId AND x.supplyId=m.supplyId AND x.amount=m.qty
 SET m.claimId=x.claimId WHERE m.kind IN ('领用','归还','消耗','撤销消耗');

-- A loss closes an active loan without manufacturing a physical return.
ALTER TABLE ls_loan ADD COLUMN lostAt BIGINT NULL,
 MODIFY COLUMN activeCopy VARCHAR(48) GENERATED ALWAYS AS (IF(returned IS NULL AND lostAt IS NULL,copyId,NULL)) STORED,
 ADD INDEX ix_loan_copy_time(copyId,created);
CREATE TABLE ls_loss(
 loanId CHAR(36) PRIMARY KEY,status ENUM('待核实','待赔付','已免赔','已结清','已找回','已驳回') NOT NULL,
 reporter VARCHAR(40) NOT NULL,created BIGINT NOT NULL,changed BIGINT NOT NULL,
 handler VARCHAR(40) NOT NULL,compensation INT UNSIGNED,fine INT UNSIGNED,version INT NOT NULL DEFAULT 1,
 FOREIGN KEY(loanId) REFERENCES ls_loan(id),FOREIGN KEY(reporter) REFERENCES ls_user(id),
 FOREIGN KEY(handler) REFERENCES ls_user(id),INDEX(status,created),INDEX(changed),INDEX(created)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE ls_loss_event(
 id BIGINT AUTO_INCREMENT PRIMARY KEY,loanId CHAR(36) NOT NULL,actor VARCHAR(40) NOT NULL,
 action VARCHAR(24) NOT NULL,created BIGINT NOT NULL,note VARCHAR(400) NOT NULL,
 compensation INT UNSIGNED,fine INT UNSIGNED,referenceNo VARCHAR(80) NOT NULL DEFAULT '',
 FOREIGN KEY(loanId) REFERENCES ls_loss(loanId),FOREIGN KEY(actor) REFERENCES ls_user(id),INDEX(loanId,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE ls_copy_event(
 id BIGINT AUTO_INCREMENT PRIMARY KEY,copyId VARCHAR(48) NOT NULL,actor VARCHAR(40) NOT NULL,
 action VARCHAR(24) NOT NULL,created BIGINT NOT NULL,note VARCHAR(400) NOT NULL,
 FOREIGN KEY(copyId) REFERENCES ls_copy(id),FOREIGN KEY(actor) REFERENCES ls_user(id),INDEX(copyId,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
