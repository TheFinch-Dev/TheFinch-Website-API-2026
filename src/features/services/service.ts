import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.ts";
import { db } from "../../lib/db.ts";
import {
  requirePermission,
  withAccessChange,
  hasPermission,
} from "../../lib/access.ts";
import { AccessError } from "../../lib/errors.ts";
import { enforceRateLimit } from "../../lib/rate-limit.ts";
import { messages as m } from "../../lib/messages.ts";
import {
  blogContent,
  saveBlog,
  blogAction,
} from "../blog-posts/blog-validation.ts";
import { cleanContent } from "../blog-posts/blog-render.ts";
import { publishBlogContent } from "../blog-posts/blog-publication.ts";
import { assertResolvedImages } from "../blog-posts/blog-import.ts";
import { renderService } from "./service-render.ts";

const serviceListQuery = z
  .object({
    q: z.string().trim().max(100).default(""),
    type: z.string().max(40).default(""),
    status: z.enum(["all", "draft", "published"]).default("all"),
    menu: z.enum(["all", "visible", "hidden"]).default("all"),
    listing: z.enum(["all", "visible", "hidden"]).default("all"),
    page: z.coerce.number().int().min(1).max(10000).default(1),
  })
  .strict();
const serviceSettingsInput = z
  .object({
    typeIds: z.array(z.string().min(1).max(40)).max(20),
    showOnListing: z.boolean(),
    showInServicesMenu: z.boolean(),
  })
  .strict();
const navigationLocation = z.enum(["HEADER_SERVICES", "FOOTER_SERVICES"]);
const navigationGroupInput = z
  .object({
    location: navigationLocation,
    label: z.string().trim().min(1).max(120),
    position: z.number().int().min(0).max(10000),
  })
  .strict();
const navigationGroupUpdate = z
  .object({
    label: z.string().trim().min(1).max(120),
    position: z.number().int().min(0).max(10000),
  })
  .strict();
const navigationItemInput = z
  .object({
    location: navigationLocation,
    serviceId: z.string().min(1).max(40),
    groupId: z.string().min(1).max(40),
    label: z.string().trim().max(200).optional(),
    position: z.number().int().min(0).max(10000),
  })
  .strict();
const navigationItemUpdate = z
  .object({
    groupId: z.string().min(1).max(40),
    label: z.string().trim().min(1).max(200),
    position: z.number().int().min(0).max(10000),
    visible: z.boolean(),
  })
  .strict();

