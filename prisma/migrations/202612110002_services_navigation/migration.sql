ALTER TABLE `ServicePage`
  ADD COLUMN `showOnListing` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `listingPosition` INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN `templateAssignment` VARCHAR(160) NOT NULL DEFAULT 'service-default',
  ADD COLUMN `pageLinksTo` VARCHAR(1000) NULL,
  ADD COLUMN `pageLinksToTarget` VARCHAR(32) NULL,
  ADD INDEX `ServicePage_showOnListing_listingPosition_id_idx` (`showOnListing`, `listingPosition`, `id`);

ALTER TABLE `ServiceRevision`
  MODIFY COLUMN `actorId` VARCHAR(191) NULL;

CREATE TABLE `WordpressServiceSource` (
  `sourceSite` VARCHAR(190) NOT NULL,
  `sourceId` INTEGER NOT NULL,
  `sourceType` VARCHAR(32) NOT NULL,
  `targetServiceId` VARCHAR(191) NULL,
  `sourceStatus` VARCHAR(32) NOT NULL,
  `sourceHash` CHAR(64) NOT NULL,
  `source` JSON NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `WordpressServiceSource_targetServiceId_key` (`targetServiceId`),
  PRIMARY KEY (`sourceSite`, `sourceId`),
  CONSTRAINT `WordpressServiceSource_targetServiceId_fkey` FOREIGN KEY (`targetServiceId`) REFERENCES `ServicePage`(`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ServiceType` (
  `id` VARCHAR(191) NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `slug` VARCHAR(120) NOT NULL,
  `description` TEXT NOT NULL,
  `parentId` VARCHAR(191) NULL,
  `frontImage` VARCHAR(1000) NULL,
  `backImage` VARCHAR(1000) NULL,
  `subtitle` TEXT NULL,
  `source` JSON NULL,
  `sourceSite` VARCHAR(190) NULL,
  `sourceId` INTEGER NULL,
  `position` INTEGER NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `ServiceType_slug_key` (`slug`),
  UNIQUE INDEX `ServiceType_sourceSite_sourceId_key` (`sourceSite`, `sourceId`),
  INDEX `ServiceType_parentId_position_name_idx` (`parentId`, `position`, `name`),
  PRIMARY KEY (`id`),
  CONSTRAINT `ServiceType_parentId_fkey` FOREIGN KEY (`parentId`) REFERENCES `ServiceType`(`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ServiceTypeAssignment` (
  `serviceId` VARCHAR(191) NOT NULL,
  `serviceTypeId` VARCHAR(191) NOT NULL,
  `position` INTEGER NOT NULL DEFAULT 0,
  INDEX `ServiceTypeAssignment_serviceTypeId_position_serviceId_idx` (`serviceTypeId`, `position`, `serviceId`),
  PRIMARY KEY (`serviceId`, `serviceTypeId`),
  CONSTRAINT `ServiceTypeAssignment_serviceId_fkey` FOREIGN KEY (`serviceId`) REFERENCES `ServicePage`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ServiceTypeAssignment_serviceTypeId_fkey` FOREIGN KEY (`serviceTypeId`) REFERENCES `ServiceType`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ServiceNavigationGroup` (
  `id` VARCHAR(191) NOT NULL,
  `location` VARCHAR(32) NOT NULL,
  `key` VARCHAR(120) NOT NULL,
  `label` VARCHAR(120) NOT NULL,
  `position` INTEGER NOT NULL DEFAULT 0,
  `sourceSite` VARCHAR(190) NULL,
  `sourceLocationKey` VARCHAR(64) NULL,
  `sourceMenuId` INTEGER NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `ServiceNavigationGroup_location_key_key` (`location`, `key`),
  UNIQUE INDEX `ServiceNavigationGroup_location_sourceSite_sourceMenuId_key` (`location`, `sourceSite`, `sourceMenuId`),
  INDEX `ServiceNavigationGroup_location_position_label_idx` (`location`, `position`, `label`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ServiceNavigationItem` (
  `id` VARCHAR(191) NOT NULL,
  `location` VARCHAR(32) NOT NULL,
  `serviceId` VARCHAR(191) NOT NULL,
  `groupId` VARCHAR(191) NOT NULL,
  `label` VARCHAR(200) NOT NULL,
  `position` INTEGER NOT NULL DEFAULT 0,
  `visible` BOOLEAN NOT NULL DEFAULT true,
  `sourceSite` VARCHAR(190) NULL,
  `sourceMenuItemId` INTEGER NULL,
  `sourceTargetType` VARCHAR(32) NULL,
  `sourceTargetId` INTEGER NULL,
  `sourceUrl` VARCHAR(1000) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `ServiceNavigationItem_location_serviceId_key` (`location`, `serviceId`),
  UNIQUE INDEX `ServiceNavigationItem_location_sourceSite_sourceMenuItemId_key` (`location`, `sourceSite`, `sourceMenuItemId`),
  INDEX `ServiceNavItem_location_group_visible_pos_svc_idx` (`location`, `groupId`, `visible`, `position`, `serviceId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `ServiceNavigationItem_serviceId_fkey` FOREIGN KEY (`serviceId`) REFERENCES `ServicePage`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ServiceNavigationItem_groupId_fkey` FOREIGN KEY (`groupId`) REFERENCES `ServiceNavigationGroup`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
