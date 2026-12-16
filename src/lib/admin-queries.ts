import { messages as apiMessages } from "./messages.ts";
import { z } from "zod";
import { db } from "./db.ts";
import { requirePermission } from "./access.ts";
import { AccessError } from "./errors.ts";
import type { Prisma } from "../generated/prisma/client.ts";
export const adminListKinds = ["users", "invitations", "audit"] as const;
export type AdminListKind = (typeof adminListKinds)[number];
const queryInput = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
    q: z.string().trim().max(100).default(""),
    status: z
      .string()
      .max(20)
      .optional()
      .transform((value) => value || undefined),
    sort: z.string().max(30).default(""),
    direction: z.enum(["asc", "desc"]).default("asc"),
  })
  .strict();
type Query = z.output<typeof queryInput>;
async function pageRows<T>(
  query: Query,
  count: () => Promise<number>,
  rows: (skip: number) => Promise<T[]>,
) {
  const total = await count(),
    pageSize = 25,
    totalPages = Math.max(1, Math.ceil(total / pageSize)),
    page = Math.min(query.page, totalPages);
  return {
    items: await rows((page - 1) * pageSize),
    total,
    page,
    pageSize,
    totalPages,
    q: query.q,
    status: query.status,
    sort: query.sort,
    direction: query.direction,
  };
}
const userSummary = {
  id: true,
  name: true,
  email: true,
  status: true,
  assignments: { select: { roleKey: true, role: { select: { name: true } } } },
} as const;
const invitationSummary = {
  id: true,
  email: true,
  roleKey: true,
  role: { select: { name: true } },
  status: true,
  deliveryStatus: true,
  expiresAt: true,
  createdAt: true,
} as const;
export async function listAdministration(
  userId: string,
  kind: AdminListKind,
  raw: unknown,
) {
  await requirePermission(db, userId, "admin.manage");
  const query = queryInput.parse(raw);
  const validStatuses =
    kind === "users"
      ? ["ACTIVE", "SUSPENDED"]
      : kind === "invitations"
        ? ["PENDING", "EXPIRED", "ACCEPTED", "REVOKED"]
        : [];
  if (query.status && !validStatuses.includes(query.status))
    throw new AccessError(apiMessages.invalidStatusFilter, 400);
  if (kind === "users") {
    if (query.sort && !["name", "email", "status"].includes(query.sort)) throw new AccessError(apiMessages.invalidSort, 400);
    const where: Prisma.UserWhereInput = {
      ...(query.status
        ? { status: query.status as "ACTIVE" | "SUSPENDED" }
        : {}),
      ...(query.q
        ? {
            OR: [
              { email: { contains: query.q } },
              { name: { contains: query.q } },
            ],
          }
        : {}),
    };
    return {
      kind,
      ...(await pageRows(
        query,
        () => db.user.count({ where }),
        (skip) =>
          db.user.findMany({
            where,
            select: userSummary,
            orderBy: query.sort === "name" ? [{ name: query.direction }, { id: "asc" }] : query.sort === "status" ? [{ status: query.direction }, { email: "asc" }] : [{ email: query.direction }, { id: "asc" }],
            take: 25,
            skip,
          }),
      )),
    };
  }
  if (kind === "invitations") {
    if (query.sort && !["email", "status", "expiresAt", "createdAt"].includes(query.sort)) throw new AccessError(apiMessages.invalidSort, 400);
    const now = new Date();
    const where: Prisma.InvitationWhereInput = {
      ...(query.q ? { email: { contains: query.q } } : {}),
      ...(query.status === "EXPIRED"
        ? { status: "PENDING", expiresAt: { lte: now } }
        : query.status === "PENDING"
          ? { status: "PENDING", expiresAt: { gt: now } }
          : query.status
            ? { status: query.status as "ACCEPTED" | "REVOKED" }
            : {}),
    };
    return {
      kind,
      ...(await pageRows(
        query,
        () => db.invitation.count({ where }),
        (skip) =>
          db.invitation.findMany({
            where,
            select: invitationSummary,
            orderBy: query.sort === "email" ? [{ email: query.direction }, { id: "asc" }] : query.sort === "status" ? [{ status: query.direction }, { createdAt: "desc" }] : query.sort === "expiresAt" ? [{ expiresAt: query.direction }, { id: "asc" }] : [{ createdAt: query.sort ? query.direction : "desc" }, { id: "desc" }],
            take: 25,
            skip,
          }),
      )),
    };
  }
  const where: Prisma.AuditEventWhereInput = query.q
    ? {
        OR: [
          { action: { contains: query.q } },
          { actor: { contains: query.q } },
          { target: { contains: query.q } },
        ],
      }
    : {};
  const result = await pageRows(
    query,
    () => db.auditEvent.count({ where }),
    (skip) =>
      db.auditEvent.findMany({
        where,
        select: { id: true, actor: true, target: true, action: true, createdAt: true },
        orderBy: query.sort === "action" ? [{ action: query.direction }, { id: "desc" }] : query.sort === "actor" ? [{ actor: query.direction }, { id: "desc" }] : [{ createdAt: query.sort ? query.direction : "desc" }, { id: "desc" }],
        take: 25,
        skip,
      }),
  );
  const targets = [...new Set(result.items.map((row) => row.target))];
  const [actors, users, invitations, roles] = await Promise.all([
    db.user.findMany({
      where: { id: { in: [...new Set(result.items.map((row) => row.actor))] } },
      select: { id: true, email: true },
    }),
    db.user.findMany({ where: { id: { in: targets } }, select: { id: true, email: true } }),
    db.invitation.findMany({ where: { id: { in: targets } }, select: { id: true, email: true } }),
    db.role.findMany({ where: { key: { in: targets } }, select: { key: true, name: true } }),
  ]);
  const emails = new Map(actors.map((actor) => [actor.id, actor.email]));
  const targetNames = new Map([
    ...users.map((user) => [user.id, user.email] as const),
    ...invitations.map((invite) => [invite.id, invite.email] as const),
    ...roles.map((role) => [role.key, role.name] as const),
  ]);
  return {
    kind: "audit" as const,
    ...result,
    items: result.items.map((event) => ({
      ...event,
      actorName: emails.get(event.actor) ?? "System",
      targetName: targetNames.get(event.target) ?? event.target,
    })),
  };
}
export async function administrationRecord(
  userId: string,
  kind: AdminListKind,
  id: string,
) {
  await requirePermission(db, userId, "admin.manage");
  z.string().min(1).max(191).parse(id);
  if (kind === "users") {
    const record = await db.user.findUnique({
      where: { id },
      select: userSummary,
    });
    if (!record) throw new AccessError(apiMessages.userNotFound, 404);
    return { kind, record };
  }
  if (kind === "invitations") {
    const record = await db.invitation.findUnique({
      where: { id },
      select: { ...invitationSummary, invitedBy: true, acceptedAt: true },
    });
    if (!record) throw new AccessError(apiMessages.invitationNotFound, 404);
    const sender = await db.user.findUnique({
      where: { id: record.invitedBy },
      select: { email: true },
    });
    return { kind, record: { ...record, sender: sender?.email ?? "System" } };
  }
  const record = await db.auditEvent.findUnique({
    where: { id },
    select: {
      id: true,
      action: true,
      actor: true,
      target: true,
      details: true,
      createdAt: true,
    },
  });
  if (!record) throw new AccessError(apiMessages.auditEventNotFound, 404);
  const actor = await db.user.findUnique({
    where: { id: record.actor },
    select: { email: true },
  });
  const [targetUser, targetInvitation, targetRole] = await Promise.all([
    db.user.findUnique({ where: { id: record.target }, select: { email: true } }),
    db.invitation.findUnique({ where: { id: record.target }, select: { email: true } }),
    db.role.findUnique({ where: { key: record.target }, select: { name: true } }),
  ]);
  return {
    kind: "audit" as const,
    record: {
      ...record,
      actorName: actor?.email ?? "System",
      targetName: targetUser?.email ?? targetInvitation?.email ?? targetRole?.name ?? record.target,
    },
  };
}
