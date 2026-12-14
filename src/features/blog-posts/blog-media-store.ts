import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client.ts";
import { z } from "zod";
import { db } from "../../lib/db.ts";
import { requirePermission } from "../../lib/access.ts";
import { sessionUserId } from "../../lib/session.ts";
import { AccessError } from "../../lib/errors.ts";
import { messages as m } from "../../lib/messages.ts";
import { blogMedia } from "./blog-media.ts";
import { enforceRateLimit } from "../../lib/rate-limit.ts";
import { publicMedia } from "./blog-media-index.ts";
import { mediaStorage } from "./blog-media-storage.ts";
export const uploadId =
  /^upload-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const metadata = z.object({
  id: z.string().regex(uploadId),
  src: z.string(),
  label: z.string().max(160),
  mime: z.enum(["image/png", "image/jpeg", "image/webp"]),
  createdAt: z.string(),
});
export function decodeImage(raw: unknown) {
  const input = z
    .object({
      filename: z.string().min(1).max(160),
      data: z
        .string()
        .min(4)
        .max(2796204)
        .regex(
          /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/,
        ),
    })
    .strict()
    .parse(raw);
  const bytes = Buffer.from(input.data, "base64");
  let mime = "";
  if (
    bytes
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    bytes.length >= 24 &&
    bytes.toString("ascii", 12, 16) === "IHDR" &&
    bytes.readUInt32BE(16) > 0 &&
    bytes.readUInt32BE(20) > 0 &&
    bytes.readUInt32BE(16) <= 12000 &&
    bytes.readUInt32BE(20) <= 12000
  )
    mime = "image/png";
  else if (
    bytes.length >= 4 &&
    bytes[0] === 255 &&
    bytes[1] === 216 &&
    bytes[2] === 255 &&
    bytes.at(-2) === 255 &&
    bytes.at(-1) === 217
  )
    mime = "image/jpeg";
  else if (
    bytes.length >= 16 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP" &&
    bytes.readUInt32LE(4) + 8 === bytes.length
  )
    mime = "image/webp";
  if (!mime || bytes.length > 2 * 1024 * 1024)
    throw new AccessError(m.imageUploadInvalid, 400, "IMAGE_INVALID");
  return { bytes, mime, label: input.filename };
}
async function uploads() {
  const store = mediaStorage(),
    ids = (await store.list()).filter((id) => uploadId.test(id)),
    scope = createHash("sha256")
      .update(
        JSON.stringify([
          process.cwd(),
          process.env.BLOG_MEDIA_ROOT,
          process.env.BLOG_MEDIA_BACKEND,
          process.env.BLOG_S3_BUCKET,
          process.env.BLOG_S3_REGION,
        ]),
      )
      .digest("hex");
  const known = await db.$queryRaw<
    { id: string }[]
  >`SELECT id FROM BlogMediaAsset WHERE scope = ${scope}`;
  const existing = new Set(known.map((item) => item.id)),
    current = new Set(ids);
  const missing = ids.filter((id) => !existing.has(id));
  for (let i = 0; i < missing.length; i += 16) {
    const items = await Promise.all(
      missing
        .slice(i, i + 16)
        .map(async (id) =>
          metadata.parse(
            JSON.parse((await store.metadata(id)).toString("utf8")),
          ),
        ),
    );
    if (items.length)
      await db.$executeRaw(
        Prisma.sql`INSERT INTO BlogMediaAsset (scope, id, metadata, createdAt) VALUES ${Prisma.join(items.map((item) => Prisma.sql`(${scope}, ${item.id}, ${JSON.stringify(item)}, ${item.createdAt})`))} ON DUPLICATE KEY UPDATE id = VALUES(id)`,
      );
  }
  const removed = known.filter((item) => !current.has(item.id));
  for (let i = 0; i < removed.length; i += 100)
    await db.$executeRaw(
      Prisma.sql`DELETE FROM BlogMediaAsset WHERE scope = ${scope} AND id IN (${Prisma.join(removed.slice(i, i + 100).map((item) => item.id))})`,
    );
  const rows = await db.$queryRaw<
    { metadata: unknown }[]
  >`SELECT metadata FROM BlogMediaAsset WHERE scope = ${scope} ORDER BY createdAt DESC, id DESC LIMIT 25`;
  return rows.map((row) =>
    metadata.parse(
      typeof row.metadata === "string"
        ? JSON.parse(row.metadata)
        : row.metadata,
    ),
  );
}
export async function listMedia(userId: string) {
  await requirePermission(db, userId, "cms.blog.read");
  return {
    items: [
      ...(await uploads())
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 25),
      ...blogMedia,
    ],
  };
}
export async function uploadMedia(userId: string, raw: unknown) {
  await requirePermission(db, userId, "cms.blog.edit");
  await enforceRateLimit(db, "blog-upload:" + userId, 30);
  const { bytes, mime, label } = decodeImage(raw);
  const id = "upload-" + randomUUID(),
    asset = metadata.parse({
      id,
      src: "/blog-media/" + id,
      label,
      mime,
      createdAt: new Date().toISOString(),
    });
  await mediaStorage().write(id, bytes, mime, JSON.stringify(asset));
  return asset;
}
export async function readMedia(id: string, credential?: string) {
  if (!uploadId.test(id)) throw new AccessError(m.notFound, 404);
  if (!(await publicMedia(id)))
    await requirePermission(
      db,
      await sessionUserId(credential),
      "cms.blog.read",
    );
  try {
    const store = mediaStorage(),
      asset = metadata.parse(
        JSON.parse((await store.metadata(id)).toString("utf8")),
      );
    return new Response(await store.content(id), {
      headers: {
        "Content-Type": asset.mime,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw new AccessError(m.notFound, 404);
    throw error;
  }
}
