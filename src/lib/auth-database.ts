import { prismaAdapter } from "better-auth/adapters/prisma";
import type { DBTransactionAdapter } from "better-auth/adapters";
import { db } from "./db.ts";
import { tryGetCurrentAuthEndpointContext } from "@better-auth/core/context";
import type { Tx } from "./access.ts";
import {
  lockPasswordUser,
  preventPasswordReuse,
  recordPassword,
} from "./password-history.ts";
import { loginDetails } from "./login-details.ts";

function withAtomicConsume(
  adapter: DBTransactionAdapter,
  tx: Tx,
): DBTransactionAdapter {
  return {
    ...adapter,
    async consumeOne<T>(
      input: Parameters<DBTransactionAdapter["consumeOne"]>[0],
    ) {
      if (input.model !== "verification") return adapter.consumeOne<T>(input);
      const row = await adapter.findOne<{
        id: string;
        value: string;
        expiresAt: Date;
      }>(input);
      if (!row) return null;
      await lockPasswordUser(tx, row.value);
      if (new Date(row.expiresAt).getTime() <= Date.now()) return null;
      // Prisma/MySQL delete-and-return can return a stale row to a racing transaction; affected count is the gate.
      const count = await adapter.deleteMany({
        ...input,
        where: [...input.where, { field: "id", value: row.id }],
      });
      if (count !== 1) return null;
      // This configuration issues only password-reset verifications; invalidate the user's other reset links too.
      await adapter.deleteMany({
        model: input.model,
        where: [{ field: "value", value: row.value }],
      });
      return row as T;
    },
  };
}

function withSecurityHistory(
  adapter: DBTransactionAdapter,
  tx: Tx,
): DBTransactionAdapter {
  const context = () => tryGetCurrentAuthEndpointContext();
  const reason = () =>
    context()?.path === "/reset-password"
      ? ("RESET" as const)
      : ("CHANGE" as const);
  const preparePassword = async (
    input: Parameters<DBTransactionAdapter["update"]>[0],
  ) => {
    if (input.model !== "account" || typeof input.update.password !== "string")
      return [];
    const accounts = await adapter.findMany<{
      userId: string;
      providerId: string;
    }>({ model: "account", where: input.where, limit: 2 });
    const users = accounts.filter(
      (account) => account.providerId === "credential",
    );
    if (users.length > 1)
      throw new Error("Bulk credential updates are unsupported");
    for (const account of users) {
      await lockPasswordUser(tx, account.userId);
      await preventPasswordReuse(
        tx,
        account.userId,
        context()?.body?.newPassword,
      );
    }
    return users;
  };
  return {
    ...adapter,
    async create<T extends Record<string, unknown>, R = T>(input: {
      model: string;
      data: Omit<T, "id">;
      select?: string[];
      forceAllowId?: boolean;
    }) {
      const data = input.data as Record<string, unknown>;
      const credential =
        input.model === "account" &&
        data.providerId === "credential" &&
        typeof data.password === "string";
      if (credential) {
        await lockPasswordUser(tx, String(data.userId));
        await preventPasswordReuse(
          tx,
          String(data.userId),
          context()?.body?.newPassword,
        );
      }
      const metadata = loginDetails(
        context()?.headers ?? context()?.request?.headers,
      );
      const created = await adapter.create<T, R>(
        input.model === "session"
          ? {
              ...input,
              data: {
                ...input.data,
                ipAddress: metadata.ipAddress ?? "",
                userAgent: metadata.userAgent ?? "",
              },
            }
          : input,
      );
      if (credential)
        await recordPassword(
          tx,
          String(data.userId),
          String(data.password),
          reason(),
        );
      if (input.model === "session" && context()?.path === "/sign-in/email")
        await tx.loginHistory.create({
          data: { userId: String(data.userId), ...metadata },
        });
      return created;
    },
    async update<T>(input: Parameters<DBTransactionAdapter["update"]>[0]) {
      const users = await preparePassword(input);
      const result = await adapter.update<T>(input);
      if (result)
        for (const account of users)
          await recordPassword(
            tx,
            account.userId,
            input.update.password,
            reason(),
          );
      return result;
    },
    async updateMany(input: Parameters<DBTransactionAdapter["updateMany"]>[0]) {
      const users = await preparePassword(input);
      const count = await adapter.updateMany(input);
      if (count)
        for (const account of users)
          await recordPassword(
            tx,
            account.userId,
            input.update.password,
            reason(),
          );
      return count;
    },
  };
}

const adapterFactory = prismaAdapter(db, {
  provider: "mysql",
  transaction: true,
});
export const authDatabase: typeof adapterFactory = (options) => {
  const adapter = adapterFactory(options);
  const transaction: typeof adapter.transaction = (callback) =>
    db.$transaction(
      (tx) => {
        const scoped = prismaAdapter(tx, {
          provider: "mysql",
          transaction: false,
        })(options);
        return callback(withSecurityHistory(withAtomicConsume(scoped, tx), tx));
      },
      { isolationLevel: "ReadCommitted", timeout: 15000 },
    );
  return {
    ...adapter,
    create: (input) =>
      ["session", "account"].includes(input.model)
        ? transaction((tx) => tx.create(input))
        : adapter.create(input),
    update: (input) =>
      input.model === "account" && typeof input.update.password === "string"
        ? transaction((tx) => tx.update(input))
        : adapter.update(input),
    updateMany: (input) =>
      input.model === "account" && typeof input.update.password === "string"
        ? transaction((tx) => tx.updateMany(input))
        : adapter.updateMany(input),
    consumeOne: (input) => transaction((tx) => tx.consumeOne(input)),
    transaction,
  };
};
