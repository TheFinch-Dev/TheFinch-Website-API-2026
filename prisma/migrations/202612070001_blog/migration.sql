-- CreateTable
CREATE TABLE `BlogPost` (
    `id` VARCHAR(191) NOT NULL,
    `slug` VARCHAR(160) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `draft` JSON NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 0,
    `publishedRevisionId` VARCHAR(191) NULL,
    `firstPublishedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `BlogPost_slug_key`(`slug`),
    UNIQUE INDEX `BlogPost_publishedRevisionId_key`(`publishedRevisionId`),
    INDEX `BlogPost_updatedAt_id_idx`(`updatedAt`, `id`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BlogRevision` (
    `id` VARCHAR(191) NOT NULL,
    `postId` VARCHAR(191) NOT NULL,
    `actorId` VARCHAR(191) NOT NULL,
    `content` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `BlogRevision_postId_createdAt_id_idx`(`postId`, `createdAt`, `id`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `BlogPost` ADD CONSTRAINT `BlogPost_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BlogPost` ADD CONSTRAINT `BlogPost_publishedRevisionId_fkey` FOREIGN KEY (`publishedRevisionId`) REFERENCES `BlogRevision`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `BlogRevision` ADD CONSTRAINT `BlogRevision_postId_fkey` FOREIGN KEY (`postId`) REFERENCES `BlogPost`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BlogRevision` ADD CONSTRAINT `BlogRevision_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- Approved CMS grants only; existing CRM and administrator grants remain unchanged.
INSERT INTO Role (`key`, name) VALUES ('CMS_EDITOR','CMS Editor'),('CMS_PUBLISHER','CMS Publisher') ON DUPLICATE KEY UPDATE `key`=VALUES(`key`);
INSERT INTO Permission (`key`) VALUES ('cms.blog.read'),('cms.blog.edit'),('cms.blog.publish') ON DUPLICATE KEY UPDATE `key`=VALUES(`key`);
INSERT INTO RolePermission (roleKey,permissionKey) VALUES ('CMS_EDITOR','cms.blog.read'),('CMS_EDITOR','cms.blog.edit'),('CMS_PUBLISHER','cms.blog.read'),('CMS_PUBLISHER','cms.blog.publish');
