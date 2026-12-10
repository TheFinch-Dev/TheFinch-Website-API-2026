SET SESSION default_storage_engine = 'InnoDB';

-- CreateTable
CREATE TABLE `Lead` (
    `id` VARCHAR(191) NOT NULL,
    `organisationId` VARCHAR(191) NOT NULL,
    `websiteId` VARCHAR(191) NOT NULL,
    `workspaceId` VARCHAR(191) NOT NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `submissionId` VARCHAR(36) NOT NULL,
    `fingerprint` CHAR(64) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `email` VARCHAR(191) NOT NULL,
    `phone` VARCHAR(40) NOT NULL DEFAULT '',
    `company` VARCHAR(160) NOT NULL DEFAULT '',
    `service` VARCHAR(120) NOT NULL DEFAULT '',
    `description` TEXT NOT NULL,
    `source` VARCHAR(16) NOT NULL DEFAULT 'MANUAL',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Lead_organisationId_workspaceId_websiteId_createdAt_idx`(`organisationId`, `workspaceId`, `websiteId`, `createdAt`),
    UNIQUE INDEX `Lead_organisationId_submissionId_key`(`organisationId`, `submissionId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Lead` ADD CONSTRAINT `Lead_organisationId_fkey` FOREIGN KEY (`organisationId`) REFERENCES `Organisation`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Lead` ADD CONSTRAINT `Lead_websiteId_fkey` FOREIGN KEY (`websiteId`) REFERENCES `Website`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Lead` ADD CONSTRAINT `Lead_workspaceId_fkey` FOREIGN KEY (`workspaceId`) REFERENCES `Workspace`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Lead` ADD CONSTRAINT `Lead_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- Explicit Ticket 2 rollout; Organisation Admin does not receive CRM permissions.
INSERT IGNORE INTO `Permission` (`key`) VALUES ('crm.leads.read'), ('crm.leads.create'), ('crm.leads.read.team');
INSERT IGNORE INTO `RolePermission` (`roleKey`, `permissionKey`)
SELECT `key`, 'crm.leads.read' FROM `Role` WHERE `key` IN ('CRM_MANAGER', 'SALESPERSON');
INSERT IGNORE INTO `RolePermission` (`roleKey`, `permissionKey`)
SELECT `key`, 'crm.leads.create' FROM `Role` WHERE `key` IN ('CRM_MANAGER', 'SALESPERSON');
INSERT IGNORE INTO `RolePermission` (`roleKey`, `permissionKey`)
SELECT `key`, 'crm.leads.read.team' FROM `Role` WHERE `key` = 'CRM_MANAGER';
