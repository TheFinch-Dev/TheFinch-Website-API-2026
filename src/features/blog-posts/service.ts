import { db } from "../../lib/db.ts";
import {
  requirePermission,
  hasPermission,
  withAccessChange,
} from "../../lib/access.ts";
import { AccessError } from "../../lib/errors.ts";
import { enforceRateLimit } from "../../lib/rate-limit.ts";
import {
  blogContent,
  blogAction,
  blogQuery,
  saveBlog,
  categoryInput,
} from "./blog-validation.ts";
import { resolveBlogContent } from "./blog-designs.ts";
import { cleanContent, renderBlog } from "./blog-render.ts";
import { messages as m } from "../../lib/messages.ts";
import { listManagedPosts } from "./blog-management.ts";
import { htmlWarnings, assertResolvedImages } from "./blog-import.ts";
import { randomUUID } from "node:crypto";
import { publishBlogContent } from "./blog-publication.ts";
import { Prisma } from "../../generated/prisma/client.ts";

const clearSchedule = {
  scheduledAt: null,
  scheduledById: null,
  scheduledContent: Prisma.DbNull,
  scheduleError: null,
} as const;
const snapshot = (value: unknown) =>
  JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([a], [b]) => a.localeCompare(b)),
        )
      : item,
  );

const summary = {
  id: true,
  title: true,
  slug: true,
  version: true,
  updatedAt: true,
  publishedRevisionId: true,
  firstPublishedAt: true,
} as const;
export async function listBlog(userId: string, raw: unknown) {
  return listManagedPosts(userId, raw);
}
export async function getBlog(userId: string, id: string) {
  const user = await requirePermission(db, userId, "cms.blog.read");
  const post = await db.blogPost.findUnique({
    where: { id },
    include: {
      revisions: {
        select: { id: true, createdAt: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 25,
      },
    },
  });
  if (!post) throw new AccessError(m.notFound, 404, "BLOG_NOT_FOUND");
  const content = await resolveBlogContent(
    db,
    blogContent.parse(post.draft),
    "draft",
  );
  const { scheduledContent: _scheduledContent, ...visiblePost } = post;
  return {
    ...visiblePost,
    draft: content,
    html: renderBlog(content),
    canEdit: hasPermission(user, "cms.blog.edit"),
    canPublish: hasPermission(user, "cms.blog.publish"),
    canDesign: hasPermission(user, "cms.blog.design.edit"),
    canPublishDesign: hasPermission(user, "cms.blog.design.publish"),
  };
}
export async function privateBlog(userId: string, slug: string) {
  await requirePermission(db, userId, "cms.blog.read");
  const post = await db.blogPost.findFirst({
    where: {
      slug,
      trashedAt: null,
      publishedRevisionId: null,
      wordpressSource: {
        is: { sourceSite: "thefinch.design", sourceStatus: "private" },
      },
    },
    select: { draft: true },
  });
  if (!post) throw new AccessError(m.notFound, 404, "BLOG_NOT_FOUND");
  const content = await resolveBlogContent(
    db,
    blogContent.parse(post.draft),
    "draft",
  );
  return {
    content,
    html: renderBlog(content),
    private: true,
    publishedAt: null,
  };
}
export async function saveBlogDraft(
  userId: string,
  id: string | undefined,
  raw: unknown,
) {
  const { content: rawContent, version } = saveBlog.parse(raw);
  const warnings = htmlWarnings([
    ...rawContent.sections,
    ...rawContent.templateOverrides.flatMap((item) =>
      item.section ? [item.section] : [],
    ),
  ]);
  const { theme: _theme, ...content } = blogContent.parse(
    cleanContent(rawContent),
  );
  return withAccessChange(async (tx) => {
    await requirePermission(tx, userId, "cms.blog.edit");
    await enforceRateLimit(tx, `blog-save:${userId}`, 60);
    const categories = await tx.blogCategory.findMany({
      where: { id: { in: content.categories.map((category) => category.id) } },
      select: { id: true, name: true, slug: true },
    });
    if (categories.length !== content.categories.length)
      throw new AccessError(m.categoryMissing, 400, "CATEGORY_UNAVAILABLE", {
        "content.categories": [m.categoryMissing],
      });
    content.categories = categories;
    content.tags = [
      ...new Map(content.tags.map((tag) => [tag.toLowerCase(), tag])).values(),
    ];
    await resolveBlogContent(tx, content, "draft");
    const current = id ? await tx.blogPost.findUnique({ where: { id } }) : null;
    if (id && !current)
      throw new AccessError(m.notFound, 404, "BLOG_NOT_FOUND");
    if (current?.trashedAt)
      throw new AccessError(m.blogTrashedLocked, 409, "BLOG_TRASHED");
    const previousResolved = current
      ? await resolveBlogContent(tx, blogContent.parse(current.draft), "draft")
      : null;
    const previous = previousResolved
      ? (({ theme: _theme, ...draft }) => draft)(previousResolved)
      : null;
    const draftChanged = !!previous && snapshot(previous) !== snapshot(content);
    if (current && current.version !== version)
      throw new AccessError(m.conflict, 409, "VERSION_CONFLICT");
    if (!content.slug)
      content.slug =
        current?.slug ??
        (content.title
          .normalize("NFKD")
          .toLowerCase()
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "")
          .slice(0, 160)
          .replace(/-$/, "") ||
          "draft-" + randomUUID());
    if (current?.firstPublishedAt && current.slug !== content.slug)
      throw new AccessError(m.slugLocked, 409, "SLUG_LOCKED", {
        "content.slug": [m.slugLocked],
      });
    if (
      await tx.blogPost.findFirst({
        where: { slug: content.slug, ...(id ? { id: { not: id } } : {}) },
        select: { id: true },
      })
    )
      throw new AccessError(m.slugUsed, 409, "SLUG_TAKEN", {
        "content.slug": [m.slugUsed],
      });
    const post = current
      ? await tx.blogPost.update({
          where: { id: current.id },
          data: {
            title: content.title,
            slug: content.slug,
            draft: content,
            ...(draftChanged ? clearSchedule : {}),
            version: { increment: 1 },
          },
          select: summary,
        })
      : await tx.blogPost.create({
          data: {
            title: content.title,
            slug: content.slug,
            draft: content,
            createdById: userId,
            position:
              ((await tx.blogPost.aggregate({ _max: { position: true } }))._max
                .position ?? 0) + 1,
          },
          select: summary,
        });
    await tx.auditEvent.create({
      data: {
        actor: userId,
        action: "blog.draft_saved",
        target: post.id,
        details: { version: post.version },
      },
    });
    return {
      ...post,
      warnings,
      scheduleCancelled: !!current?.scheduledAt && draftChanged,
    };
  });
}
export async function changeBlog(
  userId: string,
  id: string,
  action: string,
  raw: unknown,
) {
  const input = blogAction.parse(raw);
  if (
    ![
      "publish",
      "unpublish",
      "restore",
      "trash",
      "restore-trash",
      "schedule",
      "cancel-schedule",
    ].includes(action)
  )
    throw new AccessError(m.notFound, 404);
  return withAccessChange(async (tx) => {
    await requirePermission(tx, userId, "cms.blog.publish");
    await enforceRateLimit(tx, `blog-publish:${userId}`, 30);
    const post = await tx.blogPost.findUnique({ where: { id } });
    if (!post) throw new AccessError(m.notFound, 404, "BLOG_NOT_FOUND");
    if (post.version !== input.version)
      throw new AccessError(m.conflict, 409, "VERSION_CONFLICT");
    if (post.trashedAt && action !== "restore-trash")
      throw new AccessError(m.blogTrashedLocked, 409, "BLOG_TRASHED");
    if (action === "restore-trash" && !post.trashedAt)
      throw new AccessError(m.conflict, 409, "VERSION_CONFLICT");
    if (action === "trash") {
      await tx.blogPost.update({
        where: { id },
        data: {
          trashedAt: new Date(),
          publishedRevisionId: null,
          ...clearSchedule,
          version: { increment: 1 },
        },
      });
    } else if (action === "restore-trash") {
      await tx.blogPost.update({
        where: { id },
        data: {
          trashedAt: null,
          publishedRevisionId: null,
          ...clearSchedule,
          version: { increment: 1 },
        },
      });
    } else if (action === "cancel-schedule") {
      await tx.blogPost.update({
        where: { id },
        data: { ...clearSchedule, version: { increment: 1 } },
      });
    } else if (action === "schedule") {
      const when = input.scheduledAt ? new Date(input.scheduledAt) : null;
      if (
        !when ||
        !Number.isFinite(when.getTime()) ||
        when.getTime() <= Date.now()
      )
        throw new AccessError(m.blogScheduleInvalid, 400, "SCHEDULE_INVALID", {
          scheduledAt: [m.blogScheduleInvalid],
        });
      const content = await resolveBlogContent(
        tx,
        cleanContent(blogContent.parse(post.draft)),
        "published",
      );
      assertResolvedImages([
        ...content.sections,
        ...(content.theme?.sections ?? []),
      ]);
      publishBlogContent.parse(content);
      if (content.featuredImage && !content.featuredImage.src)
        throw new AccessError(m.imageUnresolved, 409, "UNRESOLVED_IMAGES");
      await tx.blogPost.update({
        where: { id },
        data: {
          scheduledAt: when,
          scheduledById: userId,
          scheduledContent: content,
          scheduleError: null,
          version: { increment: 1 },
        },
      });
    } else if (action === "restore") {
      const revision = await tx.blogRevision.findFirst({
        where: { id: input.revisionId ?? "", postId: id },
      });
      if (!revision)
        throw new AccessError(m.notFound, 404, "REVISION_NOT_FOUND");
      const content = blogContent.parse(revision.content);
      await tx.blogPost.update({
        where: { id },
        data: {
          draft: content,
          title: content.title,
          ...clearSchedule,
          version: { increment: 1 },
        },
      });
    } else if (action === "publish") {
      const content = await resolveBlogContent(
        tx,
        cleanContent(blogContent.parse(post.draft)),
        "published",
      );
      assertResolvedImages([
        ...content.sections,
        ...(content.theme?.sections ?? []),
      ]);
      publishBlogContent.parse(content);
      if (content.featuredImage && !content.featuredImage.src)
        throw new AccessError(m.imageUnresolved, 409, "UNRESOLVED_IMAGES");
      const revision = await tx.blogRevision.create({
        data: { postId: id, actorId: userId, content },
      });
      await tx.blogPost.update({
        where: { id },
        data: {
          publishedRevisionId: revision.id,
          firstPublishedAt: post.firstPublishedAt ?? new Date(),
          ...clearSchedule,
          version: { increment: 1 },
        },
      });
    } else
      await tx.blogPost.update({
        where: { id },
        data: {
          publishedRevisionId: null,
          ...clearSchedule,
          version: { increment: 1 },
        },
      });
    await tx.auditEvent.create({
      data: {
        actor: userId,
        action: `blog.${action}`,
        target: id,
        details: {
          previousRevisionId: post.publishedRevisionId,
          restoredRevisionId: input.revisionId ?? null,
        },
      },
    });
    return { id };
  });
}

