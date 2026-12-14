import { messages as apiMessages } from "./messages.ts";
import { createHash } from "node:crypto";
import type { Prisma } from "../generated/prisma/client.ts";
import { db } from "./db.ts";
import {
  requirePermission,
  hasPermission,
  withAccessChange,
  type Tx,
} from "./access.ts";
import { AccessError } from "./errors.ts";
import { enforceRateLimit } from "./rate-limit.ts";
import {
  createLeadInput,
  updateLeadInput,
  leadListInput,
  leadOwnerQuery,
  leadId,
} from "./lead-validation.ts";

const summary = {
  id: true,
  createdById: true,
  name: true,
  email: true,
  company: true,
  service: true,
  country: true,
  source: true,
  status: true,
  ownerId: true,
  reportedSource: true,
  reportedCampaign: true,
  createdAt: true,
  updatedAt: true,
  owner: { select: { id: true, name: true, email: true } },
} satisfies Prisma.LeadSelect;
const detail = {
  ...summary,
  phone: true,
  contactWebsite: true,
  contactRole: true,
  intent: true,
  description: true,
  budget: true,
  timeline: true,
  notes: true,
  version: true,
} satisfies Prisma.LeadSelect;

async function checkOwner(tx: Tx, ownerId: string | null) {
  if (ownerId) await requirePermission(tx, ownerId, "crm.leads.read");
}
export async function leadOptions(userId: string, raw: unknown = {}) {
  await requirePermission(db, userId, "crm.leads.update");
  const query = leadOwnerQuery.parse(raw);
  const where: Prisma.UserWhereInput = {
    status: "ACTIVE",
    ...(query.q
      ? {
          OR: [
            { name: { contains: query.q } },
            { email: { contains: query.q } },
          ],
        }
      : {}),
    assignments: {
      some: {
        role: { permissions: { some: { permissionKey: "crm.leads.read" } } },
      },
    },
  };
  const [owners, total] = await Promise.all([
    db.user.findMany({
      where,
      select: { id: true, name: true, email: true },
      orderBy: [{ email: "asc" }, { id: "asc" }],
      take: 25,
      skip: (query.page - 1) * 25,
    }),
    db.user.count({ where }),
  ]);
  return {
    owners,
    items: owners.map((owner) => ({
      value: owner.id,
      label: owner.name || owner.email,
      description: owner.name ? owner.email : undefined,
    })),
    total,
    page: query.page,
    pageSize: 25,
  };
}
export async function listLeads(userId: string, query: unknown) {
  const input = leadListInput.parse(query);
  const user = await requirePermission(db, userId, "crm.leads.read");
  const team = hasPermission(user, "crm.leads.read.team");
  const view = input.view ?? (team ? "team" : "mine");
  if (!team && (view !== "mine" || (input.ownerId && input.ownerId !== userId)))
    throw new AccessError(apiMessages.teamAccessRequired);
  const where: Prisma.LeadWhereInput = {
    ...(view === "mine"
      ? { ownerId: userId }
      : view === "unassigned"
        ? { ownerId: null }
        : input.ownerId
          ? { ownerId: input.ownerId }
          : {}),
    ...(input.service ? { service: input.service } : {}),
    ...(input.country ? { country: input.country } : {}),
    ...(input.status ? { status: input.status } : {}),
    ...(input.reportedSource ? { reportedSource: input.reportedSource } : {}),
    ...(input.q
      ? {
          OR: [
            "name",
            "email",
            "company",
            "service",
            "description",
            "reportedCampaign",
          ].map((field) => ({ [field]: { contains: input.q } })),
        }
      : {}),
  };
  const [leads, total] = await db.$transaction([
    db.lead.findMany({
      where,
      select: summary,
      orderBy: [{ [input.sort]: input.direction }, { id: input.direction }],
      take: 25,
      skip: (input.page - 1) * 25,
    }),
    db.lead.count({ where }),
  ]);
  return {
    leads,
    total,
    page: input.page,
    pageSize: 25,
    totalPages: Math.max(1, Math.ceil(total / 25)),
    view,
    canCreate: hasPermission(user, "crm.leads.create"),
    team,
  };
}
export async function getLead(userId: string, id: string) {
  const user = await requirePermission(db, userId, "crm.leads.read");
  const lead = await db.lead.findFirst({
    where: { id: leadId.parse(id) },
    select: detail,
  });
  if (!lead) throw new AccessError(apiMessages.leadNotFound, 404);
  if (lead.ownerId !== userId && !hasPermission(user, "crm.leads.read.team"))
    throw new AccessError(apiMessages.leadAccessDenied);
  return { ...lead, canEdit: hasPermission(user, "crm.leads.update") };
}
export async function createLead(userId: string, raw: unknown) {
  const input = createLeadInput.parse(raw);
  const {
    submissionId,
    name,
    email,
    phone,
    company,
    service,
    description,
    ...extra
  } = input;
  // Hash normalized input and creator identity so retries cannot reveal another creator’s record.
  const additions = Object.fromEntries(
    Object.entries(extra).filter(
      ([key, value]) =>
        value !== "" &&
        value !== null &&
        !(key === "status" && value === "NEW_INQUIRY"),
    ),
  );
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        userId,
        submissionId,
        name,
        email,
        phone,
        company,
        service,
        description,
        ...additions,
      }),
    )
    .digest("hex");
  return withAccessChange(async (tx) => {
    await requirePermission(tx, userId, "crm.leads.create");
    const existing = await tx.lead.findUnique({
      where: { submissionId: input.submissionId },
      select: { id: true, fingerprint: true, createdById: true },
    });
    if (existing) {
      if (
        existing.createdById !== userId ||
        existing.fingerprint !== fingerprint
      )
        throw new AccessError(apiMessages.submissionConflict, 409);
      return {
        lead: await tx.lead.findUniqueOrThrow({
          where: { id: existing.id },
          select: detail,
        }),
        created: false,
      };
    }
    await checkOwner(tx, input.ownerId);
    await enforceRateLimit(tx, `lead-create:${userId}`, 30);
    const lead = await tx.lead.create({
      data: { ...input, createdById: userId, fingerprint, source: "MANUAL" },
      select: detail,
    });
    await tx.auditEvent.create({
      data: {
        actor: userId,
        action: "lead.created",
        target: lead.id,
        details: {
          source: "MANUAL",
          ownerId: input.ownerId,
          status: input.status,
        },
      },
    });
    return { lead, created: true };
  });
}
export async function updateLead(userId: string, id: string, raw: unknown) {
  const { version, ...input } = updateLeadInput.parse(raw);
  return withAccessChange(async (tx) => {
    await requirePermission(tx, userId, "crm.leads.update");
    const current = await tx.lead.findFirst({
      where: { id: leadId.parse(id) },
      select: detail,
    });
    if (!current) throw new AccessError(apiMessages.leadNotFound, 404);
    if (current.ownerId !== input.ownerId) await checkOwner(tx, input.ownerId);
    await enforceRateLimit(tx, `lead-update:${userId}`, 60);
    const changed = await tx.lead.updateMany({
      where: { id: current.id, version },
      data: { ...input, version: { increment: 1 } },
    });
    if (!changed.count)
      throw new AccessError(apiMessages.leadVersionConflict, 409);
    const fields = (Object.keys(input) as (keyof typeof input)[]).filter(
      (key) => current[key] !== input[key],
    );
    await tx.auditEvent.create({
      data: {
        actor: userId,
        action: "lead.updated",
        target: current.id,
        details: {
          fields,
          previousStatus: current.status,
          status: input.status,
          previousOwnerId: current.ownerId,
          ownerId: input.ownerId,
        },
      },
    });
    return {
      ...(await tx.lead.findUniqueOrThrow({
        where: { id: current.id },
        select: detail,
      })),
      canEdit: true,
    };
  });
}
