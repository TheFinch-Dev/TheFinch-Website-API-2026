ALTER TABLE `BlogRevision` ADD COLUMN `mediaIndexed` BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE `BlogMediaReference` (
  `revisionId` VARCHAR(191) NOT NULL,
  `mediaId` VARCHAR(43) NOT NULL,
  PRIMARY KEY (`mediaId`, `revisionId`),
  INDEX `BlogMediaReference_revisionId_idx` (`revisionId`),
  CONSTRAINT `BlogMediaReference_revisionId_fkey` FOREIGN KEY (`revisionId`) REFERENCES `BlogRevision` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `BlogMediaAsset` (
  `scope` CHAR(64) NOT NULL,
  `id` VARCHAR(43) NOT NULL,
  `metadata` JSON NOT NULL,
  `createdAt` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`scope`, `id`),
  INDEX `BlogMediaAsset_scope_createdAt_id_idx` (`scope`, `createdAt`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
