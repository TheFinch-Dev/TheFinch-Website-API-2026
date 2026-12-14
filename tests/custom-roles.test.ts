import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/lib/db";
import {
  createRole,
  changeRoleUser,
  deleteRole,
  listRoles,
  roleUsers,
  updateRole,
  updateUserAccess,
} from "../src/lib/administration";
import { readAccess } from "../src/lib/access";
import { resetTestDatabase, seedTestRoles, testUser } from "./data";

test("custom roles grant live permissions, audit changes and cannot be deleted while assigned", async () => {
  await resetTestDatabase();
  await seedTestRoles();
  try {
    const admin = await testUser("SUPER_ADMIN");
    const member = await testUser("SALESPERSON");
    const role = await createRole(admin.id, {
      key: "CONTENT_REVIEWER",
      name: "Content reviewer",
      description: "Reviews drafts.",
      permissions: ["shell.read", "cms.blog.read"],
    });
    assert.equal(role.isSystem, false);
    assert.ok((await listRoles(admin.id)).some((item) => item.key === role.key));

    await changeRoleUser(admin.id, role.key, { userId: member.id, action: "assign" });
    assert.ok((await roleUsers(admin.id, role.key)).find(user => user.id === member.id)?.assigned);
    assert.ok((await readAccess(member.id)).permissions.includes("cms.blog.read"));
    await assert.rejects(deleteRole(admin.id, role.key), /Reassign users/);

    await updateRole(admin.id, role.key, {
      name: "Content reviewer",
      description: "Reviews and edits drafts.",
      permissions: ["shell.read", "cms.blog.read", "cms.blog.edit"],
    });
    assert.ok((await readAccess(member.id)).permissions.includes("cms.blog.edit"));

    await updateUserAccess(admin.id, member.id, {
      status: "ACTIVE",
      roles: ["SALESPERSON"],
    });
    await deleteRole(admin.id, role.key);
    assert.equal(await db.role.findUnique({ where: { key: role.key } }), null);
    assert.equal(await db.auditEvent.count({ where: { action: { in: ["role.created", "role.user_assigned", "role.updated", "role.deleted"] } } }), 4);
  } finally {
    await resetTestDatabase();
    await db.$disconnect();
  }
});
