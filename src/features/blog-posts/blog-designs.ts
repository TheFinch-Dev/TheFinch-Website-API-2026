import { createHash } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.ts";
import { db } from "../../lib/db.ts";
import {
  requirePermission,
  withAccessChange,
  type Tx,
} from "../../lib/access.ts";
import { AccessError } from "../../lib/errors.ts";
import { enforceRateLimit } from "../../lib/rate-limit.ts";
import {
  blogContent,
  blogQuery,
  defaultBlogSidebar,
  type BlogContent,
} from "./blog-validation.ts";
import { publishDesignDocument } from "./blog-publication.ts";
import {
  designDocument,
  applyTemplate,
  materializeShared,
  type DesignDocument,
} from "../../lib/cms-theme.ts";
import { cleanContent, cleanSection, renderBlog } from "./blog-render.ts";
import { messages as m } from "../../lib/messages.ts";
import { htmlWarnings, assertResolvedImages } from "./blog-import.ts";

type SourceMode = "draft" | "published";
const includePublished = { publishedRevision: true } as const;
export const designInput = z
  .object({
    name: z.string().trim().min(1).max(120),
    document: designDocument,
    version: z.number().int().min(0),
  })
  .strict();

export async function resolveBlogContent(
  tx: Tx,
  input: BlogContent,
  mode: SourceMode,
  proposed?: { id: string; document: DesignDocument },
) {
  const { theme: _theme, ...content } = input;
  const cache = new Map<
    string,
    Promise<Prisma.CmsDesignGetPayload<{ include: typeof includePublished }>>
  >();
  const read = async (id: string) => {
    let pending = cache.get(id);
    if (!pending) {
      pending = tx.cmsDesign
        .findUnique({
          where: { id },
          include: includePublished,
        })
        .then((found) => {
          if (!found || found.contentType !== "BLOG")
            throw new AccessError(m.designMissing, 400, "DESIGN_NOT_FOUND");
          return found;
        });
      cache.set(id, pending);
    }
    return pending;
  };
  const document = async (id: string, kind: "TEMPLATE" | "SECTION") => {
    const record = await read(id);
    if (record.kind !== kind)
      throw new AccessError(m.designMissing, 400, "DESIGN_KIND_INVALID");
    // The explicit override is used only for server-side impact calculation, never from a request body.
    if (proposed?.id === id)
      return { record, value: proposed.document, revisionId: null };
    const published = record.publishedRevision;
    if (mode === "published" && !published)
      throw new AccessError(m.designUnpublished, 409, "DESIGN_NOT_PUBLISHED");
    return {
      record,
      value: designDocument.parse(
        mode === "published" ? published!.content : record.draft,
      ),
      revisionId: published?.id ?? null,
    };
  };
  const defaultRecord = await tx.cmsDesign.findUnique({
    where: { defaultFor: "BLOG" },
    select: { id: true },
  });
  const templateId =
    content.templateId ??
    (proposed?.document.kind === "TEMPLATE" && proposed.document.makeDefault
      ? proposed.id
      : defaultRecord?.id);
  if (!templateId)
    throw new AccessError(m.designMissing, 409, "DEFAULT_TEMPLATE_MISSING");
  const template = await document(templateId, "TEMPLATE");
  const sidebarId =
    proposed?.document.kind === "TEMPLATE" && proposed.document.makeDefault
      ? proposed.id
      : defaultRecord?.id;
  const sidebarTemplate =
    sidebarId === templateId
      ? template
      : sidebarId
        ? await document(sidebarId, "TEMPLATE")
        : template;
  const resolveSection = async (section: BlogContent["sections"][number]) => {
    if (section.shared?.mode !== "inherit") return section;
    const source = await document(section.shared.designId, "SECTION");
    return materializeShared(section, source.value.sections[0]);
  };
  const sections = await Promise.all(content.sections.map(resolveSection));
  const themeSections = await Promise.all(
    applyTemplate(content, template.value).map(resolveSection),
  );
  return {
    ...content,
    sections,
    theme: {
      templateId,
      revisionId: template.revisionId,
      sections: themeSections,
      sidebar: sidebarTemplate.value.sidebar ?? defaultBlogSidebar,
    },
  };
}

