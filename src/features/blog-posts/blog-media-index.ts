import { Prisma } from "../../generated/prisma/client.ts";
import { db } from "../../lib/db.ts";
import { blogContent } from "./blog-validation.ts";
import { renderBlog } from "./blog-render.ts";

// Immutable revisions are indexed once. Visibility always uses the live publication pointer.
export async function publicMedia(mediaId: string) {
  while (true) {
    const pending = await db.$queryRaw<{ id: string; content: unknown }[]>`
      SELECT r.id, r.content FROM BlogPost p JOIN BlogRevision r ON r.id = p.publishedRevisionId
      WHERE p.trashedAt IS NULL AND r.mediaIndexed = false LIMIT 25`;
    if (!pending.length) break;
    for (const row of pending) {
      const content = blogContent.parse(
        typeof row.content === "string" ? JSON.parse(row.content) : row.content,
      );
      const sources = [
        ...renderBlog(content).matchAll(/\b(src|srcset)="([^"]*)"/g),
      ].flatMap((match) =>
        match[1] === "src"
          ? [match[2]]
          : match[2].split(",").map((item) => item.trim().split(/\s+/)[0]),
      );
      sources.push(
        ...[
          content.featuredImage,
          content.openGraphImage,
          content.twitterImage,
        ].flatMap((image) => (image ? [image.src] : [])),
      );
      sources.push(
        ...(content.featuredImage?.variants ?? []).map(
          (variant) => variant.src,
        ),
      );
      const ids = [
        ...new Set(
          sources
            .filter((src) =>
              /^\/blog-media\/upload-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(
                src,
              ),
            )
            .map((src) => src.slice("/blog-media/".length)),
        ),
      ];
      await db.$transaction(async (tx) => {
        if (ids.length)
          await tx.$executeRaw(
            Prisma.sql`INSERT INTO BlogMediaReference (mediaId, revisionId) VALUES ${Prisma.join(ids.map((id) => Prisma.sql`(${id}, ${row.id})`))} ON DUPLICATE KEY UPDATE revisionId = VALUES(revisionId)`,
          );
        await tx.$executeRaw`UPDATE BlogRevision SET mediaIndexed = true WHERE id = ${row.id}`;
      });
    }
  }
  const visible = await db.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM BlogMediaReference ref JOIN BlogPost p ON p.publishedRevisionId = ref.revisionId
    WHERE ref.mediaId = ${mediaId} AND p.trashedAt IS NULL LIMIT 1`;
  return visible.length > 0;
}
