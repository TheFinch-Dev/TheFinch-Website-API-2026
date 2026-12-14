-- Adds the reviewed, non-executable structured code-editor capability. Existing
-- CMS designers gain this new capability and individual draft editing; publishing
-- remains a separately assigned permission.
INSERT INTO `Permission` (`key`) VALUES ('cms.code.edit')
ON DUPLICATE KEY UPDATE `key` = VALUES(`key`);

UPDATE `Role`
SET `name` = 'CMS Designer / Developer',
    `description` = 'Build CMS content and reusable designs with the visual and structured code editors. Cannot publish.'
WHERE `key` = 'CMS_DESIGNER';

INSERT IGNORE INTO `RolePermission` (`roleKey`, `permissionKey`)
VALUES ('CMS_DESIGNER', 'cms.blog.edit'), ('CMS_DESIGNER', 'cms.code.edit');
