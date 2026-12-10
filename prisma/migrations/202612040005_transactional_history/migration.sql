-- Correct only the new history tables; do not alter the server default or older migrations.
-- Remove only unowned history (temporary fixtures left before cascade was enforced).
DELETE h FROM `LoginHistory` h LEFT JOIN `User` u ON u.id=h.userId WHERE u.id IS NULL;
ALTER TABLE `LoginHistory` ENGINE=InnoDB;
SET @finch_history_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND LOWER(TABLE_NAME)=LOWER('LoginHistory') AND LOWER(CONSTRAINT_NAME)=LOWER('LoginHistory_userId_fkey'));
SET @finch_history_sql = IF(@finch_history_fk > 0, 'SELECT 1', 'ALTER TABLE `LoginHistory` ADD CONSTRAINT `LoginHistory_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE');
PREPARE finch_history_statement FROM @finch_history_sql;
EXECUTE finch_history_statement;
DEALLOCATE PREPARE finch_history_statement;

-- Remove only unowned history (temporary fixtures left before cascade was enforced).
DELETE h FROM `PasswordHistory` h LEFT JOIN `User` u ON u.id=h.userId WHERE u.id IS NULL;
ALTER TABLE `PasswordHistory` ENGINE=InnoDB;
SET @finch_history_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND LOWER(TABLE_NAME)=LOWER('PasswordHistory') AND LOWER(CONSTRAINT_NAME)=LOWER('PasswordHistory_userId_fkey'));
SET @finch_history_sql = IF(@finch_history_fk > 0, 'SELECT 1', 'ALTER TABLE `PasswordHistory` ADD CONSTRAINT `PasswordHistory_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE');
PREPARE finch_history_statement FROM @finch_history_sql;
EXECUTE finch_history_statement;
DEALLOCATE PREPARE finch_history_statement;

