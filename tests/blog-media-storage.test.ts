import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from "@aws-sdk/client-s3";
import {
  mediaStorage,
  s3MediaStorage,
  withLegacyLocalMedia,
} from "../src/features/blog-posts/blog-media-storage.ts";

test("S3 media storage preserves bytes, lists metadata and cleans up failed writes", async () => {
  const objects = new Map<string, Buffer>();
  let failMetadata = false;
  const client = {
    async send(
      command:
        | PutObjectCommand
        | GetObjectCommand
        | ListObjectsV2Command
        | DeleteObjectCommand,
    ) {
      if (command instanceof PutObjectCommand) {
        const key = command.input.Key!;
        if (failMetadata && key.includes("/metadata/"))
          throw new Error("metadata failed");
        objects.set(
          key,
          Buffer.from(command.input.Body as string | Uint8Array),
        );
        return {};
      }
      if (command instanceof GetObjectCommand) {
        const value = objects.get(command.input.Key!);
        if (!value) {
          const error = new Error("missing");
          error.name = "NoSuchKey";
          throw error;
        }
        return { Body: { transformToByteArray: async () => value } };
      }
      if (command instanceof DeleteObjectCommand) {
        objects.delete(command.input.Key!);
        return {};
      }
      return {
        Contents: [...objects.keys()]
          .filter((key) => key.startsWith(command.input.Prefix!))
          .map((Key) => ({ Key })),
        IsTruncated: false,
      };
    },
  } as unknown as S3Client;
  const storage = s3MediaStorage(client, "private-test");
  const original = Buffer.from([0, 1, 2, 255, 17]);
  await storage.write(
    "upload-one",
    original,
    "image/png",
    '{"id":"upload-one"}',
  );
  assert.deepEqual(await storage.list(), ["upload-one"]);
  assert.deepEqual(await storage.content("upload-one"), original);
  assert.equal(
    (await storage.metadata("upload-one")).toString(),
    '{"id":"upload-one"}',
  );
  failMetadata = true;
  await assert.rejects(
    storage.write("upload-two", original, "image/png", "{}"),
    /metadata failed/,
  );
  assert.equal(objects.has("blog-uploads/content/upload-two"), false);
  await assert.rejects(
    storage.content("missing"),
    (error: NodeJS.ErrnoException) => error.code === "ENOENT",
  );
});

test("S3 configuration fails closed when bucket or region is missing", () => {
  const before = {
    backend: process.env.BLOG_MEDIA_BACKEND,
    bucket: process.env.BLOG_S3_BUCKET,
    region: process.env.BLOG_S3_REGION,
  };
  try {
    process.env.BLOG_MEDIA_BACKEND = "s3";
    delete process.env.BLOG_S3_BUCKET;
    delete process.env.BLOG_S3_REGION;
    assert.throws(() => mediaStorage(), /bucket and region/);
  } finally {
    for (const [key, value] of Object.entries({
      BLOG_MEDIA_BACKEND: before.backend,
      BLOG_S3_BUCKET: before.bucket,
      BLOG_S3_REGION: before.region,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("S3 mode keeps existing local uploads readable without hiding S3 failures", async () => {
  const missing = Object.assign(new Error("missing"), { code: "ENOENT" });
  const fail = Object.assign(new Error("denied"), { code: "AccessDenied" });
  let forbidden = false;
  let writes = 0;
  const primary = {
    list: async () => ["new"],
    metadata: async () => {
      throw forbidden ? fail : missing;
    },
    content: async () => {
      throw missing;
    },
    write: async () => {
      writes++;
    },
  };
  const legacy = {
    list: async () => ["old", "new"],
    metadata: async () => Buffer.from("metadata"),
    content: async () => Buffer.from("original"),
    write: async () => {
      throw Error("must not write locally");
    },
  };
  const storage = withLegacyLocalMedia(primary, legacy);
  assert.deepEqual(await storage.list(), ["new", "old"]);
  assert.equal((await storage.content("old")).toString(), "original");
  assert.equal((await storage.metadata("old")).toString(), "metadata");
  await storage.write("new", Buffer.from("x"), "image/png", "{}");
  assert.equal(writes, 1);
  forbidden = true;
  await assert.rejects(storage.metadata("old"), /denied/);
});

test("S3 listing follows every page beyond 1000 media entries", async () => {
  const client = {
    async send(command: ListObjectsV2Command) {
      assert.ok(command instanceof ListObjectsV2Command);
      return command.input.ContinuationToken
        ? {
            Contents: [{ Key: "blog-uploads/metadata/last.json" }],
            IsTruncated: false,
          }
        : {
            Contents: Array.from({ length: 1000 }, (_, i) => ({
              Key: "blog-uploads/metadata/item-" + i + ".json",
            })),
            IsTruncated: true,
            NextContinuationToken: "page-2",
          };
    },
  } as unknown as S3Client;
  const items = await s3MediaStorage(client, "private-test").list();
  assert.equal(items.length, 1001);
  assert.equal(items.at(-1), "last");
});