export async function runDueBlogSchedules(now = new Date()) {
  const due = await db.blogPost.findMany({
    where: { trashedAt: null, scheduledAt: { lte: now } },
    select: { id: true },
    orderBy: { scheduledAt: "asc" },
    take: 50,
  });
  for (const item of due)
    await withAccessChange(async (tx) => {
      const post = await tx.blogPost.findUnique({ where: { id: item.id } });
      if (
        !post ||
        post.trashedAt ||
        !post.scheduledAt ||
        post.scheduledAt > now ||
        !post.scheduledById ||
        !post.scheduledContent
      )
        return;
      try {
        await requirePermission(tx, post.scheduledById, "cms.blog.publish");
      } catch (error) {
        if (!(error instanceof AccessError)) throw error;
        await tx.blogPost.update({
          where: { id: post.id },
          data: {
            ...clearSchedule,
            scheduleError: m.blogSchedulePermission,
            version: { increment: 1 },
          },
        });
        await tx.auditEvent.create({
          data: {
            actor: post.scheduledById,
            action: "blog.schedule_failed",
            target: post.id,
            details: { reason: "permission" },
          },
        });
        return;
      }
      const parsed = blogContent.safeParse(post.scheduledContent);
      if (
        !parsed.success ||
        !publishBlogContent.safeParse(parsed.data).success
      ) {
        await tx.blogPost.update({
          where: { id: post.id },
          data: {
            ...clearSchedule,
            scheduleError: m.blogScheduleContent,
            version: { increment: 1 },
          },
        });
        await tx.auditEvent.create({
          data: {
            actor: post.scheduledById,
            action: "blog.schedule_failed",
            target: post.id,
            details: { reason: "content" },
          },
        });
        return;
      }
      const content = parsed.data;
      const revision = await tx.blogRevision.create({
        data: { postId: post.id, actorId: post.scheduledById, content },
      });
      await tx.blogPost.update({
        where: { id: post.id },
        data: {
          publishedRevisionId: revision.id,
          firstPublishedAt: post.firstPublishedAt ?? now,
          ...clearSchedule,
          version: { increment: 1 },
        },
      });
      await tx.auditEvent.create({
        data: {
          actor: post.scheduledById,
          action: "blog.scheduled_published",
          target: post.id,
          details: { revisionId: revision.id },
        },
      });
    });
}