function clean(raw: unknown) {
  const content = cleanContent(blogContent.parse(raw));
  if (
    content.templateId ||
    content.templateOverrides.length ||
    content.templateOrder.length ||
    content.theme ||
    content.sections.some((section) => section.shared)
  ) {
    throw new AccessError(m.designMissing, 400, "SERVICE_DESIGN_UNSUPPORTED");
  }
  return content;
}
export async function listServices(userId: string, rawQuery: unknown = {}) {
  await requirePermission(db, userId, "cms.blog.read");
  const query = serviceListQuery.parse(rawQuery),
    where: Prisma.ServicePageWhereInput = {};
  if (query.q)
    where.OR = [
      { title: { contains: query.q } },
      { slug: { contains: query.q } },
    ];
  if (query.status === "published") where.publishedRevisionId = { not: null };
  if (query.status === "draft") where.publishedRevisionId = null;
  if (query.type) where.serviceTypes = { some: { serviceTypeId: query.type } };
  if (query.menu === "visible")
    where.navigationItems = {
      some: { location: "HEADER_SERVICES", visible: true },
    };
  if (query.menu === "hidden")
    where.NOT = {
      navigationItems: { some: { location: "HEADER_SERVICES", visible: true } },
    };
  if (query.listing === "visible") where.showOnListing = true;
  if (query.listing === "hidden") where.showOnListing = false;
  const [total, items] = await Promise.all([
    db.servicePage.count({ where }),
    db.servicePage.findMany({
      where,
      select: {
        id: true,
        title: true,
        slug: true,
        version: true,
        publishedRevisionId: true,
        updatedAt: true,
        showOnListing: true,
        listingPosition: true,
        serviceTypes: {
          select: {
            serviceType: { select: { id: true, name: true, slug: true } },
          },
          orderBy: { position: "asc" },
        },
        navigationItems: {
          where: { location: "HEADER_SERVICES" },
          select: { visible: true },
        },
      },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      skip: (query.page - 1) * 25,
      take: 25,
    }),
  ]);
  return {
    items: items.map((item) => ({
      id: item.id,
      title: item.title,
      slug: item.slug,
      version: item.version,
      publishedRevisionId: item.publishedRevisionId,
      updatedAt: item.updatedAt,
      showOnListing: item.showOnListing,
      listingPosition: item.listingPosition,
      serviceTypes: item.serviceTypes.map(
        (assignment) => assignment.serviceType,
      ),
      showInServicesMenu: item.navigationItems.some((item) => item.visible),
    })),
    total,
    page: query.page,
    pageSize: 25,
  };
}
export async function getService(userId: string, id: string) {
  const user = await requirePermission(db, userId, "cms.blog.read");
  const page = await db.servicePage.findUnique({
    where: { id },
    include: {
      revisions: {
        select: { id: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 25,
      },
      serviceTypes: {
        include: { serviceType: true },
        orderBy: { position: "asc" },
      },
      navigationItems: {
        where: { location: "HEADER_SERVICES" },
        include: { group: true },
      },
      wordpressSource: {
        select: {
          sourceSite: true,
          sourceId: true,
          sourceType: true,
          sourceStatus: true,
          sourceHash: true,
          source: true,
        },
      },
    },
  });
  if (!page) throw new AccessError(m.notFound, 404, "SERVICE_NOT_FOUND");
  const draft = clean(page.draft);
  return {
    ...page,
    draft,
    html: renderService(draft),
    serviceTypeIds: page.serviceTypes.map(
      (assignment) => assignment.serviceTypeId,
    ),
    showInServicesMenu: page.navigationItems.some((item) => item.visible),
    menuGroups: page.navigationItems.map((item) => item.group),
    trashedAt: null,
    scheduledAt: null,
    scheduleError: null,
    canEdit: hasPermission(user, "cms.blog.edit"),
    canPublish: hasPermission(user, "cms.blog.publish"),
    canDesign: false,
    canPublishDesign: false,
  };
}
export async function previewService(userId: string, raw: unknown) {
  await requirePermission(db, userId, "cms.blog.read");
  await enforceRateLimit(db, `service-preview:${userId}`, 120);
  const input = z.object({ content: blogContent }).strict().parse(raw);
  const content = clean(input.content);
  return { content, html: renderService(content) };
}
export async function saveService(
  userId: string,
  id: string | undefined,
  raw: unknown,
) {
  const input = saveBlog.parse(raw);
  const content = clean(input.content);
  return withAccessChange(async (tx) => {
    await requirePermission(tx, userId, "cms.blog.edit");
    await enforceRateLimit(tx, `service-save:${userId}`, 60);
    const current = id
      ? await tx.servicePage.findUnique({
          where: { id },
          select: {
            id: true,
            version: true,
            firstPublishedAt: true,
            slug: true,
          },
        })
      : null;
    if (id && !current)
      throw new AccessError(m.notFound, 404, "SERVICE_NOT_FOUND");
    if (current && current.version !== input.version)
      throw new AccessError(m.conflict, 409, "VERSION_CONFLICT");
    if (!content.slug)
      throw new AccessError(m.slugInvalid, 400, "SERVICE_SLUG_REQUIRED");
    if (current?.firstPublishedAt && current.slug !== content.slug)
      throw new AccessError(m.slugLocked, 409, "SLUG_LOCKED");
    const page = current
      ? await tx.servicePage.update({
          where: { id: current.id },
          select: { id: true, version: true },
          data: {
            title: content.title,
            slug: content.slug,
            draft: content,
            version: { increment: 1 },
          },
        })
      : await tx.servicePage.create({
          select: { id: true, version: true },
          data: {
            title: content.title,
            slug: content.slug,
            draft: content,
            createdById: userId,
          },
        });
    await tx.auditEvent.create({
      data: {
        actor: userId,
        action: "service.draft_saved",
        target: page.id,
        details: { version: page.version },
      },
    });
    return { id: page.id, version: page.version };
  });
}
export async function publishService(userId: string, id: string, raw: unknown) {
  const input = blogAction.parse(raw);
  return withAccessChange(async (tx) => {
    await requirePermission(tx, userId, "cms.blog.publish");
    await enforceRateLimit(tx, `service-publish:${userId}`, 30);
    const page = await tx.servicePage.findUnique({
      where: { id },
      select: {
        version: true,
        draft: true,
        firstPublishedAt: true,
        publishedRevisionId: true,
      },
    });
    if (!page) throw new AccessError(m.notFound, 404, "SERVICE_NOT_FOUND");
    if (page.version !== input.version)
      throw new AccessError(m.conflict, 409, "VERSION_CONFLICT");
    const content = clean(page.draft);
    assertResolvedImages(content.sections);
    publishBlogContent.parse(content);
    const revision = await tx.serviceRevision.create({
      data: { serviceId: id, actorId: userId, content },
    });
    await tx.servicePage.update({
      where: { id },
      data: {
        publishedRevisionId: revision.id,
        firstPublishedAt: page.firstPublishedAt ?? new Date(),
        version: { increment: 1 },
      },
    });
    await tx.auditEvent.create({
      data: {
        actor: userId,
        action: "service.publish",
        target: id,
        details: { previousRevisionId: page.publishedRevisionId },
      },
    });
    return { id };
  });
}
export async function publishedService(userId: string, id: string) {
  await requirePermission(db, userId, "cms.blog.read");
  const page = await db.servicePage.findUnique({
    where: { id },
    select: { publishedRevisionId: true },
  });
  if (!page?.publishedRevisionId)
    throw new AccessError(m.notFound, 404, "SERVICE_NOT_FOUND");
  const revision = await db.serviceRevision.findFirst({
    where: { id: page.publishedRevisionId, serviceId: id },
    select: { content: true, createdAt: true },
  });
  if (!revision) throw new AccessError(m.notFound, 404, "SERVICE_NOT_FOUND");
  const content = clean(revision.content);
  return {
    content,
    html: renderService(content),
    publishedAt: revision.createdAt,
  };
}

export async function listServiceTypes(userId: string) {
  await requirePermission(db, userId, "cms.blog.read");
  return {
    items: await db.serviceType.findMany({
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        parentId: true,
        frontImage: true,
        backImage: true,
        subtitle: true,
        seo: true,
        position: true,
        _count: {
          select: {
            services: {
              where: { service: { publishedRevisionId: { not: null } } },
            },
          },
        },
      },
      orderBy: [{ position: "asc" }, { name: "asc" }],
    }),
  };
}

