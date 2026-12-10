-- CreateTable
CREATE TABLE `BlogCategory` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `slug` VARCHAR(100) NOT NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `BlogCategory_slug_key`(`slug`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CmsDesign` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `contentType` VARCHAR(20) NOT NULL,
    `defaultFor` VARCHAR(20) NULL,
    `draft` JSON NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 0,
    `publishedRevisionId` VARCHAR(191) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `CmsDesign_defaultFor_key`(`defaultFor`),
    UNIQUE INDEX `CmsDesign_publishedRevisionId_key`(`publishedRevisionId`),
    INDEX `CmsDesign_contentType_kind_updatedAt_idx`(`contentType`, `kind`, `updatedAt`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CmsDesignRevision` (
    `id` VARCHAR(191) NOT NULL,
    `designId` VARCHAR(191) NOT NULL,
    `actorId` VARCHAR(191) NULL,
    `content` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `CmsDesignRevision_designId_createdAt_id_idx`(`designId`, `createdAt`, `id`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `BlogCategory` ADD CONSTRAINT `BlogCategory_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CmsDesign` ADD CONSTRAINT `CmsDesign_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CmsDesign` ADD CONSTRAINT `CmsDesign_publishedRevisionId_fkey` FOREIGN KEY (`publishedRevisionId`) REFERENCES `CmsDesignRevision`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CmsDesignRevision` ADD CONSTRAINT `CmsDesignRevision_designId_fkey` FOREIGN KEY (`designId`) REFERENCES `CmsDesign`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CmsDesignRevision` ADD CONSTRAINT `CmsDesignRevision_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO CmsDesign (id,name,kind,contentType,defaultFor,draft,updatedAt) VALUES ('blog-default','Blog Post','TEMPLATE','BLOG','BLOG','{"schemaVersion":1,"kind":"TEMPLATE","contentType":"BLOG","makeDefault":true,"sections":[{"id":"post-heading","type":"section","layout":"blank","width":"article","spacing":"comfortable","background":"plain","anchor":"","hidden":false,"columns":[{"id":"post-heading-column","blocks":[{"id":"post-heading-title","type":"binding","data":{"field":"title"}},{"id":"post-heading-author","type":"binding","data":{"field":"author"}},{"id":"post-heading-featuredImage","type":"binding","data":{"field":"featuredImage"}}]}]},{"id":"post-article","type":"section","layout":"blank","width":"article","spacing":"comfortable","background":"plain","anchor":"","hidden":false,"columns":[{"id":"post-article-column","blocks":[{"id":"post-article-content","type":"binding","data":{"field":"content"}}]}]}]}',CURRENT_TIMESTAMP(3));
INSERT INTO CmsDesignRevision (id,designId,content) VALUES ('blog-default-initial','blog-default','{"schemaVersion":1,"kind":"TEMPLATE","contentType":"BLOG","makeDefault":true,"sections":[{"id":"post-heading","type":"section","layout":"blank","width":"article","spacing":"comfortable","background":"plain","anchor":"","hidden":false,"columns":[{"id":"post-heading-column","blocks":[{"id":"post-heading-title","type":"binding","data":{"field":"title"}},{"id":"post-heading-author","type":"binding","data":{"field":"author"}},{"id":"post-heading-featuredImage","type":"binding","data":{"field":"featuredImage"}}]}]},{"id":"post-article","type":"section","layout":"blank","width":"article","spacing":"comfortable","background":"plain","anchor":"","hidden":false,"columns":[{"id":"post-article-column","blocks":[{"id":"post-article-content","type":"binding","data":{"field":"content"}}]}]}]}');
UPDATE CmsDesign SET publishedRevisionId='blog-default-initial' WHERE id='blog-default';
INSERT INTO Role (`key`,name) VALUES ('CMS_DESIGNER','Blog Design Editor'),('CMS_DESIGN_PUBLISHER','Blog Design Publisher');
INSERT INTO Permission (`key`) VALUES ('cms.blog.design.edit'),('cms.blog.design.publish');
INSERT INTO RolePermission (roleKey,permissionKey) VALUES
('CMS_DESIGNER','shell.read'),('CMS_DESIGNER','cms.blog.read'),('CMS_DESIGNER','cms.blog.design.edit'),
('CMS_DESIGN_PUBLISHER','shell.read'),('CMS_DESIGN_PUBLISHER','cms.blog.read'),('CMS_DESIGN_PUBLISHER','cms.blog.design.publish');