export async function listCategories(userId: string, raw: unknown) {
  await requirePermission(db, userId, "cms.blog.read");
  const query = blogQuery.parse(raw),
    where = query.q ? { name: { contains: query.q } } : {};
  const [items, total] = await db.$transaction([
    db.blogCategory.findMany({
      where,
      select: { id: true, name: true, slug: true },
      take: 25,
      skip: (query.page - 1) * 25,
      orderBy: { name: "asc" },
    }),
    db.blogCategory.count({ where }),
  ]);
  return { items, total, page: query.page };
}
export async function createCategory(userId: string, raw: unknown) {
  const { name } = categoryInput.parse(raw),
    slug = name
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
  return withAccessChange(async (tx) => {
    await requirePermission(tx, userId, "cms.blog.edit");
    await enforceRateLimit(tx, `blog-category:${userId}`, 30);
    const existing = await tx.blogCategory.findUnique({ where: { slug } });
    if (existing)
      return { id: existing.id, name: existing.name, slug: existing.slug };
    const category = await tx.blogCategory.create({
      data: { name, slug, createdById: userId },
      select: { id: true, name: true, slug: true },
    });
    await tx.auditEvent.create({
      data: {
        actor: userId,
        action: "blog.category_created",
        target: category.id,
        details: {},
      },
    });
    return category;
  });
}
export async function publicBlog(slug?: string, page = 1) {
  if (slug) {
    const post = await db.blogPost.findFirst({
      where: { slug, trashedAt: null, publishedRevisionId: { not: null } },
      select: {
        publishedRevision: { select: { content: true, createdAt: true } },
      },
    });
    if (!post?.publishedRevision)
      throw new AccessError(m.notFound, 404, "BLOG_NOT_FOUND");
    const content = blogContent.parse(post.publishedRevision.content);
    return {
      content,
      html: renderBlog(content),
      publishedAt: post.publishedRevision.createdAt,
    };
  }
  const where = { trashedAt: null, publishedRevisionId: { not: null } };
  const [posts, total] = await db.$transaction([
    db.blogPost.findMany({
      where,
      select: { publishedRevision: { select: { content: true } } },
      orderBy: [{ position: "asc" }, { id: "asc" }],
      take: 25,
      skip: (page - 1) * 25,
    }),
    db.blogPost.count({ where }),
  ]);
  return {
    posts: posts.map((post) => {
      const { title, slug, excerpt, featuredImage } = blogContent.parse(
        post.publishedRevision!.content,
      );
      return { title, slug, excerpt, featuredImage };
    }),
    total,
    page,
  };
}
