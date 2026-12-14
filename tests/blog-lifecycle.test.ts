import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { db } from "../src/lib/db";
import { runDueBlogSchedules } from "../src/features/blog-posts/service";
import { createApiServer } from "../src/app/server";
import { resetTestDatabase, seedTestRoles, testUser } from "./data";
import { sessionCookie } from "./sessions";

test("Blog Trash and scheduled publication through the API", async () => {
  await resetTestDatabase();
  await seedTestRoles();
  const editor = await testUser("CMS_EDITOR"),
    publisher = await testUser("CMS_PUBLISHER");
  const server = createApiServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/v1`,
    cookies: Record<string, string> = {};
  for (const user of [editor, publisher]) {
    const token = randomUUID();
    await db.authSession.create({
      data: {
        token,
        userId: user.id,
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
    cookies[user.id] = await sessionCookie(token);
  }
  const req = (path: string, user?: string, body?: unknown, method = "POST") =>
    fetch(base + path, {
      method: body === undefined ? "GET" : method,
      headers: {
        ...(user ? { Cookie: cookies[user] } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const content = {
    title: "Lifecycle test",
    slug: "lifecycle-test",
    author: "TheFinch",
    excerpt: "",
    featuredImage: null,
    seoTitle: "",
    metaDescription: "",
    blocks: [{ type: "paragraph", data: { text: "Original body" } }],
  };
  try {
    assert.equal((await req("/blog")).status, 401);
    const created = await req("/blog", editor.id, { content, version: 0 });
    assert.equal(created.status, 201);
    const { id } = await created.json();
    assert.equal(
      (await req(`/blog/${id}/trash`, editor.id, { version: 0 })).status,
      403,
    );
    assert.equal(
      (
        await req(`/blog/${id}/schedule`, publisher.id, {
          version: 0,
          scheduledAt: new Date(0).toISOString(),
        })
      ).status,
      400,
    );
    assert.equal(
      (await req(`/blog/${id}/publish`, publisher.id, { version: 0 })).status,
      200,
    );
    let post = await (await req("/blog/" + id, editor.id)).json();
    assert.equal(
      (await req(`/blog/${id}/trash`, publisher.id, { version: post.version }))
        .status,
      200,
    );
    assert.equal((await req("/public-blog/" + content.slug)).status, 404);
    assert.equal(
      (await (await req("/blog?status=trash", editor.id)).json()).posts.length,
      1,
    );
    post = await (await req("/blog/" + id, editor.id)).json();
    assert.equal(
      (
        await req(`/blog/${id}/schedule`, publisher.id, {
          version: post.version,
          scheduledAt: new Date(Date.now() + 60000).toISOString(),
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await req(
          "/blog/" + id,
          editor.id,
          { version: post.version, content },
          "PUT",
        )
      ).status,
      409,
    );
    assert.equal(
      (
        await req(`/blog/${id}/restore-trash`, publisher.id, {
          version: post.version,
        })
      ).status,
      200,
    );
    assert.equal((await req("/public-blog/" + content.slug)).status, 404);
    post = await (await req("/blog/" + id, editor.id)).json();
    assert.equal(post.trashedAt, null);
    const trashedDue = new Date(Date.now() + 60000);
    assert.equal(
      (
        await req(`/blog/${id}/schedule`, publisher.id, {
          version: post.version,
          scheduledAt: trashedDue.toISOString(),
        })
      ).status,
      200,
    );
    post = await (await req("/blog/" + id, editor.id)).json();
    assert.equal(
      (await req(`/blog/${id}/trash`, publisher.id, { version: post.version }))
        .status,
      200,
    );
    await runDueBlogSchedules(new Date(trashedDue.getTime() + 1));
    assert.equal((await req("/public-blog/" + content.slug)).status, 404);
    post = await (await req("/blog/" + id, editor.id)).json();
    assert.equal(post.scheduledAt, null);
    assert.equal(
      (
        await req(`/blog/${id}/restore-trash`, publisher.id, {
          version: post.version,
        })
      ).status,
      200,
    );
    post = await (await req("/blog/" + id, editor.id)).json();
    const due = new Date(Date.now() + 60000);
    assert.equal(
      (
        await req(`/blog/${id}/schedule`, publisher.id, {
          version: post.version,
          scheduledAt: due.toISOString(),
        })
      ).status,
      200,
    );
    assert.equal(
      (await (await req("/blog?status=scheduled", editor.id)).json()).posts
        .length,
      1,
    );
    post = await (await req("/blog/" + id, editor.id)).json();
    assert.equal(post.scheduledContent, undefined);
    const unchanged = await req(
      "/blog/" + id,
      editor.id,
      { version: post.version, content: post.draft },
      "PUT",
    );
    assert.equal(unchanged.status, 200);
    assert.equal((await unchanged.json()).scheduleCancelled, false);
    post = await (await req("/blog/" + id, editor.id)).json();
    assert.ok(post.scheduledAt);
    assert.equal(
      (
        await req(
          "/blog/" + id,
          editor.id,
          {
            version: post.version,
            content: { ...content, title: "Edited draft" },
          },
          "PUT",
        )
      ).status,
      200,
    );
    await runDueBlogSchedules(new Date(due.getTime() + 1));
    assert.equal((await req("/public-blog/" + content.slug)).status, 404);
    post = await (await req("/blog/" + id, editor.id)).json();
    assert.equal(post.scheduledAt, null);
    const due2 = new Date(Date.now() + 120000);
    assert.equal(
      (
        await req(`/blog/${id}/schedule`, publisher.id, {
          version: post.version,
          scheduledAt: due2.toISOString(),
        })
      ).status,
      200,
    );
    await Promise.all([
      runDueBlogSchedules(new Date(due2.getTime() + 1)),
      runDueBlogSchedules(new Date(due2.getTime() + 1)),
    ]);
    const live = await (await req("/public-blog/" + content.slug)).json();
    assert.equal(live.content.title, "Edited draft");
    assert.equal(
      await db.auditEvent.count({
        where: { target: id, action: "blog.scheduled_published" },
      }),
      1,
    );
    post = await (await req("/blog/" + id, editor.id)).json();
    assert.equal(
      (
        await req(
          "/blog/" + id,
          editor.id,
          {
            version: post.version,
            content: { ...content, title: "Future edit" },
          },
          "PUT",
        )
      ).status,
      200,
    );
    post = await (await req("/blog/" + id, editor.id)).json();
    const future = new Date(Date.now() + 150000);
    assert.equal(
      (
        await req(`/blog/${id}/schedule`, publisher.id, {
          version: post.version,
          scheduledAt: future.toISOString(),
        })
      ).status,
      200,
    );
    assert.equal(
      (await (await req("/public-blog/" + content.slug)).json()).content.title,
      "Edited draft",
    );
    post = await (await req("/blog/" + id, editor.id)).json();
    assert.equal(
      (
        await req(
          "/blog/" + id,
          editor.id,
          {
            version: post.version,
            content: { ...content, title: "Later draft" },
          },
          "PUT",
        )
      ).status,
      200,
    );
    await runDueBlogSchedules(new Date(future.getTime() + 1));
    assert.equal(
      (await (await req("/public-blog/" + content.slug)).json()).content.title,
      "Edited draft",
    );
    post = await (await req("/blog/" + id, editor.id)).json();
    const due3 = new Date(Date.now() + 180000);
    assert.equal(
      (
        await req(`/blog/${id}/schedule`, publisher.id, {
          version: post.version,
          scheduledAt: due3.toISOString(),
        })
      ).status,
      200,
    );
    await db.rolePermission.delete({
      where: {
        roleKey_permissionKey: {
          roleKey: "CMS_PUBLISHER",
          permissionKey: "cms.blog.publish",
        },
      },
    });
    await runDueBlogSchedules(new Date(due3.getTime() + 1));
    post = await (await req("/blog/" + id, editor.id)).json();
    assert.equal(post.scheduledAt, null);
    assert.ok(post.scheduleError);
    assert.equal((await req("/public-blog/" + content.slug)).status, 200);
  } finally {
    server.close();
    await once(server, "close");
    await resetTestDatabase();
    await db.$disconnect();
  }
});
