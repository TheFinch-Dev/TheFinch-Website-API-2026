ALTER TABLE `BlogMediaAsset` ENGINE = InnoDB;
ALTER TABLE `ApiErrorLog` ENGINE = InnoDB;
ALTER TABLE `BlogMediaReference` ENGINE = InnoDB;

-- MyISAM ignores foreign keys. Remove only orphaned, derived lookup rows before restoring the constraint.
DELETE ref FROM `BlogMediaReference` ref
LEFT JOIN `BlogRevision` revision ON revision.id = ref.revisionId
WHERE revision.id IS NULL;

SET @media_fk_sql = IF(
  EXISTS(SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'BlogMediaReference'
      AND CONSTRAINT_NAME = 'BlogMediaReference_revisionId_fkey'),
  'SELECT 1',
  'ALTER TABLE `BlogMediaReference` ADD CONSTRAINT `BlogMediaReference_revisionId_fkey` FOREIGN KEY (`revisionId`) REFERENCES `BlogRevision` (`id`) ON DELETE CASCADE ON UPDATE CASCADE'
);
PREPARE media_fk_statement FROM @media_fk_sql;
EXECUTE media_fk_statement;
DEALLOCATE PREPARE media_fk_statement;
