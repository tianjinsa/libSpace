-- A receipt keeps the original invoice name even if the supplier's master name changes.
CREATE TABLE ls_supplier (
 id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 name VARCHAR(100) NOT NULL UNIQUE,
 lastReceived BIGINT NOT NULL,
 INDEX ix_supplier_recent(lastReceived,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT INTO ls_supplier(name,lastReceived) SELECT supplier,MAX(created) FROM ls_receipt GROUP BY supplier;
ALTER TABLE ls_receipt ADD COLUMN supplierId INT UNSIGNED;
UPDATE ls_receipt p JOIN ls_supplier v ON v.name=p.supplier SET p.supplierId=v.id;
ALTER TABLE ls_replenishment ADD UNIQUE KEY uq_request_item(id,supplyId);
ALTER TABLE ls_claim ADD UNIQUE KEY uq_claim_assignment(id,supplyId,taskId);

-- Do not allow linking a receipt, copy or movement to a different item by ID alone.
ALTER TABLE ls_receipt
 MODIFY supplierId INT UNSIGNED NOT NULL,
 DROP INDEX supplier, DROP INDEX supplier_2,
 ADD UNIQUE KEY uq_supplier_book(supplierId,batchNo,bookId),
 ADD UNIQUE KEY uq_supplier_supply(supplierId,batchNo,supplyId),
 ADD INDEX ix_supplier_receipts(supplierId,created),
 ADD UNIQUE KEY uq_receipt_item(id,supplyId),ADD UNIQUE KEY uq_receipt_title(id,bookId),
 ADD CONSTRAINT fk_vendor FOREIGN KEY(supplierId) REFERENCES ls_supplier(id),
 DROP FOREIGN KEY ls_receipt_ibfk_4, DROP INDEX requisitionId,
 ADD CONSTRAINT fk_receipt_request FOREIGN KEY(requisitionId,supplyId) REFERENCES ls_replenishment(id,supplyId),
 ADD CONSTRAINT ck_request_item CHECK (requisitionId IS NULL OR supplyId IS NOT NULL);
ALTER TABLE ls_copy DROP FOREIGN KEY ls_copy_ibfk_3,DROP INDEX receiptId,
 ADD CONSTRAINT fk_copy_title FOREIGN KEY(receiptId,bookId) REFERENCES ls_receipt(id,bookId);
ALTER TABLE ls_movement
 DROP FOREIGN KEY ls_movement_ibfk_4,DROP INDEX receiptId,
 DROP FOREIGN KEY ls_movement_ibfk_5,DROP INDEX claimId,
 ADD CONSTRAINT fk_move_item FOREIGN KEY(receiptId,supplyId) REFERENCES ls_receipt(id,supplyId),
 ADD CONSTRAINT fk_move_assignment FOREIGN KEY(claimId,supplyId,taskId) REFERENCES ls_claim(id,supplyId,taskId),
 ADD CONSTRAINT ck_move_qty CHECK(qty>0 AND (balance IS NULL OR balance>=0)),
 ADD CONSTRAINT ck_move_id CHECK(claimId IS NULL OR taskId IS NOT NULL),
 ADD CONSTRAINT ck_move_delta CHECK(delta=CASE kind WHEN '领用' THEN -qty WHEN '入库' THEN qty WHEN '归还' THEN qty ELSE 0 END),
 DROP INDEX created, ADD INDEX ix_move_time(created,entryNo);
ALTER TABLE ls_loan ADD INDEX ix_loan_returned(returned,id);
