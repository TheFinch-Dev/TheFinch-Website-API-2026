import { verifyPassword } from "better-auth/crypto";
import { APIError } from "better-auth/api";
import type { Tx } from "./access.ts";
import { passwordReuseMessage } from "./validation.ts";

export const passwordHistoryLimit = 5;
export async function lockPasswordUser(tx: Tx, userId: string) {
  await tx.$queryRaw`SELECT id FROM User WHERE id = ${userId} FOR UPDATE`;
}
export async function preventPasswordReuse(
  tx: Tx,
  userId: string,
  password: unknown,
) {
  if (typeof password !== "string")
    throw new APIError("BAD_REQUEST", {
      message: "A new password is required.",
    });
  const history = await tx.passwordHistory.findMany({
    where: { userId, passwordHash: { not: null } },
    orderBy: { id: "desc" },
    take: passwordHistoryLimit,
    select: { passwordHash: true },
  });
  const current = await tx.authAccount.findFirst({
    where: { userId, providerId: "credential" },
    select: { password: true },
  });
  const hashes = new Set(
    [...history.map((item) => item.passwordHash), current?.password].filter(
      (hash): hash is string => !!hash,
    ),
  );
  for (const hash of hashes)
    if (await verifyPassword({ hash, password }))
      throw new APIError("BAD_REQUEST", {
        code: "PASSWORD_RECENTLY_USED",
        message: passwordReuseMessage,
      });
}
export async function recordPassword(
  tx: Tx,
  userId: string,
  passwordHash: string,
  reason: "SETUP" | "RESET" | "CHANGE",
) {
  await tx.passwordHistory.create({ data: { userId, passwordHash, reason } });
  const retained = await tx.passwordHistory.findMany({
    where: { userId, passwordHash: { not: null } },
    orderBy: { id: "desc" },
    take: passwordHistoryLimit,
    select: { id: true },
  });
  await tx.passwordHistory.updateMany({
    where: {
      userId,
      passwordHash: { not: null },
      id: { notIn: retained.map((row) => row.id) },
    },
    data: { passwordHash: null },
  });
}
