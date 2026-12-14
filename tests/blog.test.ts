import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { db } from "../src/lib/db";
import { resetTestDatabase, seedTestRoles, testUser } from "./data";
import {
  saveBlogDraft,
  changeBlog,
  getBlog,
  publicBlog,
  listBlog,
} from "../src/features/blog-posts/service";
import {
  blogContent,
  safeLink,
} from "../src/features/blog-posts/blog-validation";
import { renderBlog } from "../src/features/blog-posts/blog-render";
import { failure } from "../src/lib/api-response";
export const sample = {
  title: "Sample article",
  slug: "sample-article",
  author: "TheFinch",
  excerpt: "Sample excerpt",
  featuredImage: null,
  seoTitle: "Sample SEO",
  metaDescription: "Sample description",
  blocks: [
    { type: "paragraph" as const, data: { text: "First published content" } },
  ],
};
test("Blog draft/publication boundaries and live action grants", async (t) => {
  await resetTestDatabase();
  await seedTestRoles();
  try {
    const editor = await testUser("CMS_EDITOR"),
      second = await testUser("CMS_EDITOR"),
      publisher = await testUser("CMS_PUBLISHER"),
      admin = await testUser("SUPER_ADMIN"),
      sales = await testUser("SALESPERSON");
    const post = await saveBlogDraft(editor.id, undefined, {
      content: sample,
      version: 0,
    });
    await t.test(
      "source status and scheduled date are visible only as review metadata",
      async () => {
        await db.wordpressBlogSource.create({
          data: {
            sourceSite: "test.example",
            sourceId: 123,
            sourceStatus: "future",
            sourceHash: "a".repeat(64),
            source: {
              post: { post_date_gmt: "2030-01-02 03:04:05" },
              privateMetadata: "must-not-leak",
            },
            targetPostId: post.id,
          },
        });
        const result = await listBlog(editor.id, {}),
          item = result.posts.find((row) => row.id === post.id);
        assert.equal(item?.sourceStatus, "future");
        assert.equal(item?.sourceScheduledAt, "2030-01-02 03:04:05");
        assert.equal(item?.scheduledAt, null);
        assert.equal(item?.publishedRevisionId, null);
        assert.equal(JSON.stringify(result).includes("must-not-leak"), false);
        await assert.rejects(listBlog(sales.id, {}));
        await assert.rejects(publicBlog(sample.slug));
      },
    );
    await t.test(
      "editors can edit all drafts; other modules receive no CMS access",
      async () => {
        await saveBlogDraft(second.id, post.id, {
          content: sample,
          version: 0,
        });
        await assert.rejects(getBlog(admin.id, post.id));
        await assert.rejects(getBlog(sales.id, post.id));
        await assert.rejects(
          changeBlog(editor.id, post.id, "publish", { version: 1 }),
        );
        await assert.rejects(
          saveBlogDraft(publisher.id, post.id, { content: sample, version: 1 }),
        );
        await assert.rejects(publicBlog(sample.slug));
      },
    );
    await t.test(
      "publish is immutable; metadata and body stay live while draft changes",
      async () => {
        await changeBlog(publisher.id, post.id, "publish", { version: 1 });
        const first = await getBlog(editor.id, post.id);
        assert.equal(
          ((await publicBlog(sample.slug)) as { content: { title: string } })
            .content.title,
          sample.title,
        );
        await saveBlogDraft(editor.id, post.id, {
          content: {
            ...sample,
            title: "Private draft title",
            seoTitle: "Private SEO",
            blocks: [
              { type: "paragraph", data: { text: "Private draft body" } },
            ],
          },
          version: first.version,
        });
        const live = JSON.stringify(await publicBlog(sample.slug));
        assert.ok(!live.includes("Private"));
        const index = JSON.stringify(await publicBlog());
        assert.ok(!index.includes("Private"));
        await assert.rejects(
          saveBlogDraft(editor.id, post.id, {
            content: { ...sample, slug: "changed-url" },
            version: first.version + 1,
          }),
          /URL cannot change/,
        );
        await assert.rejects(
          changeBlog(publisher.id, post.id, "publish", {
            version: first.version,
          }),
          /changed/,
        );
        await changeBlog(publisher.id, post.id, "restore", {
          version: first.version + 1,
          revisionId: first.publishedRevisionId!,
        });
        assert.equal(
          (await getBlog(editor.id, post.id)).draft.title,
          sample.title,
        );
        const restored = await getBlog(publisher.id, post.id);
        await changeBlog(publisher.id, post.id, "unpublish", {
          version: restored.version,
        });
        await assert.rejects(publicBlog(sample.slug));
      },
    );
    await t.test(
      "invalid input, duplicate slugs and unsafe links/HTML are rejected or sanitised",
      async () => {
        await assert.rejects(
          saveBlogDraft(editor.id, undefined, { content: sample, version: 0 }),
          /slug.*in use/i,
        );
        assert.equal(
          blogContent.safeParse({
            ...sample,
            blocks: [{ type: "script", data: { text: "x" } }],
          }).success,
          false,
        );
        for (const url of [
          "javascript:alert(1)",
          "//evil.test",
          "/\\evil.test",
          "https://user:password@host.test",
        ])
          assert.equal(safeLink.safeParse(url).success, false);
        const html = renderBlog(
          blogContent.parse({
            ...sample,
            blocks: [
              {
                type: "paragraph",
                data: {
                  text: '<script>alert(1)</script><img src=x onerror=alert(1)><a href="javascript:alert(1)">Unsafe</a><strong>Safe</strong>',
                },
              },
            ],
          }),
        );
        assert.ok(
          !html.includes("<script") &&
            !html.includes("onerror") &&
            !html.includes("javascript:"),
        );
        assert.ok(html.includes("<strong>Safe</strong>"));
        assert.equal(
          failure(new Error("secret password")).body.error.includes("secret"),
          false,
        );
      },
    );
    await t.test(
      "list queries paginate; revocation and suspension affect the next call",
      async () => {
        for (let i = 0; i < 26; i++)
          await db.blogPost.create({
            data: {
              title: `Paged ${i}`,
              slug: `paged-${randomUUID()}`,
              draft: sample,
              createdById: editor.id,
            },
          });
        assert.equal((await listBlog(editor.id, {})).posts.length, 25);
        assert.equal((await listBlog(editor.id, { page: 2 })).posts.length, 2);
        await db.rolePermission.delete({
          where: {
            roleKey_permissionKey: {
              roleKey: "CMS_EDITOR",
              permissionKey: "cms.blog.edit",
            },
          },
        });
        await assert.rejects(
          saveBlogDraft(editor.id, post.id, { content: sample, version: 5 }),
        );
        await db.user.update({
          where: { id: publisher.id },
          data: { status: "SUSPENDED" },
        });
        await assert.rejects(getBlog(publisher.id, post.id));
        assert.ok(
          await db.auditEvent.count({ where: { action: "blog.publish" } }),
        );
      },
    );
  } finally {
    await resetTestDatabase();
    await db.$disconnect();
  }
});