export async function getServiceNavigation(userId: string) {
  await requirePermission(db, userId, "cms.blog.read");
  const groups = await db.serviceNavigationGroup.findMany({
    include: {
      items: {
        include: {
          service: {
            select: {
              id: true,
              title: true,
              slug: true,
              publishedRevisionId: true,
              showOnListing: true,
            },
          },
        },
        orderBy: [{ position: "asc" }, { id: "asc" }],
      },
    },
    orderBy: [{ location: "asc" }, { position: "asc" }, { id: "asc" }],
  });
  return { groups };
}

export async function updateServiceSettings(
  userId: string,
  id: string,
  raw: unknown,
) {
  const input = serviceSettingsInput.parse(raw);
  return db.$transaction(async (tx) => {
    await requirePermission(tx, userId, "cms.blog.edit");
    await enforceRateLimit(tx, `service-settings:${userId}`, 60);
    const page = await tx.servicePage.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!page) throw new AccessError(m.notFound, 404, "SERVICE_NOT_FOUND");
    const typeIds = [...new Set(input.typeIds)];
    const types = typeIds.length
      ? await tx.serviceType.findMany({
          where: { id: { in: typeIds } },
          select: { id: true },
        })
      : [];
    if (types.length !== typeIds.length)
      throw new AccessError(m.validation, 400, "SERVICE_TYPE_INVALID");
    const menuItem = await tx.serviceNavigationItem.findFirst({
      where: { serviceId: id, location: "HEADER_SERVICES" },
    });
    if (input.showInServicesMenu && !menuItem)
      throw new AccessError(
        m.conflict,
        409,
        "SERVICE_NAVIGATION_ITEM_REQUIRED",
      );
    await tx.serviceTypeAssignment.deleteMany({ where: { serviceId: id } });
    if (typeIds.length)
      await tx.serviceTypeAssignment.createMany({
        data: typeIds.map((serviceTypeId, position) => ({
          serviceId: id,
          serviceTypeId,
          position,
        })),
      });
    await tx.servicePage.update({
      where: { id },
      data: { showOnListing: input.showOnListing },
    });
    if (menuItem && menuItem.visible !== input.showInServicesMenu) {
      await tx.serviceNavigationItem.update({
        where: { id: menuItem.id },
        data: { visible: input.showInServicesMenu },
      });
    }
    await tx.auditEvent.create({
      data: {
        actor: userId,
        action: "service.settings_saved",
        target: id,
        details: {
          typeIds,
          showOnListing: input.showOnListing,
          showInServicesMenu: input.showInServicesMenu,
        },
      },
    });
    return {
      id,
      typeIds,
      showOnListing: input.showOnListing,
      showInServicesMenu: input.showInServicesMenu,
    };
  });
}

const groupKey = (label: string) =>
  label
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 120);

