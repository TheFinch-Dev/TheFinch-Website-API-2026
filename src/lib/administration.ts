import { messages as apiMessages } from "./messages.ts";
import { randomBytes } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { emailSchema, passwordSchema, hashToken } from "./auth-validation.ts";
export { emailSchema, hashToken } from "./auth-validation.ts";
import { z } from "zod";
import { db } from "./db.ts";
import { AccessError } from "./errors.ts";
import { roleDefinitions } from "./roles.ts";
import { requirePermission, withAccessChange, type Tx } from "./access.ts";
import { appUrl, mailTransport } from "./mail.ts";
import { enforceRateLimit } from "./rate-limit.ts";
import {
  lockPasswordUser,
  preventPasswordReuse,
  recordPassword,
} from "./password-history.ts";
import {
  invitationInput,
  roleCreateInput,
  roleUpdateInput,
  roleUserInput,
  userAccessInput,
} from "./administration-validation.ts";
const newToken = () => randomBytes(32).toString("hex");
const expiry = () => new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
async function audit(
  tx: Tx,
  actor: string,
  action: string,
  target: string,
  details: object = {},
) {
  await tx.auditEvent.create({ data: { actor, action, target, details } });
}
async function limitInvitationMail(tx: Tx, actor: string, email: string) {
  await enforceRateLimit(tx, "invitation-mail:global", 100);
  await enforceRateLimit(tx, `invitation-mail:actor:${actor}`, 20);
  await enforceRateLimit(tx, `invitation-mail:email:${hashToken(email)}`, 5);
}
export async function seedRoles(tx: Tx) {
  for (const [key, role] of Object.entries(roleDefinitions)) {
    await tx.role.upsert({
      where: { key },
      create: { key, name: role.name, description: role.description, isSystem: true },
      update: {},
    });
    for (const permissionKey of role.permissions) {
      await tx.permission.upsert({
        where: { key: permissionKey },
        create: { key: permissionKey },
        update: {},
      });
      await tx.rolePermission.upsert({
        where: { roleKey_permissionKey: { roleKey: key, permissionKey } },
        create: { roleKey: key, permissionKey },
        update: {},
      });
    }
  }
}
async function deliverInvitation(id: string, token: string) {
  const invite = await db.invitation.findUniqueOrThrow({
    where: { id },
    include: { role: { select: { name: true } } },
  });
  const inviter = await db.user.findUnique({
    where: { id: invite.invitedBy },
    select: { name: true, email: true },
  });
  const link = `${appUrl()}/accept-invite?token=${token}`;
  let delivered = true;
  try {
    await mailTransport().sendMail({
      from: process.env.EMAIL_FROM,
      to: invite.email,
      subject: "You're invited to TheFinch Admin",
      text: `${inviter?.name || inviter?.email || "TheFinch Admin"} invited you to TheFinch Admin.\n\nWhat you can use: ${invite.role.name}.\n\nSet your password: ${link}\n\nThis single-use link expires on ${invite.expiresAt.toISOString().slice(0, 10)}. If you did not expect it, ignore this email.`,
    });
  } catch {
    delivered = false;
  }
  await withAccessChange(async (tx) => {
    const changed = await tx.invitation.updateMany({
      where: { id, tokenHash: hashToken(token), status: "PENDING" },
      data: { deliveryStatus: delivered ? "SENT" : "FAILED" },
    });
    if (changed.count)
      await audit(
        tx,
        "system:email",
        delivered ? "invitation.delivered" : "invitation.delivery_failed",
        id,
      );
  });
  return { delivered };
}
export async function createSuperAdminSetupInvitation(emailInput: string) {
  const email = emailSchema.parse(emailInput);
  const token = newToken();
  const invitationId = await withAccessChange(async (tx) => {
    const user = await tx.user.findUnique({
      where: { email },
      select: { id: true, status: true },
    });
    if (!user || user.status !== "ACTIVE")
      throw new AccessError(apiMessages.inactiveAccount);
    const credential = await tx.authAccount.findFirst({
      where: { userId: user.id, providerId: "credential", password: { not: null } },
      select: { id: true },
    });
    if (credential) return null;
    const assignments = await tx.roleAssignment.findMany({
      where: { userId: user.id },
      select: { roleKey: true },
    });
    if (
      assignments.length !== 1 ||
      assignments[0].roleKey !== "SUPER_ADMIN"
    )
      throw new AccessError(apiMessages.accessAlreadyExists, 409);

    const existing = await tx.invitation.findUnique({
      where: { pendingEmail: email },
    });
    if (
      existing?.status === "PENDING" &&
      existing.roleKey === "SUPER_ADMIN" &&
      existing.expiresAt > new Date() &&
      existing.deliveryStatus !== "FAILED"
    )
      return null;

    const invitation = existing?.status === "PENDING"
      ? await tx.invitation.update({
          where: { id: existing.id },
          data: {
            roleKey: "SUPER_ADMIN",
            tokenHash: hashToken(token),
            expiresAt: expiry(),
            deliveryStatus: "PENDING",
            invitedBy: "system:seed-super-admin",
          },
        })
      : await tx.invitation.create({
          data: {
            email,
            pendingEmail: email,
            roleKey: "SUPER_ADMIN",
            tokenHash: hashToken(token),
            expiresAt: expiry(),
            invitedBy: "system:seed-super-admin",
          },
        });
    await audit(
      tx,
      "system:seed-super-admin",
      existing ? "invitation.owner_setup_resent" : "invitation.created",
      invitation.id,
      { roleKey: "SUPER_ADMIN" },
    );
    return invitation.id;
  });
  if (!invitationId) return null;
  const result = await deliverInvitation(invitationId, token);
  return { link: `${appUrl()}/accept-invite?token=${token}`, ...result };
}
export async function bootstrap(input: { email: string; actor: string }) {
  const email = emailSchema.parse(input.email),
    actor = z.string().trim().min(1).max(191).parse(input.actor),
    token = newToken();
  // Establish the lock row without restoring permissions on an already configured app.
  await db.role.upsert({
    where: { key: "SUPER_ADMIN" },
    create: { key: "SUPER_ADMIN", name: roleDefinitions.SUPER_ADMIN.name },
    update: {},
  });
  const invite = await withAccessChange(async (tx) => {
    if (
      (await tx.invitation.findUnique({
        where: { bootstrapKey: "initial" },
      })) ||
      (await tx.roleAssignment.count({ where: { roleKey: "SUPER_ADMIN" } }))
    )
      throw new AccessError(apiMessages.bootstrapCompleted, 409);
    await seedRoles(tx);
    const record = await tx.invitation.create({
      data: {
        bootstrapKey: "initial",
        email,
        pendingEmail: email,
        roleKey: "SUPER_ADMIN",
        tokenHash: hashToken(token),
        expiresAt: expiry(),
        invitedBy: `bootstrap:${actor}`,
      },
    });
    await audit(tx, `bootstrap:${actor}`, "invitation.created", record.id, {
      roleKey: "SUPER_ADMIN",
    });
    return record;
  });
  return {
    invitationId: invite.id,
    ...(await deliverInvitation(invite.id, token)),
  };
}
export async function retryBootstrap(emailInput: string, actorInput: string) {
  const email = emailSchema.parse(emailInput),
    actor = z.string().trim().min(1).max(191).parse(actorInput),
    token = newToken();
  const id = await withAccessChange(async (tx) => {
    if (await tx.roleAssignment.count({ where: { roleKey: "SUPER_ADMIN" } }))
      throw new AccessError(apiMessages.ownerSetupCompleted, 409);
    const invite = await tx.invitation.findFirst({
      where: { bootstrapKey: "initial", email, status: "PENDING" },
    });
    if (!invite) throw new AccessError(apiMessages.ownerInvitationMissing, 409);
    await tx.invitation.update({
      where: { id: invite.id },
      data: {
        tokenHash: hashToken(token),
        expiresAt: expiry(),
        deliveryStatus: "PENDING",
      },
    });
    await audit(tx, `bootstrap:${actor}`, "invitation.owner_resent", invite.id);
    return invite.id;
  });
  return deliverInvitation(id, token);
}
export async function inviteUser(userId: string, raw: unknown) {
  const input = invitationInput.parse(raw),
    token = newToken();
  const invite = await withAccessChange(async (tx) => {
    await requirePermission(tx, userId, "admin.manage");
    if (!(await tx.role.findUnique({ where: { key: input.roleKey } })))
      throw new AccessError(apiMessages.roleNotFound, 404);
    if (await tx.user.findUnique({ where: { email: input.email } }))
      throw new AccessError(apiMessages.userAlreadyExists, 409);
    if (
      await tx.invitation.findUnique({ where: { pendingEmail: input.email } })
    )
      throw new AccessError(apiMessages.invitationPending, 409);
    await limitInvitationMail(tx, userId, input.email);
    const record = await tx.invitation.create({
      data: {
        ...input,
        pendingEmail: input.email,
        tokenHash: hashToken(token),
        expiresAt: expiry(),
        invitedBy: userId,
      },
    });
    await audit(tx, userId, "invitation.created", record.id, input);
    return record;
  });
  return { id: invite.id, ...(await deliverInvitation(invite.id, token)) };
}
export async function changeInvitation(
  userId: string,
  id: string,
  action: "resend" | "revoke",
) {
  const token = newToken();
  await withAccessChange(async (tx) => {
    await requirePermission(tx, userId, "admin.manage");
    const invite = await tx.invitation.findFirst({
      where: { id, status: "PENDING" },
    });
    if (!invite)
      throw new AccessError(apiMessages.pendingInvitationNotFound, 404);
    if (action === "resend") {
      await limitInvitationMail(tx, userId, invite.email);
      await tx.invitation.update({
        where: { id },
        data: {
          tokenHash: hashToken(token),
          expiresAt: expiry(),
          deliveryStatus: "PENDING",
        },
      });
    } else
      await tx.invitation.update({
        where: { id },
        data: { status: "REVOKED", pendingEmail: null },
      });
    await audit(tx, userId, `invitation.${action}`, id, {
      email: invite.email,
    });
  });
  return action === "resend" ? deliverInvitation(id, token) : { revoked: true };
}
export async function invitationPreview(token: string) {
  if (!/^[a-f0-9]{64}$/.test(token))
    throw new AccessError(apiMessages.invalidInvitation, 400);
  await enforceRateLimit(db, "invitation-preview:global", 300, 60 * 1000);
  const invite = await db.invitation.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { role: { select: { name: true } } },
  });
  if (!invite || invite.status !== "PENDING" || invite.expiresAt <= new Date())
    throw new AccessError(apiMessages.invitationUnavailable, 410);
  const account = await db.authAccount.findFirst({
    where: { providerId: "credential", user: { email: invite.email } },
  });
  return {
    email: invite.email,
    roleName: invite.role.name,
    needsPassword: !account,
  };
}
export async function acceptInvitation(
  userId: string | undefined,
  token: string,
  password?: string,
) {
  if (!/^[a-f0-9]{64}$/.test(token))
    throw new AccessError(apiMessages.invalidInvitation, 400);
  await enforceRateLimit(db, "invitation-accept:global", 100);
  await enforceRateLimit(db, `invitation-accept:${hashToken(token)}`, 10);
  const passwordHash =
    password === undefined
      ? undefined
      : await hashPassword(passwordSchema.parse(password));
  return withAccessChange(async (tx) => {
    const current = await tx.invitation.findUnique({
      where: { tokenHash: hashToken(token) },
    });
    if (
      !current ||
      current.status !== "PENDING" ||
      current.expiresAt <= new Date()
    )
      throw new AccessError(apiMessages.invitationExpired, 410);
    let user = await tx.user.findUnique({ where: { email: current.email } });
    if (user?.status === "SUSPENDED")
      throw new AccessError(apiMessages.accountSuspended);
    if (userId && user?.id !== userId)
      throw new AccessError(apiMessages.invitationRecipientMismatch);
    const credential =
      user &&
      (await tx.authAccount.findUnique({
        where: {
          providerId_accountId: {
            providerId: "credential",
            accountId: user.id,
          },
        },
      }));
    if (credential || !passwordHash) {
      if (!userId || !user?.authEmailVerified || !credential)
        throw new AccessError(apiMessages.invitationRecipientMismatch);
      if (passwordHash)
        throw new AccessError(apiMessages.invitationRequiresSignIn, 409);
    } else {
      user = user
        ? await tx.user.update({
            where: { id: user.id },
            data: {
              authEmailVerified: true,
              emailVerified: user.emailVerified ?? new Date(),
            },
          })
        : await tx.user.create({
            data: {
              email: current.email,
              name: current.email.split("@")[0],
              authEmailVerified: true,
              emailVerified: new Date(),
            },
          });
      await lockPasswordUser(tx, user.id);
      await preventPasswordReuse(tx, user.id, password);
      await tx.authAccount.create({
        data: {
          userId: user.id,
          accountId: user.id,
          providerId: "credential",
          password: passwordHash,
        },
      });
      await recordPassword(tx, user.id, passwordHash, "SETUP");
    }
    userId = user!.id;
    const assignments = await tx.roleAssignment.findMany({
      where: { userId },
      select: { roleKey: true },
    });
    const keepsSeededSuperAdmin =
      !credential &&
      Boolean(passwordHash) &&
      current.roleKey === "SUPER_ADMIN" &&
      assignments.length === 1 &&
      assignments[0].roleKey === "SUPER_ADMIN";
    if (assignments.length && !keepsSeededSuperAdmin)
      throw new AccessError(apiMessages.accessAlreadyExists, 409);
    if (!assignments.length)
      await tx.roleAssignment.create({
        data: { userId, roleKey: current.roleKey },
      });
    await tx.invitation.update({
      where: { id: current.id },
      data: {
        status: "ACCEPTED",
        pendingEmail: null,
        acceptedBy: userId,
        acceptedAt: new Date(),
      },
    });
    await audit(tx, userId, "invitation.accepted", current.id, {
      roleKey: current.roleKey,
    });
    return { accepted: true };
  });
}
export async function updateUserAccess(
  userId: string,
  id: string,
  raw: unknown,
) {
  const input = userAccessInput.parse(raw);
  return withAccessChange(async (tx) => {
    await requirePermission(tx, userId, "admin.manage");
    const target = await tx.user.findUnique({
      where: { id },
      include: { assignments: { include: { role: { include: { permissions: true } } } } },
    });
    if (!target) throw new AccessError(apiMessages.userNotFound, 404);
    const existingRoles = await tx.role.findMany({ where: { key: { in: input.roles } }, select: { key: true, permissions: { select: { permissionKey: true } } } });
    if (existingRoles.length !== input.roles.length) throw new AccessError(apiMessages.roleNotFound, 404);
    const wasAdmin =
      target.status === "ACTIVE" &&
      target.assignments.some((a) => a.role.permissions.some((permission) => permission.permissionKey === "admin.manage"));
    const willBeAdmin = input.status === "ACTIVE" && existingRoles.some((role) => role.permissions.some((permission) => permission.permissionKey === "admin.manage"));
    if (
      wasAdmin &&
      !willBeAdmin
    ) {
      if (
        (await tx.user.count({
          where: {
            status: "ACTIVE",
            assignments: { some: { role: { permissions: { some: { permissionKey: "admin.manage" } } } } },
          },
        })) <= 1
      )
        throw new AccessError(apiMessages.lastAdminRequired, 409);
    }
    await tx.roleAssignment.deleteMany({ where: { userId: id } });
    await tx.user.update({
      where: { id },
      data: {
        status: input.status,
        assignments: { create: input.roles.map((roleKey) => ({ roleKey })) },
      },
    });
    if (input.status === "SUSPENDED")
      await tx.authSession.deleteMany({ where: { userId: id } });
    await audit(tx, userId, "user.access_updated", id, {
      before: {
        status: target.status,
        roles: target.assignments.map((a) => a.roleKey),
      },
      after: input,
    });
    return { updated: true };
  });
}

