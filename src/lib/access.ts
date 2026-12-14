import { messages as apiMessages } from "./messages.ts";
import { db } from "./db.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { AccessError } from "./errors.ts";
export type Tx = Prisma.TransactionClient;
export async function activeUser(tx: Tx, userId: string) {
  const user = await tx.user.findUnique({
    where: { id: userId },
    include: {
      assignments: { include: { role: { include: { permissions: true } } } },
    },
  });
  if (!user || user.status !== "ACTIVE")
    throw new AccessError(apiMessages.inactiveAccount);
  return user;
}
export function hasPermission(
  user: Awaited<ReturnType<typeof activeUser>>,
  permission: string,
) {
  return user.assignments.some((a) =>
    a.role.permissions.some((p) => p.permissionKey === permission),
  );
}
export async function requirePermission(
  tx: Tx,
  userId: string,
  permission: string,
) {
  const user = await activeUser(tx, userId);
  if (!hasPermission(user, permission))
    throw new AccessError(apiMessages.permissionDenied);
  return user;
}
export async function readAccess(userId: string) {
  const user = await requirePermission(db, userId, "shell.read");
  return {
    permissions: [
      ...new Set(
        user.assignments.flatMap((a) =>
          a.role.permissions.map((p) => p.permissionKey),
        ),
      ),
    ],
  };
}
// Serialize access changes on the existing administrator role to protect the last active admin.
export async function withAccessChange<T>(work: (tx: Tx) => Promise<T>) {
  return db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT name FROM Role WHERE \`key\` = 'SUPER_ADMIN' FOR UPDATE`;
      return work(tx);
    },
    { isolationLevel: "ReadCommitted", maxWait: 10000, timeout: 15000 },
  );
}
