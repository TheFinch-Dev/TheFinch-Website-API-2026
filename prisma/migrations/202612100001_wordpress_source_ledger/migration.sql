CREATE TABLE `WordpressBlogSource` (
  `sourceId` INTEGER NOT NULL,
  `sourceStatus` VARCHAR(32) NOT NULL,
  `sourceHash` CHAR(64) NOT NULL,
  `source` JSON NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`sourceId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci ENGINE=InnoDB;
