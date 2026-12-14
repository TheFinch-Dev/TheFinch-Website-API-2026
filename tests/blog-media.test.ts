import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { db } from "../src/lib/db.ts";
import { createApiServer } from "../src/app/server.ts";
import { decodeImage } from "../src/features/blog-posts/blog-media-store.ts";
import { resetTestDatabase, seedTestRoles, testUser } from "./data.ts";
import { sessionCookie } from "./sessions.ts";
import {
  createBlock,
  createSection,
  emptyBlog,
} from "../src/features/blog-posts/blog-builder.ts";
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
test("image bytes reject unsafe types, malformed base64 and oversized uploads", () => {
  assert.equal(
    decodeImage({ filename: "pixel.png", data: png }).mime,
    "image/png",
  );
  for (const data of [
    "<svg/>",
    "not base64",
    Buffer.from("<svg><script>bad()</script></svg>").toString("base64"),
    "A".repeat(2796208),
  ])
    assert.throws(() => decodeImage({ filename: "fake.png", data }));
});
test("media entry points enforce permission, origin, private drafts and published snapshots", async () => {
  await resetTestDatabase();
  await seedTestRoles();
  const user = await testUser("CMS_EDITOR"),
    admin = await testUser("SUPER_ADMIN");
  await db.roleAssignment.create({
    data: { userId: user.id, roleKey: "CMS_PUBLISHER" },
  });
  const cookies = new Map<string, string>();
  for (const person of [user, admin]) {
    const token = randomUUID();
    await db.authSession.create({
      data: {
        userId: person.id,
        token,
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
    cookies.set(person.id, await sessionCookie(token));
  }
  const previous = process.env.BLOG_MEDIA_ROOT,
    root = await mkdtemp(join(resolve(".local"), "media-test-"));
  process.env.BLOG_MEDIA_ROOT = root;
  const server = createApiServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/v1`;
  const call = (
    path: string,
    actor?: string,
    body?: unknown,
    method = "POST",
    origin = process.env.AUTH_URL,
  ) =>
    fetch(base + path, {
      method: body === undefined ? "GET" : method,
      headers: {
        ...(actor ? { Cookie: cookies.get(actor)! } : {}),
        ...(body === undefined
          ? {}
          : { "Content-Type": "application/json", Origin: origin! }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  try {
    assert.equal((await call("/blog/media")).status, 401);
    assert.equal((await call("/blog/media", admin.id)).status, 403);
    assert.equal(
      (
        await call(
          "/blog/media",
          user.id,
          { filename: "x.png", data: png },
          "POST",
          "https://untrusted.example",
        )
      ).status,
      403,
    );
    assert.equal(
      (await call("/blog/media", user.id, { filename: "x.png", data: "bad" }))
        .status,
      400,
    );
    const response = await call("/blog/media", user.id, {
      filename: "Test pixel.png",
      data: png,
    });
    assert.equal(response.status, 201);
    const asset = await response.json();
    assert.match(asset.id, /^upload-/);
    const privateMedia = await call("/blog-media/" + asset.id);
    assert.equal(privateMedia.status, 401);
    assert.equal(
      privateMedia.headers.get("cache-control"),
      "private, no-store",
    );
    assert.equal((await call("/blog-media/" + asset.id, admin.id)).status, 403);
    const image = await call("/blog-media/" + asset.id, user.id);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get("content-type"), "image/png");
    assert.deepEqual(
      Buffer.from(await image.arrayBuffer()),
      Buffer.from(png, "base64"),
    );
    assert.ok(
      (await (await call("/blog/media", user.id)).json()).items.some(
        (item: { id: string }) => item.id === asset.id,
      ),
    );
    const variantResponse = await call("/blog/media", user.id, {
      filename: "Variant.png",
      data: png,
    });
    assert.equal(variantResponse.status, 201);
    const variant = await variantResponse.json();
    assert.equal((await call("/blog-media/" + variant.id)).status, 401);
    const section = createSection("blank");
    section.columns[0].blocks = [
      {
        ...createBlock("image"),
        data: {
          src: asset.src,
          alt: "One pixel",
          caption: "",
          variants: [{ src: variant.src, width: 1 }],
        },
      } as ReturnType<typeof createBlock>,
    ];
    const content = {
      ...emptyBlog(),
      title: "Media test",
      slug: "media-test",
      sections: [section],
    };
    const saved = await call("/blog", user.id, { content, version: 0 });
    assert.equal(saved.status, 201);
    const post = await saved.json();
    assert.equal((await call("/blog-media/" + asset.id)).status, 401);
    const privateContent = {
      ...emptyBlog(),
      title: "Private image source",
      slug: "private-image-source",
      featuredImage: {
        src: asset.src,
        alt: "Private source image",
        caption: "",
      },
    };
    const privatePost = await db.blogPost.create({
      data: {
        title: privateContent.title,
        slug: privateContent.slug,
        draft: privateContent,
        createdById: user.id,
      },
    });
    await db.wordpressBlogSource.create({
      data: {
        sourceSite: "thefinch.design",
        sourceId: 10430,
        sourceStatus: "private",
        sourceHash: "b".repeat(64),
        source: {},
        targetPostId: privatePost.id,
      },
    });
    assert.equal((await call("/blog-media/" + asset.id)).status, 401);
    assert.equal((await call("/blog-media/" + asset.id, admin.id)).status, 403);
    assert.equal((await call("/blog-media/" + asset.id, user.id)).status, 200);
    assert.equal(
      (await call("/blog/" + post.id + "/publish", user.id, { version: 0 }))
        .status,
      200,
    );
    assert.equal((await call("/blog-media/" + asset.id)).status, 200);
    assert.equal((await call("/blog-media/" + variant.id)).status, 200);
    const references = await db.$queryRaw<
      { mediaId: string }[]
    >`SELECT ref.mediaId FROM BlogMediaReference ref JOIN BlogPost p ON p.publishedRevisionId = ref.revisionId WHERE p.id = ${post.id}`;
    assert.deepEqual(
      new Set(references.map((row) => row.mediaId)),
      new Set([asset.id, variant.id]),
    );
    const catalog = await db.$queryRaw<
      { id: string }[]
    >`SELECT id FROM BlogMediaAsset WHERE id = ${asset.id}`;
    assert.equal(catalog.length, 1);
    const loaded = await (await call("/blog/" + post.id, user.id)).json();
    const external = {
      ...loaded.draft,
      sections: [
        {
          ...section,
          columns: [
            {
              ...section.columns[0],
              blocks: [
                {
                  ...section.columns[0].blocks[0],
                  data: {
                    src: "https://images.example.com/photo.jpg",
                    alt: "External",
                    caption: "",
                  },
                },
              ],
            },
          ],
        },
      ],
    };
    assert.equal(
      (
        await call(
          "/blog/" + post.id,
          user.id,
          { content: external, version: loaded.version },
          "PUT",
        )
      ).status,
      200,
    );
    assert.equal((await call("/blog-media/" + asset.id)).status, 200);
    assert.equal(
      (
        await call("/blog/" + post.id + "/unpublish", user.id, {
          version: loaded.version + 1,
        })
      ).status,
      200,
    );
    assert.equal((await call("/blog-media/" + asset.id)).status, 401);
    assert.equal((await call("/blog-media/" + variant.id)).status, 401);
    const original = db.blogPost.findUnique;
    db.blogPost.findUnique = (() => {
      throw new Error("secret=DO_NOT_LEAK");
    }) as typeof original;
    try {
      const failed = await call("/blog/" + post.id, user.id);
      assert.equal(failed.status, 500);
      assert.ok(!(await failed.text()).includes("DO_NOT_LEAK"));
    } finally {
      db.blogPost.findUnique = original;
    }
  } finally {
    server.close();
    server.closeIdleConnections();
    await once(server, "close");
    if (root.startsWith(resolve(".local") + "\\"))
      await rm(root, { recursive: true, force: true });
    process.env.BLOG_MEDIA_ROOT = previous;
    await resetTestDatabase();
    await db.$disconnect();
  }
});
