import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { db } from "../src/lib/db";
import { createApiServer } from "../src/app/server";
import { resetTestDatabase, seedTestRoles, testUser } from "./data";
import { sessionCookie } from "./sessions";
test("Blog management uses real metadata, permissions, bounded queries and persistent public ordering", async (t) => {
  await resetTestDatabase();
  await seedTestRoles();
  const editor = await testUser("CMS_EDITOR"),
    publisher = await testUser("CMS_PUBLISHER"),
    admin = await testUser("SUPER_ADMIN");
  const cookies: Record<string, string> = {};
  for (const user of [editor, publisher, admin]) {
    const token = randomUUID();
    await db.authSession.create({
      data: {
        userId: user.id,
        token,
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
    cookies[user.id] = await sessionCookie(token);
  }
  const server = createApiServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/v1`;
  const request = (path: string, user?: string, body?: unknown) =>
    fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(user ? { Cookie: cookies[user] } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const body = {
    title: "Alpha original",
    slug: "alpha-original",
    author: "TheFinch Design",
    excerpt: "",
    featuredImage: null,
    seoTitle: "",
    metaDescription: "",
    tags: ["Product design"],
    blocks: [
      {
        type: "paragraph",
        data: { text: "Do not project this full body into the list" },
      },
    ],
  };
  let a = "",
    b = "",
    category = "";
  try {
    await t.test(
      "real counts, bylines, categories, dates and paths are projected without the body",
      async () => {
        assert.equal((await request("/blog/taxonomy/tags")).status, 401);
        assert.equal(
          (await request("/blog/taxonomy/categories", admin.id)).status,
          403,
        );
        const invalid = await request("/blog/categories", editor.id, {
          name: "",
        });
        assert.equal(invalid.status, 400);
        assert.ok((await invalid.json()).validation.name);
        const created = await (
          await request("/blog/categories", editor.id, {
            name: "Product insights",
          })
        ).json();
        category = created.id;
        const content = { ...body, categories: [created] };
        a = (
          await (
            await request("/blog", editor.id, { content, version: 0 })
          ).json()
        ).id;
        b = (
          await (
            await request("/blog", editor.id, {
              content: {
                ...content,
                title: "Beta original",
                slug: "beta-original",
              },
              version: 0,
            })
          ).json()
        ).id;
        for (const id of [a, b])
          assert.equal(
            (
              await request("/blog/" + id + "/publish", publisher.id, {
                version: 0,
              })
            ).status,
            200,
          );
        assert.equal(
          (
            await request("/blog", editor.id, {
              content: {
                ...body,
                title: "Private draft",
                slug: "private-draft",
              },
              version: 0,
            })
          ).status,
          201,
        );
        const response = await request("/blog", editor.id);
        assert.equal(response.status, 200);
        assert.match(response.headers.get("cache-control")!, /no-store/);
        const list = await response.json();
        assert.deepEqual(list.counts, {
          all: 3,
          published: 2,
          draft: 1,
          scheduled: 0,
          trash: 0,
        });
        assert.equal(list.posts[0].author, "TheFinch Design");
        assert.equal(list.posts[0].publicPath, "/blog/alpha-original");
        assert.ok(list.posts[0].updatedAt);
        assert.ok(!JSON.stringify(list).includes("Do not project"));
        assert.equal(
          (await (await request("/blog/taxonomy/categories", editor.id)).json())
            .items[0].count,
          2,
        );
        assert.equal(
          (await (await request("/blog/taxonomy/tags", editor.id)).json())
            .items[0].count,
          3,
        );
      },
    );
    await t.test(
      "search, category, tag, author, month and status filters are applied on the server",
      async () => {
        for (const query of [
          "category=" + category,
          "status=published",
          "q=original",
        ])
          assert.equal(
            (await (await request("/blog?" + query, editor.id)).json()).total,
            2,
          );
        assert.equal(
          (
            await (
              await request("/blog?tag=Product%20design", editor.id)
            ).json()
          ).total,
          3,
        );
        assert.equal(
          (await (await request("/blog?author=Nobody", editor.id)).json())
            .total,
          0,
        );
        const month = new Date().toISOString().slice(0, 7);
        assert.equal(
          (await (await request("/blog?month=" + month, editor.id)).json())
            .total,
          3,
        );
        assert.equal(
          (
            await (
              await request(
                "/blog?q=" + encodeURIComponent("' OR 1=1 --"),
                editor.id,
              )
            ).json()
          ).total,
          0,
        );
        assert.equal(
          (await request("/blog?month=2026-13", editor.id)).status,
          400,
        );
      },
    );
    await t.test(
      "newest and oldest sorting use creation time even when an older post is updated",
      async () => {
        await db.blogPost.update({
          where: { id: a },
          data: {
            createdAt: new Date("2020-01-01T00:00:00Z"),
            updatedAt: new Date("2022-01-01T00:00:00Z"),
          },
        });
        await db.blogPost.update({
          where: { id: b },
          data: {
            createdAt: new Date("2021-01-01T00:00:00Z"),
            updatedAt: new Date("2021-01-01T00:00:00Z"),
          },
        });
        const newest = await (
          await request("/blog?q=original&sort=newest", editor.id)
        ).json();
        const oldest = await (
          await request("/blog?q=original&sort=oldest", editor.id)
        ).json();
        assert.deepEqual(
          newest.posts.map((post: { id: string }) => post.id),
          [b, a],
        );
        assert.deepEqual(
          oldest.posts.map((post: { id: string }) => post.id),
          [a, b],
        );
      },
    );
    await t.test(
      "reorder persists across reads and public listing without modifying content or URLs",
      async () => {
        const beforeA = await (
            await request("/public-blog/alpha-original")
          ).json(),
          beforeB = await (await request("/public-blog/beta-original")).json();
        assert.equal(
          (
            await request("/blog/reorder", editor.id, {
              id: b,
              version: 1,
              direction: "up",
            })
          ).status,
          403,
        );
        assert.equal(
          (
            await request("/blog/reorder", publisher.id, {
              id: b,
              version: 1,
              direction: "up",
            })
          ).status,
          200,
        );
        assert.equal(
          (await (await request("/blog", editor.id)).json()).posts[0].id,
          b,
        );
        assert.equal(
          (await (await request("/public-blog")).json()).posts[0].slug,
          "beta-original",
        );
        assert.deepEqual(
          await (await request("/public-blog/alpha-original")).json(),
          beforeA,
        );
        assert.deepEqual(
          await (await request("/public-blog/beta-original")).json(),
          beforeB,
        );
        assert.equal(
          (
            await request("/blog/reorder", publisher.id, {
              id: b,
              version: 1,
              direction: "down",
            })
          ).status,
          409,
        );
      },
    );
    await t.test(
      "pagination is bounded and suspension immediately denies management actions",
      async () => {
        for (let i = 0; i < 26; i++)
          await request("/blog", editor.id, {
            content: { ...body, title: "Extra " + i, slug: "extra-" + i },
            version: 0,
          });
        assert.equal(
          (await (await request("/blog", editor.id)).json()).posts.length,
          25,
        );
        assert.equal(
          (await (await request("/blog?page=2", editor.id)).json()).posts
            .length,
          4,
        );
        await db.user.update({
          where: { id: editor.id },
          data: { status: "SUSPENDED" },
        });
        assert.equal(
          (await request("/blog/taxonomy/tags", editor.id)).status,
          403,
        );
        await db.user.update({
          where: { id: publisher.id },
          data: { status: "SUSPENDED" },
        });
        assert.equal(
          (
            await request("/blog/reorder", publisher.id, {
              id: b,
              version: 2,
              direction: "down",
            })
          ).status,
          403,
        );
      },
    );
  } finally {
    server.close();
    await once(server, "close");
    await resetTestDatabase();
    await db.$disconnect();
  }
});
