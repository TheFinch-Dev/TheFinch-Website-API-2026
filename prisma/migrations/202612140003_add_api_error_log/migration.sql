CREATE TABLE `ApiErrorLog` (
  `id` CHAR(36) NOT NULL,
  `requestId` VARCHAR(100) NOT NULL,
  `method` VARCHAR(16) NOT NULL,
  `path` VARCHAR(255) NOT NULL,
  `statusCode` INTEGER NOT NULL,
  `errorCode` VARCHAR(64) NOT NULL,
  `message` VARCHAR(500) NOT NULL,
  `stack` TEXT NULL,
  `userId` VARCHAR(191) NULL,
  `contextJson` JSON NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `ApiErrorLog_createdAt_idx` (`createdAt`),
  INDEX `ApiErrorLog_requestId_idx` (`requestId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
