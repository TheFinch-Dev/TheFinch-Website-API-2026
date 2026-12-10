import { randomBytes } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { emailSchema, passwordSchema, hashToken } from "./auth-validation.ts";
export { emailSchema, hashToken } from "./auth-validation.ts";
import { z } from "zod";
import { db } from "./db.ts";
import { AccessError } from "./errors.ts";
import { roleDefinitions, type RoleKey } from "./roles.ts";
import { requirePermission, withAccessChange, type Tx } from "./access.ts";
import { appUrl, mailTransport } from "./mail.ts";
import { enforceRateLimit } from "./rate-limit.ts";
import { lockPasswordUser, preventPasswordReuse, recordPassword } from "./password-history.ts";
import { invitationInput, userAccessInput } from "./administration-validation.ts";
const newToken = () => randomBytes(32).toString("hex");
const expiry = () => new Date(Date.now() + 24 * 60 * 60 * 1000);
async function audit(tx: Tx, actor: string, action: string, target: string, details: object = {}) {
  await tx.auditEvent.create({ data: { actor, action, target, details } });
}
async function limitInvitationMail(tx: Tx, actor: string, email: string) {
  await enforceRateLimit(tx, "invitation-mail:global", 100);
  await enforceRateLimit(tx, `invitation-mail:actor:${actor}`, 20);
  await enforceRateLimit(tx, `invitation-mail:email:${hashToken(email)}`, 5);
}
export async function seedRoles(tx: Tx) {
  for (const [key, role] of Object.entries(roleDefinitions)) {
    await tx.role.upsert({ where: { key }, create: { key, name: role.name }, update: {} });
    for (const permissionKey of role.permissions) {
      await tx.permission.upsert({ where: { key: permissionKey }, create: { key: permissionKey }, update: {} });
      await tx.rolePermission.upsert({ where: { roleKey_permissionKey: { roleKey: key, permissionKey } }, create: { roleKey: key, permissionKey }, update: {} });
    }
  }
}
async function deliverInvitation(id: string, token: string) {
  const invite = await db.invitation.findUniqueOrThrow({ where: { id } });
  let delivered = true;
  try {
    await mailTransport().sendMail({ from: process.env.EMAIL_FROM, to: invite.email, subject: "Invitation to TheFinch",
      text: `You have been invited to TheFinch as ${roleDefinitions[invite.roleKey as RoleKey].name}.\n\nOpen ${appUrl()}/accept?token=${token}\n\nChoose your own password to accept, or sign in if you already have an account. This single-use invitation expires in 24 hours. If you did not expect it, ignore this email.` });
  } catch { delivered = false; }
  await withAccessChange(async tx => {
    const changed = await tx.invitation.updateMany({ where: { id, tokenHash: hashToken(token), status: "PENDING" }, data: { deliveryStatus: delivered ? "SENT" : "FAILED" } });
    if (changed.count) await audit(tx, "system:email", delivered ? "invitation.delivered" : "invitation.delivery_failed", id);
  });
  return { delivered };
}
export async function bootstrap(input: { email: string; actor: string }) {
  const email = emailSchema.parse(input.email), actor = z.string().trim().min(1).max(191).parse(input.actor), token = newToken();
  // Establish the lock row without restoring permissions on an already configured app.
  await db.role.upsert({ where: { key: "SUPER_ADMIN" }, create: { key: "SUPER_ADMIN", name: roleDefinitions.SUPER_ADMIN.name }, update: {} });
  const invite = await withAccessChange(async tx => {
    if (await tx.invitation.findUnique({ where: { bootstrapKey: "initial" } }) || await tx.roleAssignment.count({ where: { roleKey: "SUPER_ADMIN" } })) throw new AccessError("Bootstrap already completed. Use the existing administrator.", 409);
    await seedRoles(tx);
    const record = await tx.invitation.create({ data: { bootstrapKey: "initial", email, pendingEmail: email, roleKey: "SUPER_ADMIN", tokenHash: hashToken(token), expiresAt: expiry(), invitedBy: `bootstrap:${actor}` } });
    await audit(tx, `bootstrap:${actor}`, "invitation.created", record.id, { roleKey: "SUPER_ADMIN" });
    return record;
  });
  return { invitationId: invite.id, ...await deliverInvitation(invite.id, token) };
}
export async function retryBootstrap(emailInput: string, actorInput: string) {
  const email = emailSchema.parse(emailInput), actor = z.string().trim().min(1).max(191).parse(actorInput), token = newToken();
  const id = await withAccessChange(async tx => {
    if (await tx.roleAssignment.count({ where: { roleKey: "SUPER_ADMIN" } })) throw new AccessError("Owner setup is already complete.", 409);
    const invite = await tx.invitation.findFirst({ where: { bootstrapKey: "initial", email, status: "PENDING" } });
    if (!invite) throw new AccessError("No matching pending owner invitation.", 409);
    await tx.invitation.update({ where: { id: invite.id }, data: { tokenHash: hashToken(token), expiresAt: expiry(), deliveryStatus: "PENDING" } });
    await audit(tx, `bootstrap:${actor}`, "invitation.owner_resent", invite.id);
    return invite.id;
  });
  return deliverInvitation(id, token);
}
export async function inviteUser(userId: string, raw: unknown) {
  const input = invitationInput.parse(raw), token = newToken();
  const invite = await withAccessChange(async tx => {
    await requirePermission(tx, userId, "admin.manage");
    if (await tx.user.findUnique({ where: { email: input.email } })) throw new AccessError("This user already exists. Manage their existing access.", 409);
    if (await tx.invitation.findUnique({ where: { pendingEmail: input.email } })) throw new AccessError("A pending invitation already exists. Resend or revoke it.", 409);
    await limitInvitationMail(tx, userId, input.email);
    const record = await tx.invitation.create({ data: { ...input, pendingEmail: input.email, tokenHash: hashToken(token), expiresAt: expiry(), invitedBy: userId } });
    await audit(tx, userId, "invitation.created", record.id, input);
    return record;
  });
  return { id: invite.id, ...await deliverInvitation(invite.id, token) };
}
export async function changeInvitation(userId: string, id: string, action: "resend" | "revoke") {
  const token = newToken();
  await withAccessChange(async tx => {
    await requirePermission(tx, userId, "admin.manage");
    const invite = await tx.invitation.findFirst({ where: { id, status: "PENDING" } });
    if (!invite) throw new AccessError("Pending invitation not found.", 404);
    if (action === "resend") {
      await limitInvitationMail(tx, userId, invite.email);
      await tx.invitation.update({ where: { id }, data: { tokenHash: hashToken(token), expiresAt: expiry(), deliveryStatus: "PENDING" } });
    } else await tx.invitation.update({ where: { id }, data: { status: "REVOKED", pendingEmail: null } });
    await audit(tx, userId, `invitation.${action}`, id, { email: invite.email });
  });
  return action === "resend" ? deliverInvitation(id, token) : { revoked: true };
}
export async function invitationPreview(token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) throw new AccessError("Invalid invitation.", 400);
  await enforceRateLimit(db, "invitation-preview:global", 300, 60 * 1000);
  const invite = await db.invitation.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!invite || invite.status !== "PENDING" || invite.expiresAt <= new Date()) throw new AccessError("This invitation is invalid, expired or already used. Ask your administrator to resend it.", 410);
  const account = await db.authAccount.findFirst({ where: { providerId: "credential", user: { email: invite.email } } });
  return { email: invite.email, roleName: roleDefinitions[invite.roleKey as RoleKey].name, needsPassword: !account };
}
export async function acceptInvitation(userId: string | undefined, token: string, password?: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) throw new AccessError("Invalid invitation.", 400);
  await enforceRateLimit(db, "invitation-accept:global", 100);
  await enforceRateLimit(db, `invitation-accept:${hashToken(token)}`, 10);
  const passwordHash = password === undefined ? undefined : await hashPassword(passwordSchema.parse(password));
  return withAccessChange(async tx => {
    const current = await tx.invitation.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!current || current.status !== "PENDING" || current.expiresAt <= new Date()) throw new AccessError("This invitation is expired, revoked or already used.", 410);
    let user = await tx.user.findUnique({ where: { email: current.email } });
    if (user?.status === "SUSPENDED") throw new AccessError("This account is suspended.");
    if (userId && user?.id !== userId) throw new AccessError("Sign in with the verified email address that received this invitation.");
    const credential = user && await tx.authAccount.findUnique({ where: { providerId_accountId: { providerId: "credential", accountId: user.id } } });
    if (credential || !passwordHash) {
      if (!userId || !user?.authEmailVerified || !credential) throw new AccessError("Sign in with the verified email address that received this invitation.");
      if (passwordHash) throw new AccessError("Sign in to your existing account. An invitation cannot replace its password.", 409);
    } else {
      user = user ? await tx.user.update({ where: { id: user.id }, data: { authEmailVerified: true, emailVerified: user.emailVerified ?? new Date() } }) : await tx.user.create({ data: { email: current.email, name: current.email.split("@")[0], authEmailVerified: true, emailVerified: new Date() } });
      await lockPasswordUser(tx, user.id);
      await preventPasswordReuse(tx, user.id, password);
      await tx.authAccount.create({ data: { userId: user.id, accountId: user.id, providerId: "credential", password: passwordHash } });
      await recordPassword(tx, user.id, passwordHash, "SETUP");
    }
    userId = user!.id;
    if (await tx.roleAssignment.count({ where: { userId } })) throw new AccessError("Access already exists. Ask an administrator to manage your account.", 409);
    await tx.roleAssignment.create({ data: { userId, roleKey: current.roleKey } });
    await tx.invitation.update({ where: { id: current.id }, data: { status: "ACCEPTED", pendingEmail: null, acceptedBy: userId, acceptedAt: new Date() } });
    await audit(tx, userId, "invitation.accepted", current.id, { roleKey: current.roleKey });
    return { accepted: true };
  });
}
export async function updateUserAccess(userId: string, id: string, raw: unknown) {
  const input = userAccessInput.parse(raw);
  return withAccessChange(async tx => {
    await requirePermission(tx, userId, "admin.manage");
    const target = await tx.user.findUnique({ where: { id }, include: { assignments: true } });
    if (!target) throw new AccessError("User not found.", 404);
    const wasAdmin = target.status === "ACTIVE" && target.assignments.some(a => a.roleKey === "SUPER_ADMIN");
    if (wasAdmin && !(input.status === "ACTIVE" && input.roles.includes("SUPER_ADMIN"))) {
      if (await tx.user.count({ where: { status: "ACTIVE", assignments: { some: { roleKey: "SUPER_ADMIN" } } } }) <= 1) throw new AccessError("The last active Super Admin cannot be suspended or demoted.", 409);
    }
    await tx.roleAssignment.deleteMany({ where: { userId: id } });
    await tx.user.update({ where: { id }, data: { status: input.status, assignments: { create: input.roles.map(roleKey => ({ roleKey })) } } });
    if (input.status === "SUSPENDED") await tx.authSession.deleteMany({ where: { userId: id } });
    await audit(tx, userId, "user.access_updated", id, { before: { status: target.status, roles: target.assignments.map(a => a.roleKey) }, after: input });
    return { updated: true };
  });
}
