-- Requests reserve no stock. Only signed receipts increase inventory.
CREATE TABLE ls_replenishment(
 id CHAR(36) PRIMARY KEY,supplyId VARCHAR(40) NOT NULL,qty INT NOT NULL,purpose VARCHAR(300) NOT NULL,
 userId VARCHAR(40) NOT NULL,created BIGINT NOT NULL,
 status ENUM('待审批','待到货','部分到货','已入库','已退回','已撤回','已终止') NOT NULL,
 decidedBy VARCHAR(40),decidedAt BIGINT,decisionNote VARCHAR(400) NOT NULL DEFAULT '',approvedQty INT,
 closedBy VARCHAR(40),closedAt BIGINT,closeNote VARCHAR(400) NOT NULL DEFAULT '',
 FOREIGN KEY(supplyId) REFERENCES ls_supply(id),FOREIGN KEY(userId) REFERENCES ls_user(id),
 FOREIGN KEY(decidedBy) REFERENCES ls_user(id),FOREIGN KEY(closedBy) REFERENCES ls_user(id),
 INDEX(status,created),INDEX(created),INDEX(userId,created),CHECK(qty BETWEEN 1 AND 5000),
 CHECK(approvedQty IS NULL OR approvedQty BETWEEN 1 AND 5000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
ALTER TABLE ls_receipt ADD COLUMN requisitionId CHAR(36),ADD FOREIGN KEY(requisitionId) REFERENCES ls_replenishment(id),
 ADD COLUMN purchasedOn BIGINT,ADD COLUMN buyer VARCHAR(60),ADD INDEX ix_order_time(purchasedOn);
-- A single transaction can touch several lots in the same millisecond.
ALTER TABLE ls_movement ADD COLUMN entryNo BIGINT NOT NULL AUTO_INCREMENT UNIQUE;
