SET SESSION default_storage_engine = 'InnoDB';
-- AlterTable
ALTER TABLE `Lead` ADD COLUMN `budget` VARCHAR(160) NOT NULL DEFAULT '',
    ADD COLUMN `contactRole` VARCHAR(120) NOT NULL DEFAULT '',
    ADD COLUMN `contactWebsite` VARCHAR(500) NOT NULL DEFAULT '',
    ADD COLUMN `country` VARCHAR(100) NOT NULL DEFAULT '',
    ADD COLUMN `intent` ENUM('LAUNCH', 'REDESIGN', 'OPTIMISE', 'BUILD') NULL,
    ADD COLUMN `notes` VARCHAR(4000) NOT NULL DEFAULT '',
    ADD COLUMN `ownerId` VARCHAR(191) NULL,
    ADD COLUMN `reportedCampaign` VARCHAR(160) NOT NULL DEFAULT '',
    ADD COLUMN `reportedSource` ENUM('ORGANIC_SEARCH', 'GOOGLE_ADS', 'LINKEDIN', 'DIRECT', 'REFERRAL', 'EMAIL', 'CLUTCH', 'OTHER') NULL,
    ADD COLUMN `status` ENUM('NEW_INQUIRY', 'CONTACTED', 'NURTURE') NOT NULL DEFAULT 'NEW_INQUIRY',
    ADD COLUMN `timeline` VARCHAR(160) NOT NULL DEFAULT '',
    ADD COLUMN `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    ADD COLUMN `version` INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX `Lead_organisationId_workspaceId_websiteId_ownerId_createdAt_idx` ON `Lead`(`organisationId`, `workspaceId`, `websiteId`, `ownerId`, `createdAt`);

-- AddForeignKey
ALTER TABLE `Lead` ADD CONSTRAINT `Lead_ownerId_fkey` FOREIGN KEY (`ownerId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;


-- Preserve legacy salesperson visibility when moving from creator to assigned owner.
UPDATE `Lead` SET `ownerId` = `createdById`, `updatedAt` = `createdAt`;
INSERT INTO `Permission` (`key`) VALUES ('crm.leads.update');
INSERT INTO `RolePermission` (`roleKey`, `permissionKey`) VALUES ('CRM_MANAGER', 'crm.leads.update');
-- Owner-approved: Salespeople now have read-only Lead access.
DELETE FROM `RolePermission` WHERE `roleKey` = 'SALESPERSON' AND `permissionKey` = 'crm.leads.create';