export async function listDesigns(userId: string, query: unknown) {
  await requirePermission(db, userId, "cms.blog.read");
  const input = blogQuery.parse(query);
  const where = {
    contentType: "BLOG",
    ...(input.q ? { name: { contains: input.q } } : {}),
  };
  const [items, total] = await db.$transaction([
    db.cmsDesign.findMany({
      where,
      select: {
        id: true,
        name: true,
        kind: true,
        defaultFor: true,
        version: true,
        publishedRevisionId: true,
        updatedAt: true,
      },
      take: 25,
      skip: (input.page - 1) * 25,
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    }),
    db.cmsDesign.count({ where }),
  ]);
  return { items, total, page: input.page };
}
export async function getDesign(userId: string, id: string) {
  await requirePermission(db, userId, "cms.blog.read");
  const record = await db.cmsDesign.findUnique({ where: { id } });
  if (!record || record.contentType !== "BLOG")
    throw new AccessError(m.designMissing, 404, "DESIGN_NOT_FOUND");
  const draft = designDocument.parse(record.draft);
  draft.sections = await Promise.all(
    draft.sections.map(async (section) => {
      if (section.shared?.mode !== "inherit") return cleanSection(section);
      const shared = await db.cmsDesign.findUnique({
        where: { id: section.shared.designId },
      });
      if (!shared || shared.kind !== "SECTION" || shared.contentType !== "BLOG")
        throw new AccessError(m.designMissing, 400);
      return materializeShared(
        section,
        cleanSection(designDocument.parse(shared.draft).sections[0]),
      );
    }),
  );
  return { ...record, draft };
}
export async function saveDesign(
  userId: string,
  id: string | undefined,
  raw: unknown,
) {
  const input = designInput.parse(raw);
  const warnings = htmlWarnings(input.document.sections);
  input.document = designDocument.parse({
    ...input.document,
    sections: input.document.sections.map(cleanSection),
  });
  if (input.document.contentType !== "BLOG")
    throw new AccessError(m.designMissing, 400, "BLOG_ONLY");
  return withAccessChange(async (tx) => {
    await requirePermission(tx, userId, "cms.blog.design.edit");
    await enforceRateLimit(tx, `design-save:${userId}`, 60);
    const references = [
      ...new Set(
        input.document.sections.flatMap((section) =>
          section.shared ? [section.shared.designId] : [],
        ),
      ),
    ];
    if (
      references.length !==
      (await tx.cmsDesign.count({
        where: { id: { in: references }, kind: "SECTION", contentType: "BLOG" },
      }))
    )
      throw new AccessError(m.designMissing, 400, "DESIGN_NOT_FOUND");
    const existing = id
      ? await tx.cmsDesign.findUnique({ where: { id } })
      : null;
    if (
      id &&
      (!existing ||
        existing.contentType !== "BLOG" ||
        existing.kind !== input.document.kind)
    )
      throw new AccessError(m.designMissing, 404);
    if (existing && existing.version !== input.version)
      throw new AccessError(m.conflict, 409, "VERSION_CONFLICT");
    const record = existing
      ? await tx.cmsDesign.update({
          where: { id },
          data: {
            name: input.name,
            draft: input.document,
            version: { increment: 1 },
          },
        })
      : await tx.cmsDesign.create({
          data: {
            name: input.name,
            kind: input.document.kind,
            contentType: "BLOG",
            draft: input.document,
            createdById: userId,
          },
        });
    await tx.auditEvent.create({
      data: {
        actor: userId,
        action: "blog.design_draft_saved",
        target: record.id,
        details: { kind: record.kind, version: record.version },
      },
    });
    return { id: record.id, warnings };
  });
}