async function ensureAdministratorRemains(tx: Tx) {
  const administrators = await tx.user.count({
    where: { status: "ACTIVE", assignments: { some: { role: { permissions: { some: { permissionKey: "admin.manage" } } } } } },
  });
  if (!administrators) throw new AccessError(apiMessages.lastAdminRequired, 409);
}

const roleView = { key: true, name: true, description: true, isSystem: true, permissions: { select: { permissionKey: true } }, _count: { select: { assignments: true, invitations: true } } } as const;
export async function listRoles(userId: string) {
  await requirePermission(db, userId, "admin.manage");
  return db.role.findMany({ select: roleView, orderBy: [{ isSystem: "desc" }, { name: "asc" }] });
}
export async function roleRecord(userId: string, key: string) {
  await requirePermission(db, userId, "admin.manage");
  const role = await db.role.findUnique({ where: { key }, select: roleView });
  if (!role) throw new AccessError(apiMessages.roleNotFound, 404);
  return role;
}
export async function createRole(userId: string, raw: unknown) {
  const input = roleCreateInput.parse(raw);
  return withAccessChange(async (tx) => {
    await requirePermission(tx, userId, "admin.manage");
    if (await tx.role.findUnique({ where: { key: input.key } })) throw new AccessError(apiMessages.roleAlreadyExists, 409);
    for (const key of input.permissions) await tx.permission.upsert({ where: { key }, create: { key }, update: {} });
    const role = await tx.role.create({ data: { key: input.key, name: input.name, description: input.description, permissions: { create: input.permissions.map((permissionKey) => ({ permissionKey })) } }, select: roleView });
    await audit(tx, userId, "role.created", role.key, { name: role.name, permissions: input.permissions });
    return role;
  });
}
export async function updateRole(userId: string, key: string, raw: unknown) {
  const input = roleUpdateInput.parse(raw);
  return withAccessChange(async (tx) => {
    await requirePermission(tx, userId, "admin.manage");
    const role = await tx.role.findUnique({ where: { key }, select: { key: true, isSystem: true } });
    if (!role) throw new AccessError(apiMessages.roleNotFound, 404);
    if (role.key === "SUPER_ADMIN" && !input.permissions.includes("admin.manage")) throw new AccessError(apiMessages.superAdminPermissionRequired, 409);
    for (const permissionKey of input.permissions) await tx.permission.upsert({ where: { key: permissionKey }, create: { key: permissionKey }, update: {} });
    await tx.rolePermission.deleteMany({ where: { roleKey: key } });
    const updated = await tx.role.update({ where: { key }, data: { ...(role.isSystem ? {} : { name: input.name, description: input.description }), permissions: { create: input.permissions.map((permissionKey) => ({ permissionKey })) } }, select: roleView });
    await ensureAdministratorRemains(tx);
    await audit(tx, userId, "role.updated", key, { permissions: input.permissions });
    return updated;
  });
}
export async function deleteRole(userId: string, key: string) {
  return withAccessChange(async (tx) => {
    await requirePermission(tx, userId, "admin.manage");
    const role = await tx.role.findUnique({ where: { key }, include: { _count: { select: { assignments: true, invitations: true } } } });
    if (!role) throw new AccessError(apiMessages.roleNotFound, 404);
    if (role.isSystem) throw new AccessError(apiMessages.systemRoleProtected, 409);
    if (role._count.assignments || role._count.invitations) throw new AccessError(apiMessages.roleInUse, 409);
    await tx.rolePermission.deleteMany({ where: { roleKey: key } });
    await tx.role.delete({ where: { key } });
    await ensureAdministratorRemains(tx);
    await audit(tx, userId, "role.deleted", key, { name: role.name });
    return { deleted: true };
  });
}

