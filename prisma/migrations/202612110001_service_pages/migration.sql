CREATE TABLE `ServicePage` (
  `id` VARCHAR(191) NOT NULL,
  `title` VARCHAR(200) NOT NULL,
  `slug` VARCHAR(160) NOT NULL,
  `draft` JSON NOT NULL,
  `version` INTEGER NOT NULL DEFAULT 0,
  `createdById` VARCHAR(191) NOT NULL,
  `publishedRevisionId` VARCHAR(191) NULL,
  `firstPublishedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `ServicePage_slug_key` (`slug`),
  UNIQUE INDEX `ServicePage_publishedRevisionId_key` (`publishedRevisionId`),
  INDEX `ServicePage_updatedAt_id_idx` (`updatedAt`, `id`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `ServiceRevision` (
  `id` VARCHAR(191) NOT NULL,
  `serviceId` VARCHAR(191) NOT NULL,
  `actorId` VARCHAR(191) NOT NULL,
  `content` JSON NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `ServiceRevision_serviceId_createdAt_id_idx` (`serviceId`, `createdAt`, `id`),
  PRIMARY KEY (`id`),
  CONSTRAINT `ServiceRevision_serviceId_fkey` FOREIGN KEY (`serviceId`) REFERENCES `ServicePage`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
