import assert from "node:assert/strict";
import { test } from "node:test";
import { securityHistory } from "../src/lib/security-history";
import { resetTestDatabase, seedTestRoles, testUser } from "./data";

test("security history permits self-service and restricts other users to admins", async () => {
  await resetTestDatabase();
  await seedTestRoles();
  try {
    const admin = await testUser("SUPER_ADMIN");
    const member = await testUser("SALESPERSON");
    const ownHistory = await securityHistory(member.id, { view: "logins" });
    assert.equal(ownHistory.loginTotal, 0);

    const adminHistory = await securityHistory(admin.id, {
      userId: member.id,
      view: "logins",
    });
    assert.equal(adminHistory.loginTotal, 0);

    await assert.rejects(
      securityHistory(member.id, { userId: admin.id, view: "logins" }),
    );
  } finally {
    await resetTestDatabase();
  }
});