export async function roleUsers(userId: string, key: string) {
  await requirePermission(db, userId, "admin.manage");
  if (!(await db.role.findUnique({ where: { key }, select: { key: true } })))
    throw new AccessError(apiMessages.roleNotFound, 404);
  const users = await db.user.findMany({
    where: { status: "ACTIVE" },
    select: { id: true, name: true, email: true, assignments: { select: { roleKey: true } } },
    orderBy: [{ name: "asc" }, { email: "asc" }], take: 100,
  });
  return users.map((user) => ({ ...user, assigned: user.assignments.some((assignment) => assignment.roleKey === key) }));
}

export async function changeRoleUser(userId: string, key: string, raw: unknown) {
  const input = roleUserInput.parse(raw);
  return withAccessChange(async (tx) => {
    await requirePermission(tx, userId, "admin.manage");
    const [role, target] = await Promise.all([
      tx.role.findUnique({ where: { key }, include: { permissions: true } }),
      tx.user.findUnique({ where: { id: input.userId }, include: { assignments: { include: { role: { include: { permissions: true } } } } } }),
    ]);
    if (!role) throw new AccessError(apiMessages.roleNotFound, 404);
    if (!target) throw new AccessError(apiMessages.userNotFound, 404);
    const assigned = target.assignments.some((assignment) => assignment.roleKey === key);
    if (input.action === "assign" && !assigned) {
      await tx.roleAssignment.create({ data: { userId: target.id, roleKey: key } });
    }
    if (input.action === "remove" && assigned) {
      const isAdmin = target.status === "ACTIVE" && target.assignments.some((assignment) => assignment.role.permissions.some((permission) => permission.permissionKey === "admin.manage"));
      const removesAdmin = role.permissions.some((permission) => permission.permissionKey === "admin.manage");
      if (isAdmin && removesAdmin && (await tx.user.count({ where: { status: "ACTIVE", assignments: { some: { role: { permissions: { some: { permissionKey: "admin.manage" } } } } } } })) <= 1)
        throw new AccessError(apiMessages.lastAdminRequired, 409);
      if (target.assignments.length <= 1) throw new AccessError(apiMessages.userRoleRequired, 409);
      await tx.roleAssignment.deleteMany({ where: { userId: target.id, roleKey: key } });
    }
    await audit(tx, userId, input.action === "assign" ? "role.user_assigned" : "role.user_removed", key, { userId: target.id, email: target.email });
    return { updated: true };
  });
}
