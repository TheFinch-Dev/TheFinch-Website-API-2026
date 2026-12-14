import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../src/lib/db";
import { seedRoles } from "../src/lib/administration";
import type { RoleKey } from "../src/lib/roles";
import { defaultBlogTemplate } from "../src/lib/cms-theme";
export async function resetTestDatabase() {
  const url = new URL(process.env.DATABASE_URL!);
  assert.ok(
    ["localhost", "127.0.0.1"].includes(url.hostname) &&
      url.pathname.endsWith("_test"),
    "Dedicated local test database required",
  );
  for (const remove of [
    () => db.$executeRaw`DELETE FROM BlogMediaAsset`,
    () => db.wordpressBlogSource.deleteMany(),
    () => db.blogPost.updateMany({ data: { publishedRevisionId: null } }),
    () => db.blogRevision.deleteMany(),
    () => db.blogPost.deleteMany(),
    () => db.cmsDesign.updateMany({ data: { publishedRevisionId: null } }),
    () => db.cmsDesignRevision.deleteMany(),
    () => db.cmsDesign.deleteMany(),
    () => db.blogCategory.deleteMany(),
    () => db.lead.deleteMany(),
    () => db.auditEvent.deleteMany(),
    () => db.roleAssignment.deleteMany(),
    () => db.invitation.deleteMany(),
    () => db.authSession.deleteMany(),
    () => db.authAccount.deleteMany(),
    () => db.authVerification.deleteMany(),
    () => db.loginHistory.deleteMany(),
    () => db.passwordHistory.deleteMany(),
    () => db.user.deleteMany(),
    () => db.rateLimit.deleteMany(),
    () => db.rolePermission.deleteMany(),
    () => db.permission.deleteMany(),
    () => db.role.deleteMany(),
  ])
    await remove();
  await seedTestDesign();
}
export async function seedTestRoles() {
  await db.$transaction((tx) => seedRoles(tx));
}
export async function seedTestDesign() {
  const draft = defaultBlogTemplate();
  await db.cmsDesign.create({
    data: {
      id: "blog-default",
      name: "Blog Post",
      kind: "TEMPLATE",
      contentType: "BLOG",
      defaultFor: "BLOG",
      draft,
    },
  });
  await db.cmsDesignRevision.create({
    data: {
      id: "blog-default-initial",
      designId: "blog-default",
      content: draft,
    },
  });
  await db.cmsDesign.update({
    where: { id: "blog-default" },
    data: { publishedRevisionId: "blog-default-initial" },
  });
}
export async function testUser(
  role: RoleKey,
  status: "ACTIVE" | "SUSPENDED" = "ACTIVE",
) {
  return db.user.create({
    data: {
      email: `${randomUUID()}@thefinch.test`,
      authEmailVerified: true,
      emailVerified: new Date(),
      status,
      assignments: { create: { roleKey: role } },
    },
  });
}
