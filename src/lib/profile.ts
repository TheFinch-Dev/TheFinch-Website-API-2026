import { z } from "zod";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { db } from "./db.ts";
import { AccessError } from "./errors.ts";
import { passwordSchema } from "./auth-validation.ts";
import { lockPasswordUser, preventPasswordReuse, recordPassword } from "./password-history.ts";

const profileInput = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(120, "Keep your name to 120 characters or fewer."),
  image: z.string().url("Use a valid image URL.").max(191).refine(value => new URL(value).protocol === "https:", "Use an HTTPS image URL.").nullable().optional(),
}).strict();

/** Updates only the signed-in user's presentation name. The email remains the
 * verified account identity and is deliberately not part of this input. */
export async function updateOwnProfile(userId: string, input: unknown) {
  const { name, image } = profileInput.parse(input);
  return db.$transaction(async (tx) => {
    const user = await tx.user.update({ where: { id: userId }, data: { name, ...(image === undefined ? {} : { image }) }, select: { id: true, name: true, email: true, image: true } });
    await tx.auditEvent.create({ data: { actor: userId, action: "profile.name_updated", target: userId, details: {} } });
    return { user };
  });
}

const passwordChangeInput = z.object({
  currentPassword: z.string().min(1, "Enter your current password."),
  newPassword: passwordSchema,
}).strict();

/** The current password is required. All sessions are revoked after a direct
 * password change, preventing a stale browser from retaining access. */
export async function changeOwnPassword(userId: string, input: unknown) {
  const { currentPassword, newPassword } = passwordChangeInput.parse(input);
  await db.$transaction(async (tx) => {
    await lockPasswordUser(tx, userId);
    const account = await tx.authAccount.findFirst({ where: { userId, providerId: "credential" }, select: { id: true, password: true } });
    if (!account?.password || !(await verifyPassword({ hash: account.password, password: currentPassword }))) throw new AccessError("Current password is incorrect.", 400);
    await preventPasswordReuse(tx, userId, newPassword);
    const password = await hashPassword(newPassword);
    await tx.authAccount.update({ where: { id: account.id }, data: { password } });
    await recordPassword(tx, userId, password, "CHANGE");
    await tx.authSession.deleteMany({ where: { userId } });
    await tx.auditEvent.create({ data: { actor: userId, action: "profile.password_changed", target: userId, details: {} } });
  });
  return { signedOut: true };
}
