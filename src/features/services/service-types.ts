import { z } from "zod";
import { requirePermission, withAccessChange } from "../../lib/access.ts";
import { enforceRateLimit } from "../../lib/rate-limit.ts";
import { AccessError } from "../../lib/errors.ts";
import { messages as m } from "../../lib/messages.ts";
import { isImageSource } from "../blog-posts/blog-image-source.ts";
import { sanitizeCustomHtml } from "../blog-posts/blog-html.ts";

const image = z
  .string()
  .max(1000)
  .refine(isImageSource, m.imageInvalid)
  .nullable();
const input = z
  .object({
    name: z.string().trim().min(1).max(120),
    slug: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, m.slugInvalid),
    description: z.string().max(10000),
    parentId: z.string().min(1).max(40).nullable(),
    frontImage: image,
    backImage: image,
    subtitle: z.string().max(2000).nullable(),
    seo: z
      .object({
        focusKeyphrase: z.string().max(200),
        seoTitle: z.string().max(200),
        metaDescription: z.string().max(320),
        openGraphTitle: z.string().max(200).optional(),
        openGraphDescription: z.string().max(320).optional(),
        openGraphImage: z
          .string()
          .max(1000)
          .refine(isImageSource, m.imageInvalid)
          .optional(),
        twitterTitle: z.string().max(200).optional(),
        twitterDescription: z.string().max(320).optional(),
        twitterImage: z
          .string()
          .max(1000)
          .refine(isImageSource, m.imageInvalid)
          .optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export async function saveServiceType(
  userId: string,
  id: string | undefined,
  raw: unknown,
) {
  const value = input.parse(raw);
  return withAccessChange(async (tx) => {
    await requirePermission(tx, userId, "cms.blog.edit");
    await enforceRateLimit(tx, `service-type-save:${userId}`, 60);
    const existing = id
      ? await tx.serviceType.findUnique({ where: { id } })
      : null;
    if (id && !existing)
      throw new AccessError(m.notFound, 404, "SERVICE_TYPE_NOT_FOUND");
    let parent = value.parentId;
    const seen = new Set<string>();
    while (parent) {
      if (parent === id || seen.has(parent))
        throw new AccessError(m.validation, 400, "SERVICE_TYPE_PARENT_CYCLE", {
          parentId: [m.validation],
        });
      seen.add(parent);
      const row = await tx.serviceType.findUnique({
        where: { id: parent },
        select: { parentId: true },
      });
      if (!row)
        throw new AccessError(
          m.notFound,
          400,
          "SERVICE_TYPE_PARENT_NOT_FOUND",
          { parentId: [m.notFound] },
        );
      parent = row.parentId;
    }
    const data = {
      ...value,
      frontImage: value.frontImage || null,
      backImage: value.backImage || null,
      description: sanitizeCustomHtml(value.description).html,
      subtitle: value.subtitle ? sanitizeCustomHtml(value.subtitle).html : null,
    };
    const saved = existing
      ? await tx.serviceType.update({ where: { id: existing.id }, data })
      : await tx.serviceType.create({
          data: {
            ...data,
            position:
              ((await tx.serviceType.aggregate({ _max: { position: true } }))
                ._max.position ?? -1) + 1,
          },
        });
    await tx.auditEvent.create({
      data: {
        actor: userId,
        action: existing ? "service.type_updated" : "service.type_created",
        target: saved.id,
        details: {},
      },
    });
    return { id: saved.id };
  });
}

export async function deleteServiceTypes(userId: string, raw: unknown) {
  const { ids } = z
    .object({ ids: z.array(z.string().min(1).max(40)).min(1).max(100) })
    .strict()
    .parse(raw);
  const unique = [...new Set(ids)];
  return withAccessChange(async (tx) => {
    await requirePermission(tx, userId, "cms.blog.edit");
    await enforceRateLimit(tx, `service-type-delete:${userId}`, 30);
    const rows = await tx.serviceType.findMany({
      where: { id: { in: unique } },
      select: {
        id: true,
        _count: { select: { services: true, children: true } },
      },
    });
    if (rows.length !== unique.length)
      throw new AccessError(m.notFound, 404, "SERVICE_TYPE_NOT_FOUND");
    if (rows.some((row) => row._count.services || row._count.children))
      throw new AccessError(m.validation, 409, "SERVICE_TYPE_IN_USE");
    await tx.serviceType.deleteMany({ where: { id: { in: unique } } });
    await tx.auditEvent.create({
      data: {
        actor: userId,
        action: "service.types_deleted",
        target: "service-types",
        details: { ids: unique },
      },
    });
    return { deleted: unique.length };
  });
}
