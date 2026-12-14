import { Prisma } from "../../generated/prisma/client.ts";
import { db } from "../../lib/db.ts";
import {
  requirePermission,
  hasPermission,
  withAccessChange,
} from "../../lib/access.ts";
import {
  blogListQuery,
  blogQuery,
  reorderBlogInput,
} from "./blog-validation.ts";
import { AccessError } from "../../lib/errors.ts";
import { messages } from "../../lib/messages.ts";
import { enforceRateLimit } from "../../lib/rate-limit.ts";
type PostRow = {
  id: string;
  title: string;
  slug: string;
  version: number;
  position: number;
  publishedRevisionId: string | null;
  updatedAt: Date;
  firstPublishedAt: Date | null;
  trashedAt: Date | null;
  scheduledAt: Date | null;
  scheduleError: string | null;
  author: string | null;
  featuredImage: unknown;
  categories: unknown;
};
const json = (value: unknown, fallback: unknown) =>
  typeof value === "string" ? JSON.parse(value) : (value ?? fallback);
export async function listManagedPosts(userId: string, raw: unknown) {
  const user = await requirePermission(db, userId, "cms.blog.read"),
    input = blogListQuery.parse(raw);
  const filters = [
    input.status === "trash"
      ? Prisma.sql`trashedAt IS NOT NULL`
      : Prisma.sql`trashedAt IS NULL`,
  ];
  if (input.q) filters.push(Prisma.sql`title LIKE ${"%" + input.q + "%"}`);
  if (input.status === "draft")
    filters.push(
      Prisma.sql`publishedRevisionId IS NULL AND scheduledAt IS NULL`,
    );
  if (input.status === "scheduled")
    filters.push(Prisma.sql`scheduledAt IS NOT NULL`);
  if (input.status === "published")
    filters.push(Prisma.sql`publishedRevisionId IS NOT NULL`);
  if (input.author)
    filters.push(
      Prisma.sql`JSON_UNQUOTE(JSON_EXTRACT(draft,'$.author'))=${input.author}`,
    );
  if (input.category)
    filters.push(
      Prisma.sql`JSON_CONTAINS(JSON_EXTRACT(draft,'$.categories'),JSON_OBJECT('id',${input.category}))`,
    );
  if (input.tag)
    filters.push(
      Prisma.sql`JSON_CONTAINS(JSON_EXTRACT(draft,'$.tags'),JSON_QUOTE(${input.tag}))`,
    );
  if (input.month)
    filters.push(
      Prisma.sql`updatedAt>=${new Date(input.month + "-01T00:00:00Z")} AND updatedAt<${new Date(new Date(input.month + "-01T00:00:00Z").setUTCMonth(Number(input.month.slice(5))))}`,
    );
  const where = Prisma.join(filters, " AND ");
  const order = {
    manual: Prisma.sql`position ASC, id ASC`,
    newest: Prisma.sql`createdAt DESC, id DESC`,
    oldest: Prisma.sql`createdAt ASC, id ASC`,
    title: Prisma.sql`title ASC, id ASC`,
  }[input.sort];
  const [
    rows,
    total,
    all,
    published,
    draft,
    scheduled,
    trash,
    authors,
    months,
  ] = await db.$transaction([
    db.$queryRaw<PostRow[]>(
      Prisma.sql`SELECT id,title,slug,version,position,publishedRevisionId,updatedAt,firstPublishedAt,trashedAt,scheduledAt,scheduleError,JSON_UNQUOTE(JSON_EXTRACT(draft,'$.author')) AS author,JSON_EXTRACT(draft,'$.featuredImage') AS featuredImage,JSON_EXTRACT(draft,'$.categories') AS categories FROM BlogPost WHERE ${where} ORDER BY ${order} LIMIT 25 OFFSET ${(input.page - 1) * 25}`,
    ),
    db.$queryRaw<
      {
        n: bigint;
      }[]
    >(Prisma.sql`SELECT COUNT(*) AS n FROM BlogPost WHERE ${where}`),
    db.blogPost.count({ where: { trashedAt: null } }),
    db.blogPost.count({
      where: { trashedAt: null, publishedRevisionId: { not: null } },
    }),
    db.blogPost.count({
      where: { trashedAt: null, publishedRevisionId: null, scheduledAt: null },
    }),
    db.blogPost.count({
      where: { trashedAt: null, scheduledAt: { not: null } },
    }),
    db.blogPost.count({ where: { trashedAt: { not: null } } }),
    db.$queryRaw<
      {
        value: string;
      }[]
    >`SELECT DISTINCT JSON_UNQUOTE(JSON_EXTRACT(draft,'$.author')) AS value FROM BlogPost WHERE trashedAt IS NULL ORDER BY value LIMIT 100`,
    db.$queryRaw<
      {
        value: string;
      }[]
    >`SELECT DISTINCT DATE_FORMAT(updatedAt,'%Y-%m') AS value FROM BlogPost WHERE trashedAt IS NULL ORDER BY value DESC LIMIT 36`,
  ]);
  const sourceRows = rows.length
    ? await db.$queryRaw<
        {
          targetPostId: string;
          sourceStatus: string;
          sourceScheduledAt: string | null;
        }[]
      >(
        Prisma.sql`SELECT targetPostId,sourceStatus,CASE WHEN sourceStatus='future' THEN JSON_UNQUOTE(JSON_EXTRACT(source,'$.post.post_date_gmt')) ELSE NULL END AS sourceScheduledAt FROM WordpressBlogSource WHERE targetPostId IN (${Prisma.join(rows.map((row) => row.id))})`,
      )
    : [];
  const sources = new Map(sourceRows.map((row) => [row.targetPostId, row]));
  return {
    posts: rows.map((row) => ({
      ...row,
      author: row.author ?? "",
      featuredImage: json(row.featuredImage, null),
      categories: json(row.categories, []),
      sourceStatus: sources.get(row.id)?.sourceStatus ?? null,
      sourceScheduledAt: sources.get(row.id)?.sourceScheduledAt ?? null,
      publicPath: "/blog/" + row.slug,
    })),
    total: Number(total[0].n),
    page: input.page,
    counts: { all, published, draft, scheduled, trash },
    authors: authors.filter((item) => item.value),
    months,
    canEdit: hasPermission(user, "cms.blog.edit"),
    canPublish: hasPermission(user, "cms.blog.publish"),
  };
}
export async function listTaxonomy(
  userId: string,
  kind: "categories" | "tags",
  raw: unknown,
) {
  const user = await requirePermission(db, userId, "cms.blog.read"),
    input = blogQuery.parse(raw),
    search = "%" + input.q + "%";
  const categoryFrom = Prisma.sql`FROM BlogCategory category LEFT JOIN (SELECT post.id AS postId,refs.id AS categoryId FROM BlogPost post JOIN JSON_TABLE(post.draft,'$.categories[*]' COLUMNS(id VARCHAR(40) PATH '$.id')) refs WHERE post.trashedAt IS NULL) usageRows ON usageRows.categoryId=category.id WHERE category.name LIKE ${search}`;
  const tagFrom = Prisma.sql`FROM BlogPost post JOIN JSON_TABLE(post.draft,'$.tags[*]' COLUMNS(name VARCHAR(50) PATH '$')) tag WHERE post.trashedAt IS NULL AND tag.name LIKE ${search}`;
  const [items, count] =
    kind === "categories"
      ? await db.$transaction([
          db.$queryRaw<
            {
              id: string;
              name: string;
              slug: string;
              count: bigint;
            }[]
          >(
            Prisma.sql`SELECT category.id,category.name,category.slug,COUNT(DISTINCT usageRows.postId) AS count ${categoryFrom} GROUP BY category.id,category.name,category.slug ORDER BY category.name LIMIT 25 OFFSET ${(input.page - 1) * 25}`,
          ),
          db.blogCategory.count({ where: { name: { contains: input.q } } }),
        ])
      : await db.$transaction([
          db.$queryRaw<
            {
              id: string;
              name: string;
              slug: string;
              count: bigint;
            }[]
          >(
            Prisma.sql`SELECT MIN(tag.name) AS id,MIN(tag.name) AS name,'' AS slug,COUNT(DISTINCT post.id) AS count ${tagFrom} GROUP BY BINARY tag.name ORDER BY MIN(tag.name) LIMIT 25 OFFSET ${(input.page - 1) * 25}`,
          ),
          db.$queryRaw<
            {
              n: bigint;
            }[]
          >(Prisma.sql`SELECT COUNT(DISTINCT BINARY tag.name) AS n ${tagFrom}`),
        ]);
  return {
    items: items.map((item) => ({ ...item, count: Number(item.count) })),
    total: typeof count === "number" ? count : Number(count[0].n),
    page: input.page,
    canEdit: hasPermission(user, "cms.blog.edit"),
  };
}
export async function reorderPosts(userId: string, raw: unknown) {
  const input = reorderBlogInput.parse(raw);
  return withAccessChange(async (tx) => {
    await requirePermission(tx, userId, "cms.blog.publish");
    await enforceRateLimit(tx, `blog-order:${userId}`, 60);
    const post = await tx.blogPost.findUnique({ where: { id: input.id } });
    if (!post) throw new AccessError(messages.notFound, 404, "BLOG_NOT_FOUND");
    if (post.trashedAt)
      throw new AccessError(messages.blogTrashedLocked, 409, "BLOG_TRASHED");
    if (post.version !== input.version)
      throw new AccessError(messages.conflict, 409, "VERSION_CONFLICT");
    const up = input.direction === "up";
    const adjacent = await tx.blogPost.findFirst({
      where: up
        ? {
            trashedAt: null,
            OR: [
              { position: { lt: post.position } },
              { position: post.position, id: { lt: post.id } },
            ],
          }
        : {
            trashedAt: null,
            OR: [
              { position: { gt: post.position } },
              { position: post.position, id: { gt: post.id } },
            ],
          },
      orderBy: [{ position: up ? "desc" : "asc" }, { id: up ? "desc" : "asc" }],
    });
    if (!adjacent) return { updated: false };
    await tx.blogPost.update({
      where: { id: post.id },
      data: { position: adjacent.position, version: { increment: 1 } },
    });
    await tx.blogPost.update({
      where: { id: adjacent.id },
      data: { position: post.position, version: { increment: 1 } },
    });
    await tx.auditEvent.create({
      data: {
        actor: userId,
        action: "blog.order_updated",
        target: post.id,
        details: { direction: input.direction, adjacentId: adjacent.id },
      },
    });
    return { updated: true };
  });
}
