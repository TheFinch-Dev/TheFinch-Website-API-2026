import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import {
  createSection,
  emptyBlog,
} from "../src/features/blog-posts/blog-builder";
import { blogContent } from "../src/features/blog-posts/blog-validation";
import { publishBlogContent } from "../src/features/blog-posts/blog-publication";
import { db } from "../src/lib/db";
import { resetTestDatabase, seedTestRoles, testUser } from "./data";
import { sessionCookie } from "./sessions";
import { createApiServer } from "../src/app/server";
test("writing drafts retain incomplete text and punctuation; publication reports each missing requirement once", () => {
  const section = createSection("blank");
  section.columns[0].blocks = [
    {
      id: "body",
      type: "paragraph",
      data: { text: "A body without a title." },
    },
    { id: "heading", type: "header", data: { text: "", level: 3 } },
  ];
  const draft = { ...emptyBlog(), sections: [section] };
  assert.ok(blogContent.safeParse(draft).success);
  const result = publishBlogContent.safeParse({ ...draft, slug: "draft-url" });
  assert.equal(result.success, false);
  if (!result.success) {
    assert.equal(
      result.error.issues.filter((issue) => issue.path.join(".") === "title")
        .length,
      1,
    );
    assert.equal(
      result.error.issues.filter((issue) => issue.path.at(-1) === "text")
        .length,
      1,
    );
  }
  section.columns[0].blocks.pop();
  assert.ok(
    publishBlogContent.safeParse({
      ...draft,
      title: "ગુજરાતી & English — “A clear view”, 2026?!",
      slug: "retained-url",
    }).success,
  );
  assert.ok(blogContent.safeParse({ ...emptyBlog(), sections: [] }).success);
});
test("normal API saves and reloads an untitled draft; publish validation preserves public snapshots and URLs", async () => {
  await resetTestDatabase();
  await seedTestRoles();
  const user = await testUser("CMS_EDITOR");
  await db.roleAssignment.create({
    data: { userId: user.id, roleKey: "CMS_PUBLISHER" },
  });
  const token = randomUUID();
  await db.authSession.create({
    data: { userId: user.id, token, expiresAt: new Date(Date.now() + 3600000) },
  });
  const cookie = await sessionCookie(token),
    server = createApiServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/v1/blog`;
  const call = (path: string, data?: unknown, method = "POST") =>
    fetch(base + path, {
      method: data === undefined ? "GET" : method,
      headers: {
        Cookie: cookie,
        ...(data ? { "Content-Type": "application/json" } : {}),
      },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
  try {
    const section = createSection("blank");
    section.columns[0].blocks = [
      {
        id: "body",
        type: "paragraph",
        data: { text: "Content before its title." },
      },
    ];
    const response = await call("", {
      content: { ...emptyBlog(), sections: [section] },
      version: 0,
    });
    assert.equal(response.status, 201);
    const saved = await response.json();
    assert.match(saved.slug, /^draft-/);
    const loaded = await (await call("/" + saved.id)).json();
    assert.equal(loaded.draft.title, "");
    assert.equal(
      loaded.draft.sections[0].columns[0].blocks[0].data.text,
      "Content before its title.",
    );
    const rejected = await call("/" + saved.id + "/publish", { version: 0 });
    assert.equal(rejected.status, 400);
    assert.equal((await rejected.json()).validation.title.length, 1);
    assert.equal(await db.blogRevision.count(), 0);
    const title = "ગુજરાતી — punctuation, English & clarity!";
    assert.equal(
      (
        await call(
          "/" + saved.id,
          { content: { ...loaded.draft, title }, version: 0 },
          "PUT",
        )
      ).status,
      200,
    );
    assert.equal(
      (await call("/" + saved.id + "/publish", { version: 1 })).status,
      200,
    );
    const published = await db.blogPost.findUniqueOrThrow({
      where: { id: saved.id },
    });
    assert.equal(
      (
        await call(
          "/" + saved.id,
          { content: { ...loaded.draft, title: "" }, version: 2 },
          "PUT",
        )
      ).status,
      200,
    );
    assert.equal(
      (await call("/" + saved.id + "/publish", { version: 3 })).status,
      400,
    );
    const after = await db.blogPost.findUniqueOrThrow({
      where: { id: saved.id },
    });
    assert.equal(after.slug, saved.slug);
    assert.equal(after.publishedRevisionId, published.publishedRevisionId);
    const publicContent = await (
      await fetch(base.replace("/blog", "/public-blog") + "/" + saved.slug)
    ).json();
    assert.equal(publicContent.content.title, title);
    assert.ok(publicContent.html.includes("ગુજરાતી"));
  } finally {
    server.close();
    await once(server, "close");
    await resetTestDatabase();
    await db.$disconnect();
  }
});
