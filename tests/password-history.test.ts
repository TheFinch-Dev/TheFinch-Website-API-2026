import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { db } from "../src/lib/db";
import {
  lockPasswordUser,
  preventPasswordReuse,
  recordPassword,
} from "../src/lib/password-history";

test("the last five passwords cannot be reused; older hashes are cleared while dates remain", async () => {
  assert.ok(new URL(process.env.DATABASE_URL!).pathname.endsWith("_test"));
  const user = await db.user.create({
    data: { email: `history-${randomUUID()}@thefinch.test` },
  });
  try {
    const passwords = Array.from(
      { length: 6 },
      (_, index) => `History-${index + 1}-secret!`,
    );
    for (let index = 0; index < passwords.length; index++) {
      const hash = await hashPassword(passwords[index]);
      await db.$transaction(async (tx) => {
        await lockPasswordUser(tx, user.id);
        await preventPasswordReuse(tx, user.id, passwords[index]);
        await tx.authAccount.upsert({
          where: {
            providerId_accountId: {
              providerId: "credential",
              accountId: user.id,
            },
          },
          create: {
            userId: user.id,
            accountId: user.id,
            providerId: "credential",
            password: hash,
          },
          update: { password: hash },
        });
        await recordPassword(tx, user.id, hash, index ? "RESET" : "SETUP");
      });
    }
    const history = await db.passwordHistory.findMany({
      where: { userId: user.id },
      orderBy: { id: "asc" },
    });
    assert.equal(history.length, 6);
    assert.equal(history[0].passwordHash, null);
    assert.equal(history.filter((entry) => entry.passwordHash).length, 5);
    assert.ok(
      history.every((entry) => !passwords.includes(entry.passwordHash ?? "")),
    );
    for (const password of passwords.slice(1))
      await assert.rejects(
        db.$transaction((tx) => preventPasswordReuse(tx, user.id, password)),
        /last 5 passwords/,
      );
    await db.$transaction((tx) =>
      preventPasswordReuse(tx, user.id, passwords[0]),
    );
    const nextHash = await hashPassword("Next-history-secret7!");
    await assert.rejects(
      db.$transaction(async (tx) => {
        await recordPassword(tx, user.id, nextHash, "RESET");
        throw new Error("Test rollback");
      }),
      /Test rollback/,
    );
    const after = await db.passwordHistory.findMany({
      where: { userId: user.id },
      orderBy: { id: "asc" },
    });
    assert.equal(after.length, 6);
    assert.ok(
      after.every(
        (row, index) => row.passwordHash === history[index].passwordHash,
      ),
    );
  } finally {
    await db.user.delete({ where: { id: user.id } });
    await db.$disconnect();
  }
});
