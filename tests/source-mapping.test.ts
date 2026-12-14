import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { db } from "../src/lib/db.ts";
import { emptyBlog } from "../src/features/blog-posts/blog-builder.ts";

test("source mappings distinguish sites and prevent two source records claiming one post", async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  assert.ok(
    ["localhost", "127.0.0.1"].includes(url.hostname) &&
      url.pathname.endsWith("_test"),
  );
  class Rollback extends Error {}
  try {
    await assert.rejects(
      db.$transaction(async (tx) => {
        const key = randomUUID(),
          user = await tx.user.create({
            data: { email: `${key}@example.invalid` },
          });
        const post = await tx.blogPost.create({
          data: {
            title: "",
            slug: `mapping-${key}`,
            draft: emptyBlog(),
            createdById: user.id,
          },
        });
        await tx.wordpressBlogSource.create({
          data: {
            sourceSite: `a-${key}`,
            sourceId: 1,
            sourceStatus: "draft",
            sourceHash: "a".repeat(64),
            source: {},
            targetPostId: post.id,
          },
        });
        await tx.wordpressBlogSource.create({
          data: {
            sourceSite: `b-${key}`,
            sourceId: 1,
            sourceStatus: "draft",
            sourceHash: "b".repeat(64),
            source: {},
          },
        });
        await assert.rejects(
          tx.wordpressBlogSource.update({
            where: {
              sourceSite_sourceId: { sourceSite: `b-${key}`, sourceId: 1 },
            },
            data: { targetPostId: post.id },
          }),
        );
        await tx.blogPost.delete({ where: { id: post.id } });
        assert.equal(
          (
            await tx.wordpressBlogSource.findUniqueOrThrow({
              where: {
                sourceSite_sourceId: { sourceSite: `a-${key}`, sourceId: 1 },
              },
            })
          ).targetPostId,
          null,
        );
        throw new Rollback();
      }),
      Rollback,
    );
  } finally {
    await db.$disconnect();
  }
});