async function impact(tx: Tx, id: string) {
  const design = await tx.cmsDesign.findUnique({ where: { id } });
  if (!design || design.contentType !== "BLOG")
    throw new AccessError(m.designMissing, 404);
  const document = designDocument.parse(design.draft);
  const posts = await tx.blogPost.findMany({
    where: { trashedAt: null },
    select: {
      id: true,
      version: true,
      draft: true,
      publishedRevision: { select: { content: true } },
    },
    orderBy: { id: "asc" },
    take: 201,
  });
  if (posts.length > 200)
    throw new AccessError(m.impactLimit, 409, "IMPACT_LIMIT");
  const items = [];
  for (const post of posts) {
    const draft = blogContent.parse(post.draft);
    const old = post.publishedRevision
      ? blogContent.parse(post.publishedRevision.content)
      : null;
    const uses = (content: BlogContent) =>
      design.kind === "TEMPLATE"
        ? content.templateId === id ||
          content.theme?.templateId === id ||
          ((design.defaultFor === "BLOG" || document.makeDefault) &&
            (content.templateId === null || !content.sidebarOverride))
        : [...content.sections, ...(content.theme?.sections ?? [])].some(
            (section) => section.shared?.designId === id,
          );
    if (!uses(draft) && !(old && uses(old))) continue;
    const next = old
      ? await resolveBlogContent(tx, old, "published", { id, document })
      : null;
    items.push({
      id: post.id,
      title: old?.title ?? draft.title,
      published: !!old,
      changes:
        !!old &&
        (renderBlog(old) !== renderBlog(next!) ||
          JSON.stringify(
            old.sidebarOverride ?? old.theme?.sidebar ?? defaultBlogSidebar,
          ) !==
            JSON.stringify(
              next!.sidebarOverride ??
                next!.theme?.sidebar ??
                defaultBlogSidebar,
            )),
      customized:
        !!old &&
        (old.templateOverrides.length > 0 ||
          !!old.sidebarOverride ||
          old.sections.some((section) => section.shared?.mode === "custom")),
      version: post.version,
    });
  }
  const token = createHash("sha256")
    .update(JSON.stringify({ id, version: design.version, items }))
    .digest("hex");
  return { design, document, items, token };
}
export async function designImpact(userId: string, id: string) {
  await requirePermission(db, userId, "cms.blog.read");
  const result = await impact(db, id);
  return {
    items: result.items,
    impactToken: result.token,
    version: result.design.version,
  };
}
export async function publishDesign(userId: string, id: string, raw: unknown) {
  const input = z
    .object({
      version: z.number().int().min(0),
      impactToken: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict()
    .parse(raw);
  return withAccessChange(async (tx) => {
    await requirePermission(tx, userId, "cms.blog.design.publish");
    await enforceRateLimit(tx, `design-publish:${userId}`, 20);
    const current = await impact(tx, id);
    publishDesignDocument.parse(current.document);
    assertResolvedImages(current.document.sections);
    if (
      input.version !== current.design.version ||
      input.impactToken !== current.token
    )
      throw new AccessError(m.impactChanged, 409, "IMPACT_CHANGED");
    const revision = await tx.cmsDesignRevision.create({
      data: { designId: id, actorId: userId, content: current.document },
    });
    if (current.document.kind === "TEMPLATE" && current.document.makeDefault)
      await tx.cmsDesign.updateMany({
        where: { defaultFor: "BLOG" },
        data: { defaultFor: null },
      });
    await tx.cmsDesign.update({
      where: { id },
      data: {
        publishedRevisionId: revision.id,
        version: { increment: 1 },
        ...(current.document.kind === "TEMPLATE" && current.document.makeDefault
          ? { defaultFor: "BLOG" }
          : {}),
      },
    });
    for (const item of current.items.filter((item) => item.changes)) {
      const post = await tx.blogPost.findUniqueOrThrow({
        where: { id: item.id },
        include: { publishedRevision: true },
      });
      // Rebuild from the existing public revision, never from unpublished page edits.
      const source = blogContent.parse(post.publishedRevision!.content);
      const snapshot = await resolveBlogContent(tx, source, "published");
      const pageRevision = await tx.blogRevision.create({
        data: { postId: post.id, actorId: userId, content: snapshot },
      });
      await tx.blogPost.update({
        where: { id: post.id },
        data: {
          publishedRevisionId: pageRevision.id,
          version: { increment: 1 },
        },
      });
    }
    await tx.auditEvent.create({
      data: {
        actor: userId,
        action: "blog.design_published",
        target: id,
        details: {
          revisionId: revision.id,
          affectedPostIds: current.items
            .filter((item) => item.changes)
            .map((item) => item.id),
        },
      },
    });
    return { id, updated: current.items.filter((item) => item.changes).length };
  });
}
export async function previewBlog(userId: string, raw: unknown) {
  await requirePermission(db, userId, "cms.blog.read");
  await enforceRateLimit(db, `blog-preview:${userId}`, 120);
  const input = z.object({ content: blogContent }).strict().parse(raw);
  const content = await resolveBlogContent(
    db,
    cleanContent(input.content),
    "draft",
  );
  return { html: renderBlog(content), content };
}
export async function previewDesign(userId: string, id: string, raw: unknown) {
  await requirePermission(db, userId, "cms.blog.read");
  const input = z
    .object({ document: designDocument, content: blogContent })
    .strict()
    .parse(raw);
  if (input.document.contentType !== "BLOG")
    throw new AccessError(m.designMissing, 400, "BLOG_ONLY");
  const document = designDocument.parse({
    ...input.document,
    sections: input.document.sections.map(cleanSection),
  });
  const source = await getDesign(userId, id);
  if (source.kind !== document.kind)
    throw new AccessError(m.designMissing, 400);
  const page =
    document.kind === "TEMPLATE"
      ? {
          ...input.content,
          templateId: id,
          templateOverrides: [],
          templateOrder: [],
        }
      : { ...input.content, sections: document.sections };
  const content = await resolveBlogContent(db, cleanContent(page), "draft", {
    id,
    document,
  });
  return { html: renderBlog(content) };
}
