import { mkdir, opendir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

const root = () =>
  process.env.BLOG_MEDIA_ROOT ?? join(process.cwd(), ".local", "cms-uploads");
const metadataPrefix = "blog-uploads/metadata/",
  contentPrefix = "blog-uploads/content/";
type Client = Pick<S3Client, "send">;

export function s3MediaStorage(client: Client, bucket: string) {
  const read = async (key: string) => {
    try {
      const response = await client.send(
        new GetObjectCommand({ Bucket: bucket, Key: key }),
      );
      if (!response.Body) throw new Error("Missing S3 object body");
      return Buffer.from(await response.Body.transformToByteArray());
    } catch (error) {
      if (
        error instanceof Error &&
        ["NoSuchKey", "NotFound"].includes(error.name)
      ) {
        const missing = new Error("Media not found") as NodeJS.ErrnoException;
        missing.code = "ENOENT";
        throw missing;
      }
      throw error;
    }
  };
  return {
    async list() {
      const result: string[] = [];
      let token: string | undefined;
      do {
        const response = await client.send(
          new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: metadataPrefix,
            ContinuationToken: token,
            MaxKeys: 1000,
          }),
        );
        for (const item of response.Contents ?? []) {
          if (item.Key?.endsWith(".json"))
            result.push(item.Key.slice(metadataPrefix.length, -5));
        }
        token = response.IsTruncated
          ? response.NextContinuationToken
          : undefined;
        if (response.IsTruncated && !token)
          throw new Error("Incomplete S3 media listing");
      } while (token);
      return result;
    },
    metadata: (id: string) => read(metadataPrefix + id + ".json"),
    content: (id: string) => read(contentPrefix + id),
    async write(id: string, bytes: Buffer, mime: string, metadata: string) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: contentPrefix + id,
          Body: bytes,
          ContentType: mime,
          ChecksumAlgorithm: "SHA256",
        }),
      );
      try {
        await client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: metadataPrefix + id + ".json",
            Body: metadata,
            ContentType: "application/json",
            ChecksumAlgorithm: "SHA256",
          }),
        );
      } catch (error) {
        await client.send(
          new DeleteObjectCommand({ Bucket: bucket, Key: contentPrefix + id }),
        );
        throw error;
      }
    },
  };
}

function localMediaStorage() {
  return {
    async list() {
      await mkdir(root(), { recursive: true });
      const result: string[] = [];
      const directory = await opendir(root());
      for await (const file of directory) {
        if (file.isFile() && file.name.endsWith(".json"))
          result.push(file.name.slice(0, -5));
      }
      return result;
    },
    metadata: (id: string) => readFile(join(root(), id + ".json")),
    content: (id: string) => readFile(join(root(), id)),
    async write(id: string, bytes: Buffer, _mime: string, metadata: string) {
      await mkdir(root(), { recursive: true });
      await writeFile(join(root(), id), bytes, { flag: "wx" });
      try {
        await writeFile(join(root(), id + ".json"), metadata, { flag: "wx" });
      } catch (error) {
        await unlink(join(root(), id));
        throw error;
      }
    },
  };
}
type Store = ReturnType<typeof localMediaStorage>;
export function withLegacyLocalMedia(primary: Store, legacy: Store): Store {
  const read = async (id: string, kind: "content" | "metadata") => {
    try {
      return await primary[kind](id);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return legacy[kind](id);
    }
  };
  return {
    async list() {
      return [
        ...new Set([...(await primary.list()), ...(await legacy.list())]),
      ];
    },
    metadata: (id) => read(id, "metadata"),
    content: (id) => read(id, "content"),
    write: (id, bytes, mime, metadata) =>
      primary.write(id, bytes, mime, metadata),
  };
}
let cached: { key: string; store: Store } | undefined;
export function mediaStorage() {
  const backend = process.env.BLOG_MEDIA_BACKEND ?? "local";
  if (backend === "local") return localMediaStorage();
  if (backend !== "s3") throw new Error("Invalid Blog media backend");
  const bucket = process.env.BLOG_S3_BUCKET,
    region = process.env.BLOG_S3_REGION;
  if (!bucket || !region)
    throw new Error("S3 Blog media requires bucket and region");
  const key = bucket + "\n" + region;
  if (cached?.key !== key)
    cached = {
      key,
      store: withLegacyLocalMedia(
        s3MediaStorage(new S3Client({ region }), bucket),
        localMediaStorage(),
      ),
    };
  return cached.store;
}