export async function createServiceNavigationGroup(
  userId: string,
  raw: unknown,
) {
  const input = navigationGroupInput.parse(raw),
    key = groupKey(input.label);
  if (!key)
    throw new AccessError(
      m.validation,
      400,
      "SERVICE_NAVIGATION_GROUP_INVALID",
    );
  return db.$transaction(async (tx) => {
    await requirePermission(tx, userId, "cms.blog.edit");
    const duplicate = await tx.serviceNavigationGroup.findFirst({
      where: { location: input.location, key },
    });
    if (duplicate)
      throw new AccessError(
        m.duplicate,
        409,
        "SERVICE_NAVIGATION_GROUP_EXISTS",
      );
    const group = await tx.serviceNavigationGroup.create({
      data: {
        location: input.location,
        label: input.label,
        key,
        position: input.position,
      },
    });
    await tx.auditEvent.create({
      data: {
        actor: userId,
        action: "service.navigation_group_created",
        target: group.id,
        details: { location: group.location },
      },
    });
    return { group };
  });
}

export async function updateServiceNavigationGroup(
  userId: string,
  id: string,
  raw: unknown,
) {
  const input = navigationGroupUpdate.parse(raw),
    key = groupKey(input.label);
  if (!key)
    throw new AccessError(
      m.validation,
      400,
      "SERVICE_NAVIGATION_GROUP_INVALID",
    );
  return db.$transaction(async (tx) => {
    await requirePermission(tx, userId, "cms.blog.edit");
    const group = await tx.serviceNavigationGroup.findUnique({ where: { id } });
    if (!group)
      throw new AccessError(
        m.notFound,
        404,
        "SERVICE_NAVIGATION_GROUP_NOT_FOUND",
      );
    const duplicate = await tx.serviceNavigationGroup.findFirst({
      where: { location: group.location, key, id: { not: id } },
    });
    if (duplicate)
      throw new AccessError(
        m.duplicate,
        409,
        "SERVICE_NAVIGATION_GROUP_EXISTS",
      );
    const saved = await tx.serviceNavigationGroup.update({
      where: { id },
      data: { label: input.label, key, position: input.position },
    });
    await tx.auditEvent.create({
      data: {
        actor: userId,
        action: "service.navigation_group_saved",
        target: id,
        details: { location: group.location },
      },
    });
    return { group: saved };
  });
}

export async function createServiceNavigationItem(
  userId: string,
  raw: unknown,
) {
  const input = navigationItemInput.parse(raw);
  return db.$transaction(async (tx) => {
    await requirePermission(tx, userId, "cms.blog.edit");
    const [page, group] = await Promise.all([
      tx.servicePage.findUnique({
        where: { id: input.serviceId },
        select: { id: true, title: true },
      }),
      tx.serviceNavigationGroup.findUnique({ where: { id: input.groupId } }),
    ]);
    if (!page) throw new AccessError(m.notFound, 404, "SERVICE_NOT_FOUND");
    if (!group || group.location !== input.location)
      throw new AccessError(
        m.validation,
        400,
        "SERVICE_NAVIGATION_GROUP_INVALID",
      );
    const existing = await tx.serviceNavigationItem.findFirst({
      where: { location: input.location, serviceId: page.id },
    });
    if (existing)
      throw new AccessError(m.duplicate, 409, "SERVICE_NAVIGATION_ITEM_EXISTS");
    const item = await tx.serviceNavigationItem.create({
      data: {
        location: input.location,
        serviceId: page.id,
        groupId: group.id,
        label: input.label?.trim() || page.title,
        position: input.position,
        visible: false,
      },
    });
    await tx.auditEvent.create({
      data: {
        actor: userId,
        action: "service.navigation_item_created",
        target: item.id,
        details: { location: item.location, serviceId: page.id },
      },
    });
    return { item };
  });
}

export async function updateServiceNavigationItem(
  userId: string,
  id: string,
  raw: unknown,
) {
  const input = navigationItemUpdate.parse(raw);
  return db.$transaction(async (tx) => {
    await requirePermission(tx, userId, "cms.blog.edit");
    const item = await tx.serviceNavigationItem.findUnique({ where: { id } });
    if (!item)
      throw new AccessError(
        m.notFound,
        404,
        "SERVICE_NAVIGATION_ITEM_NOT_FOUND",
      );
    const group = await tx.serviceNavigationGroup.findUnique({
      where: { id: input.groupId },
    });
    if (!group || group.location !== item.location)
      throw new AccessError(
        m.validation,
        400,
        "SERVICE_NAVIGATION_GROUP_INVALID",
      );
    const saved = await tx.serviceNavigationItem.update({
      where: { id },
      data: input,
    });
    await tx.auditEvent.create({
      data: {
        actor: userId,
        action: "service.navigation_item_saved",
        target: id,
        details: { location: item.location, visible: input.visible },
      },
    });
    return { item: saved };
  });
}
