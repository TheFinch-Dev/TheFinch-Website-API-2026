-- Custom roles remain direct User -> Role grants. Existing roles are marked as
-- system roles so they can be edited but not deleted.
ALTER TABLE `Role` ADD COLUMN `description` VARCHAR(500) NOT NULL DEFAULT '',
  ADD COLUMN `isSystem` BOOLEAN NOT NULL DEFAULT false;
UPDATE `Role` SET `isSystem` = true
WHERE `key` IN ('SUPER_ADMIN', 'CRM_MANAGER', 'SALESPERSON', 'MARKETING_ANALYST', 'CMS_EDITOR', 'CMS_PUBLISHER', 'CMS_DESIGNER', 'CMS_DESIGN_PUBLISHER');
