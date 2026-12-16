import { z } from "zod";
import { db } from "./db.ts";
import { requirePermission } from "./access.ts";
import { trustedIpHeader } from "./login-details.ts";

const page = z.coerce.number().int().min(1).max(10000).default(1);
const historyInput = z
  .object({
    loginPage: page,
    passwordPage: page,
    view: z.enum(["logins", "passwords", "both"]).default("both"),
    userId: z.string().min(1).max(191).optional(),
  })
  .strict();
export async function securityHistory(userId: string, raw: unknown) {
  const input = historyInput.parse(raw);
  const historyUserId = input.userId ?? userId;
  if (historyUserId !== userId)
    await requirePermission(db, userId, "admin.manage");
  const pageSize = 25;
  const [logins, loginTotal, passwords, passwordTotal] = await Promise.all([
    input.view !== "passwords"
      ? db.loginHistory.findMany({
          where: { userId: historyUserId },
          orderBy: { id: "desc" },
          skip: (input.loginPage - 1) * pageSize,
          take: pageSize,
          select: {
            id: true,
            loggedAt: true,
            ipAddress: true,
            browser: true,
            operatingSystem: true,
            device: true,
            userAgent: true,
          },
        })
      : Promise.resolve([]),
    input.view !== "passwords"
      ? db.loginHistory.count({ where: { userId: historyUserId } })
      : Promise.resolve(0),
    input.view !== "logins"
      ? db.passwordHistory.findMany({
          where: { userId: historyUserId },
          orderBy: { id: "desc" },
          skip: (input.passwordPage - 1) * pageSize,
          take: pageSize,
          select: { id: true, changedAt: true, reason: true },
        })
      : Promise.resolve([]),
    input.view !== "logins"
      ? db.passwordHistory.count({ where: { userId: historyUserId } })
      : Promise.resolve(0),
  ]);
  return {
    logins: logins.map((row) => ({ ...row, id: row.id.toString() })),
    passwords: passwords.map((row) => ({ ...row, id: row.id.toString() })),
    loginPage: input.loginPage,
    passwordPage: input.passwordPage,
    pageSize,
    loginTotal,
    passwordTotal,
    ipConfigured: !!trustedIpHeader(),
  };
}
