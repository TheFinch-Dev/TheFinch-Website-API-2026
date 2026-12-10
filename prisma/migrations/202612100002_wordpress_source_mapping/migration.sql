ALTER TABLE `WordpressBlogSource`
  ADD COLUMN `sourceSite` VARCHAR(190) NOT NULL DEFAULT 'thefinch.design',
  ADD COLUMN `targetPostId` VARCHAR(191) NULL,
  DROP PRIMARY KEY,
  ADD PRIMARY KEY (`sourceSite`, `sourceId`),
  ADD UNIQUE INDEX `WordpressBlogSource_targetPostId_key` (`targetPostId`),
  ADD CONSTRAINT `WordpressBlogSource_targetPostId_fkey` FOREIGN KEY (`targetPostId`) REFERENCES `BlogPost` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
