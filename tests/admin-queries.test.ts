import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/lib/db";
import {
  listAdministration,
  administrationRecord,
} from "../src/lib/admin-queries";
import { leadOptions } from "../src/lib/leads";
import { resetTestDatabase, seedTestRoles, testUser } from "./data";
test("administration and owner options use bounded database pagination and current permissions", async (t) => {
  await resetTestDatabase();
  await seedTestRoles();
  try {
    const admin = await testUser("SUPER_ADMIN"),
      manager = await testUser("CRM_MANAGER");
    await db.auditEvent.create({
      data: {
        actor: admin.id,
        action: "user.access_updated",
        target: manager.id,
        details: {},
      },
    });
    for (let i = 0; i < 27; i++)
      await db.user.create({
        data: {
          email: `member-${String(i).padStart(2, "0")}@thefinch.test`,
          assignments: { create: { roleKey: "SALESPERSON" } },
        },
      });
    await t.test(
      "users are paged, searched and filtered on the server",
      async () => {
        const first = await listAdministration(admin.id, "users", {}),
          next = await listAdministration(admin.id, "users", { page: 2 });
        assert.equal(first.items.length, 25);
        assert.equal(next.items.length, 4);
        assert.equal(
          (await listAdministration(admin.id, "users", { q: "member-26" }))
            .total,
          1,
        );
        assert.equal(
          (await listAdministration(admin.id, "users", { status: "SUSPENDED" }))
            .total,
          0,
        );
        assert.equal(
          (await administrationRecord(admin.id, "users", manager.id)).record.id,
          manager.id,
        );
        await assert.rejects(listAdministration(manager.id, "users", {}));
        await assert.rejects(
          administrationRecord(admin.id, "users", "missing"),
        );
      },
    );
    await t.test(
      "invitations distinguish expired tokens without exposing token hashes",
      async () => {
        await db.invitation.create({
          data: {
            email: "expired@thefinch.test",
            pendingEmail: "expired@thefinch.test",
            roleKey: "SALESPERSON",
            tokenHash: "a".repeat(64),
            expiresAt: new Date(0),
            invitedBy: admin.id,
          },
        });
        const result = await listAdministration(admin.id, "invitations", {
          status: "EXPIRED",
        });
        assert.equal(result.total, 1);
        assert.ok(!JSON.stringify(result).includes("tokenHash"));
        assert.equal(
          (
            await listAdministration(admin.id, "invitations", {
              status: "PENDING",
            })
          ).total,
          0,
        );
      },
    );
    await t.test("activity includes the target user", async () => {
      const activity = await listAdministration(admin.id, "audit", {});
      assert.equal(activity.items[0]?.targetName, manager.email);
    });
    await t.test(
      "owner search is paged and excludes suspended users and roles without lead access",
      async () => {
        assert.equal((await leadOptions(manager.id)).owners.length, 25);
        assert.equal(
          (await leadOptions(manager.id, { q: "member-26" })).total,
          1,
        );
        await db.user.update({
          where: { email: "member-26@thefinch.test" },
          data: { status: "SUSPENDED" },
        });
        assert.equal(
          (await leadOptions(manager.id, { q: "member-26" })).total,
          0,
        );
        await assert.rejects(leadOptions(admin.id));
      },
    );
  } finally {
    await resetTestDatabase();
    await db.$disconnect();
  }
});
