import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { db } from "../src/lib/db";
import { createApiServer } from "../src/app/server";
import { resetTestDatabase, seedTestRoles, testUser } from "./data";
import { sessionCookie } from "./sessions";

test("Blog requests through the normal API entry point", async (t) => {
  await resetTestDatabase();
  await seedTestRoles();
  const editor = await testUser("CMS_EDITOR"),
    publisher = await testUser("CMS_PUBLISHER"),
    admin = await testUser("SUPER_ADMIN");
  const server = createApiServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/v1`;
  const cookies: Record<string, string> = {};
  for (const user of [editor, publisher, admin]) {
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
  const request = (
    path: string,
    userId?: string,
    body?: unknown,
    method = "POST",
  ) =>
    fetch(base + path, {
      method: body === undefined ? "GET" : method,
      headers: {
        ...(userId ? { Cookie: cookies[userId] } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const content = {
    title: "HTTP sample",
    slug: "http-sample",
    author: "TheFinch",
    excerpt: "",
    featuredImage: null,
    seoTitle: "",
    metaDescription: "",
    blocks: [
      {
        type: "header",
        data: {
          text: 'A <strong>bold</strong> <em>heading</em> <a href="/blog">link</a>',
          level: 4,
        },
      },
      { type: "paragraph", data: { text: "Public body" } },
    ],
  };
  let id = "";
  try {
    await t.test(
      "missing session, direct access denial and inline validation have stable errors",
      async () => {
        assert.equal((await request("/blog")).status, 401);
        assert.equal((await request("/blog", admin.id)).status, 403);
        const invalid = await request("/blog", editor.id, {
          content: { ...content, slug: "bad slug" },
          version: 0,
        });
        assert.equal(invalid.status, 400);
        const data = await invalid.json();
        assert.equal(data.code, "VALIDATION_ERROR");
        assert.ok(data.validation["content.slug"]);
        assert.ok(data.requestId);
        const saved = await request("/blog", editor.id, {
          content,
          version: 0,
        });
        assert.equal(saved.status, 201);
        id = (await saved.json()).id;
        assert.equal(
          (await request("/public-blog/" + content.slug)).status,
          404,
        );
      },
    );
    await t.test(
      "private imported posts are session-only without granting CMS read access",
      async () => {
        const privateContent = {
          ...content,
          title: "Private imported source",
          slug: "private-imported-source",
        };
        const post = await db.blogPost.create({
          data: {
            title: privateContent.title,
            slug: privateContent.slug,
            draft: privateContent,
            createdById: editor.id,
          },
        });
        await db.wordpressBlogSource.create({
          data: {
            sourceSite: "thefinch.design",
            sourceId: 10430,
            sourceStatus: "private",
            sourceHash: "a".repeat(64),
            source: { privateMetadata: "not returned" },
            targetPostId: post.id,
          },
        });
        assert.equal(
          (await request("/public-blog/" + privateContent.slug)).status,
          404,
        );
        assert.equal((await request("/blog/" + post.id, admin.id)).status, 403);
        assert.equal(
          (await request("/blog/private/" + privateContent.slug)).status,
          401,
        );
        const response = await request(
          "/blog/private/" + privateContent.slug,
          editor.id,
        );
        assert.equal(
          (await request("/blog/private/" + privateContent.slug, admin.id))
            .status,
          403,
        );
        assert.equal(response.status, 200);
        assert.equal(
          response.headers.get("cache-control"),
          "private, no-store",
        );
        const detail = await response.json();
        assert.equal(detail.content.title, privateContent.title);
        assert.equal(detail.private, true);
        assert.ok(!JSON.stringify(detail).includes("privateMetadata"));
      },
    );
    await t.test(
      "publisher action, immutable snapshot, version conflicts and restore are enforced",
      async () => {
        assert.equal(
          (await request(`/blog/${id}/publish`, editor.id, { version: 0 }))
            .status,
          403,
        );
        assert.equal(
          (await request(`/blog/${id}/publish`, publisher.id, { version: 0 }))
            .status,
          200,
        );
        const detail = await (await request("/blog/" + id, editor.id)).json();
        assert.equal(
          detail.draft.sections[0].columns[0].blocks[0].data.level,
          4,
        );
        const published = await (
          await request("/public-blog/" + content.slug)
        ).json();
        assert.equal((published.html.match(/<h1\b/g) ?? []).length, 1);
        assert.ok(published.html.includes('<h4 id="a-bold-heading-link">'));
        assert.ok(published.html.includes("<strong>bold</strong>"));
        assert.ok(published.html.includes("<em>heading</em>"));
        assert.ok(published.html.includes('href="/blog"'));
        assert.equal(
          (
            await request(
              "/blog/" + id,
              editor.id,
              {
                content: { ...content, title: "Private title" },
                version: detail.version,
              },
              "PUT",
            )
          ).status,
          200,
        );
        const publicResponse = await request("/public-blog/" + content.slug);
        assert.equal(publicResponse.status, 200);
        assert.ok(!(await publicResponse.text()).includes("Private title"));
        assert.equal(
          (await request(`/blog/${id}/publish`, publisher.id, { version: 0 }))
            .status,
          409,
        );
        assert.equal(
          (
            await request(`/blog/${id}/restore`, publisher.id, {
              version: detail.version + 1,
              revisionId: detail.publishedRevisionId,
            })
          ).status,
          200,
        );
      },
    );
    await t.test(
      "unexpected failures are redacted at the request boundary",
      async () => {
        const original = db.blogPost.count;
        db.blogPost.count = (() => {
          throw new Error("password=DO_NOT_LEAK");
        }) as typeof original;
        try {
          const response = await request("/blog", editor.id);
          assert.equal(response.status, 500);
          const data = await response.json();
          assert.equal(data.code, "INTERNAL_ERROR");
          assert.ok(data.requestId);
          assert.ok(!JSON.stringify(data).includes("DO_NOT_LEAK"));
        } finally {
          db.blogPost.count = original;
        }
      },
    );
    await t.test(
      "bounded pagination and API latency are measured separately from browser timing",
      async () => {
        for (let i = 0; i < 26; i++)
          await db.blogPost.create({
            data: {
              title: `Performance ${i}`,
              slug: `performance-${i}`,
              draft: content,
              createdById: editor.id,
            },
          });
        assert.equal(
          (await (await request("/blog", editor.id)).json()).posts.length,
          25,
        );
        assert.equal(
          (await (await request("/blog?page=2", editor.id)).json()).posts
            .length,
          3,
        );
        const times: number[] = [];
        let errors = 0;
        for (let batch = 0; batch < 6; batch++)
          await Promise.all(
            Array.from({ length: 5 }, async () => {
              const response = await request("/blog", editor.id);
              if (!response.ok) errors++;
              times.push(
                Number(
                  /dur=([\d.]+)/.exec(
                    response.headers.get("server-timing")!,
                  )![1],
                ),
              );
              await response.arrayBuffer();
            }),
          );
        times.sort((a, b) => a - b);
        const result = {
          dataset: 28,
          requests: 30,
          concurrency: 5,
          p50Ms: times[14],
          p95Ms: times[28],
          errors,
          errorRate: errors / 30,
          timing: "API handler only; not browser or network duration",
        };
        await mkdir(".local/cms-demo", { recursive: true });
        await writeFile(
          ".local/cms-demo/performance-private-post.json",
          JSON.stringify(result, null, 2),
        );
        assert.equal(errors, 0);
      },
    );
    await t.test(
      "session expiry, deletion, revocation and suspension are checked live",
      async () => {
        await db.authSession.updateMany({
          where: { userId: editor.id },
          data: { expiresAt: new Date(0) },
        });
        assert.equal((await request("/blog", editor.id)).status, 401);
        await db.authSession.deleteMany({ where: { userId: editor.id } });
        assert.equal((await request("/blog", editor.id)).status, 401);
        await db.rolePermission.delete({
          where: {
            roleKey_permissionKey: {
              roleKey: "CMS_PUBLISHER",
              permissionKey: "cms.blog.publish",
            },
          },
        });
        const detail = await (
          await request("/blog/" + id, publisher.id)
        ).json();
        assert.equal(
          (
            await request(`/blog/${id}/unpublish`, publisher.id, {
              version: detail.version,
            })
          ).status,
          403,
        );
        await db.user.update({
          where: { id: publisher.id },
          data: { status: "SUSPENDED" },
        });
        assert.equal((await request("/blog/" + id, publisher.id)).status, 403);
      },
    );
  } finally {
    server.close();
    await once(server, "close");
    await resetTestDatabase();
    await db.$disconnect();
  }
});
