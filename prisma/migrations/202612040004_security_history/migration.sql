CREATE TABLE `LoginHistory` (
 `id` BIGINT NOT NULL AUTO_INCREMENT, `userId` VARCHAR(191) NOT NULL,
 `loggedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `ipAddress` VARCHAR(45) NULL,
 `userAgent` VARCHAR(512) NULL, `browser` VARCHAR(40) NOT NULL, `operatingSystem` VARCHAR(40) NOT NULL, `device` VARCHAR(16) NOT NULL,
 PRIMARY KEY (`id`), INDEX `LoginHistory_userId_id_idx` (`userId`, `id`),
 CONSTRAINT `LoginHistory_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `PasswordHistory` (
 `id` BIGINT NOT NULL AUTO_INCREMENT, `userId` VARCHAR(191) NOT NULL, `passwordHash` TEXT NULL,
 `reason` VARCHAR(20) NOT NULL, `changedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 PRIMARY KEY (`id`), INDEX `PasswordHistory_userId_id_idx` (`userId`, `id`),
 CONSTRAINT `PasswordHistory_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
-- Existing credential baseline only; this does not reconstruct older changes.
INSERT INTO `PasswordHistory` (`userId`, `passwordHash`, `reason`, `changedAt`)
SELECT `userId`, `password`, 'BASELINE', `updatedAt` FROM `AuthAccount` WHERE `providerId` = 'credential' AND `password` IS NOT NULL;
