ALTER TABLE `BlogPost` ADD COLUMN `position` INTEGER NOT NULL DEFAULT 0;
UPDATE `BlogPost` AS post
JOIN (
  SELECT `id`, ROW_NUMBER() OVER (ORDER BY `firstPublishedAt` DESC, `createdAt` DESC, `id` DESC) AS ordinal
  FROM `BlogPost`
) AS ordered ON ordered.id = post.id
SET post.position = ordered.ordinal;
CREATE INDEX `BlogPost_position_id_idx` ON `BlogPost`(`position`, `id`);
