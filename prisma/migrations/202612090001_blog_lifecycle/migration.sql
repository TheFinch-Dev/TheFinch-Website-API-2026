ALTER TABLE `BlogPost`
  ADD COLUMN `trashedAt` DATETIME(3) NULL,
  ADD COLUMN `scheduledAt` DATETIME(3) NULL,
  ADD COLUMN `scheduledById` VARCHAR(191) NULL,
  ADD COLUMN `scheduledContent` JSON NULL,
  ADD COLUMN `scheduleError` VARCHAR(255) NULL,
  ADD INDEX `BlogPost_trashedAt_scheduledAt_idx` (`trashedAt`, `scheduledAt`);
