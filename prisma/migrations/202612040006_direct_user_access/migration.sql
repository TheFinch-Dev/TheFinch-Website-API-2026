-- Owner-approved development restructure. Applied migrations remain immutable.
-- Suspension is conservative if any previous membership was suspended.
ALTER TABLE `User` ADD COLUMN `status` ENUM('ACTIVE', 'SUSPENDED') NOT NULL DEFAULT 'ACTIVE';
UPDATE User u SET status = 'SUSPENDED' WHERE EXISTS (SELECT 1 FROM Membership m WHERE m.userId = u.id AND m.status = 'SUSPENDED');
-- Rename the administrator role; foreign keys cascade the key update.
UPDATE Role SET `key` = 'SUPER_ADMIN', name = 'Super Admin' WHERE `key` = 'ORG_ADMIN';
-- scope.read was exclusive to the removed scope-read endpoint.
DELETE FROM RolePermission WHERE permissionKey = 'scope.read';
DELETE FROM Permission WHERE `key` = 'scope.read';
-- DropForeignKey
ALTER TABLE `AuditEvent` DROP FOREIGN KEY `AuditEvent_organisationId_fkey`;

-- DropForeignKey
ALTER TABLE `Invitation` DROP FOREIGN KEY `Invitation_organisationId_fkey`;

-- DropForeignKey
ALTER TABLE `Invitation` DROP FOREIGN KEY `Invitation_websiteId_fkey`;

-- DropForeignKey
ALTER TABLE `Invitation` DROP FOREIGN KEY `Invitation_workspaceId_fkey`;

-- DropForeignKey
ALTER TABLE `Lead` DROP FOREIGN KEY `Lead_organisationId_fkey`;

-- DropForeignKey
ALTER TABLE `Lead` DROP FOREIGN KEY `Lead_websiteId_fkey`;

-- DropForeignKey
ALTER TABLE `Lead` DROP FOREIGN KEY `Lead_workspaceId_fkey`;

-- DropForeignKey
ALTER TABLE `Membership` DROP FOREIGN KEY `Membership_organisationId_fkey`;

-- DropForeignKey
ALTER TABLE `Membership` DROP FOREIGN KEY `Membership_userId_fkey`;

-- DropForeignKey
ALTER TABLE `RoleAssignment` DROP FOREIGN KEY `RoleAssignment_membershipId_fkey`;

-- DropForeignKey
ALTER TABLE `RoleAssignment` DROP FOREIGN KEY `RoleAssignment_websiteId_fkey`;

-- DropForeignKey
ALTER TABLE `RoleAssignment` DROP FOREIGN KEY `RoleAssignment_workspaceId_fkey`;

-- DropForeignKey
ALTER TABLE `Website` DROP FOREIGN KEY `Website_organisationId_fkey`;

-- DropForeignKey
ALTER TABLE `Workspace` DROP FOREIGN KEY `Workspace_organisationId_fkey`;

-- DropForeignKey
ALTER TABLE `WorkspaceWebsite` DROP FOREIGN KEY `WorkspaceWebsite_websiteId_fkey`;

-- DropForeignKey
ALTER TABLE `WorkspaceWebsite` DROP FOREIGN KEY `WorkspaceWebsite_workspaceId_fkey`;

-- DropIndex
DROP INDEX `AuditEvent_organisationId_createdAt_idx` ON `AuditEvent`;

-- DropIndex
DROP INDEX `Invitation_organisationId_pendingEmail_key` ON `Invitation`;

-- DropIndex
DROP INDEX `Invitation_websiteId_fkey` ON `Invitation`;

-- DropIndex
DROP INDEX `Invitation_workspaceId_fkey` ON `Invitation`;

-- DropIndex
DROP INDEX `Lead_organisationId_submissionId_key` ON `Lead`;

-- DropIndex
DROP INDEX `Lead_organisationId_workspaceId_websiteId_createdAt_idx` ON `Lead`;

-- DropIndex
DROP INDEX `Lead_organisationId_workspaceId_websiteId_ownerId_createdAt_idx` ON `Lead`;

-- DropIndex
DROP INDEX `Lead_websiteId_fkey` ON `Lead`;

-- DropIndex
DROP INDEX `Lead_workspaceId_fkey` ON `Lead`;

-- DropIndex
DROP INDEX `RoleAssignment_membershipId_roleKey_scopeKey_key` ON `RoleAssignment`;

-- DropIndex
DROP INDEX `RoleAssignment_websiteId_fkey` ON `RoleAssignment`;

-- DropIndex
DROP INDEX `RoleAssignment_workspaceId_fkey` ON `RoleAssignment`;

-- AlterTable
ALTER TABLE `AuditEvent` DROP COLUMN `organisationId`;

-- AlterTable
ALTER TABLE `Invitation` DROP COLUMN `organisationId`,
    DROP COLUMN `websiteId`,
    DROP COLUMN `workspaceId`,
    ADD COLUMN `bootstrapKey` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `Lead` DROP COLUMN `organisationId`,
    DROP COLUMN `websiteId`,
    DROP COLUMN `workspaceId`;

-- Preserve direct user grants before dropping memberships; duplicate identical roles collapse.
ALTER TABLE RoleAssignment ADD COLUMN userId VARCHAR(191) NULL;
UPDATE RoleAssignment a JOIN Membership m ON m.id = a.membershipId SET a.userId = m.userId;
DELETE a FROM RoleAssignment a JOIN RoleAssignment b ON a.userId = b.userId AND a.roleKey = b.roleKey AND a.id > b.id;
ALTER TABLE RoleAssignment MODIFY userId VARCHAR(191) NOT NULL, DROP COLUMN membershipId, DROP COLUMN scopeKey, DROP COLUMN websiteId, DROP COLUMN workspaceId;



-- DropTable
DROP TABLE `Membership`;

-- DropTable
DROP TABLE `Organisation`;

-- DropTable
DROP TABLE `Website`;

-- DropTable
DROP TABLE `Workspace`;

-- DropTable
DROP TABLE `WorkspaceWebsite`;

-- CreateIndex
CREATE INDEX `AuditEvent_createdAt_id_idx` ON `AuditEvent`(`createdAt`, `id`);

-- CreateIndex
CREATE UNIQUE INDEX `Invitation_bootstrapKey_key` ON `Invitation`(`bootstrapKey`);

-- CreateIndex
CREATE UNIQUE INDEX `Invitation_pendingEmail_key` ON `Invitation`(`pendingEmail`);

-- CreateIndex
CREATE UNIQUE INDEX `Lead_submissionId_key` ON `Lead`(`submissionId`);

-- CreateIndex
CREATE INDEX `Lead_createdAt_id_idx` ON `Lead`(`createdAt`, `id`);

-- CreateIndex
CREATE INDEX `Lead_ownerId_createdAt_id_idx` ON `Lead`(`ownerId`, `createdAt`, `id`);

-- CreateIndex
CREATE UNIQUE INDEX `RoleAssignment_userId_roleKey_key` ON `RoleAssignment`(`userId`, `roleKey`);

-- AddForeignKey
ALTER TABLE `RoleAssignment` ADD CONSTRAINT `RoleAssignment_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- Keep the one-time first-admin setup guard after hierarchy removal.
UPDATE Invitation SET bootstrapKey = 'initial' WHERE invitedBy LIKE 'bootstrap:%' ORDER BY createdAt, id LIMIT 1;
