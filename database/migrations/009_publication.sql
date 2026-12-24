ALTER TABLE ls_book
  ADD COLUMN publishedYear SMALLINT UNSIGNED NULL,
  ADD COLUMN simulatedYear BOOLEAN NOT NULL DEFAULT FALSE,
  ADD INDEX ix_book_year (publishedYear),
  ADD CONSTRAINT ck_book_year CHECK (publishedYear BETWEEN 1000 AND 9999);

-- Only the original demonstration catalogue receives illustrative years.
UPDATE ls_book
SET publishedYear=2000+MOD(CAST(SUBSTRING(id,3) AS UNSIGNED)*7,27),simulatedYear=TRUE
WHERE id REGEXP '^BK[0-9]{4}$' AND isbn=CONCAT('LS-2026-0',SUBSTRING(id,3))
  AND publisher='智阅大学出版社' AND summary LIKE '本馆模拟馆藏，%';
