import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { db } from "./db.ts";
import { AccessError } from "./errors.ts";

const maxBytes = 2 * 1024 * 1024;
const avatarInput = z.object({ mime: z.enum(["image/png", "image/jpeg", "image/webp"]), data: z.string().min(4).max(2_800_000) }).strict();
const extension = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as const;
const type = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" } as const;
const directory = join(process.cwd(), ".local", "profile-avatars");

function validImage(bytes: Buffer, mime: keyof typeof extension) {
  if (mime === "image/png") return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mime === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP";
}
async function removeFile(path: string) {
  try { await unlink(path); }
  catch (error: unknown) { if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) throw error; }
}
async function clearFiles(userId: string, except?: string) {
  await Promise.all(Object.values(extension).filter(ext => ext !== except).map(ext => removeFile(join(directory, `${userId}.${ext}`))));
}

export async function uploadOwnAvatar(userId: string, input: unknown) {
  const { mime, data } = avatarInput.parse(input);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new AccessError("Choose a valid image file.", 400);
  const bytes = Buffer.from(data, "base64");
  if (!bytes.length || bytes.length > maxBytes || !validImage(bytes, mime)) throw new AccessError("Choose a PNG, JPEG, or WebP image up to 2 MB.", 400);
  const ext = extension[mime];
  await mkdir(directory, { recursive: true });
  const temporary = join(directory, `${userId}.${ext}.upload`);
  const target = join(directory, `${userId}.${ext}`);
  await writeFile(temporary, bytes, { flag: "w" });
  let previous: Buffer | undefined;
  try { previous = await readFile(target); } catch { /* No current image of this type. */ }
  await removeFile(target);
  try { await rename(temporary, target); }
  catch (error) { if (previous) await writeFile(target, previous); throw error; }
  await clearFiles(userId, ext);
  await db.$transaction(async tx => {
    await tx.user.update({ where: { id: userId }, data: { image: `profile:${ext}` } });
    await tx.auditEvent.create({ data: { actor: userId, action: "profile.avatar_updated", target: userId, details: {} } });
  });
  return { image: `profile:${ext}` };
}

export async function removeOwnAvatar(userId: string) {
  await mkdir(directory, { recursive: true }); await clearFiles(userId);
  await db.$transaction(async tx => { await tx.user.update({ where: { id: userId }, data: { image: null } }); await tx.auditEvent.create({ data: { actor: userId, action: "profile.avatar_removed", target: userId, details: {} } }); });
  return { image: null };
}

export async function readOwnAvatar(userId: string) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { image: true } });
  const match = /^profile:(png|jpg|webp)$/.exec(user?.image ?? "");
  if (!match) throw new AccessError("Profile photo not found.", 404);
  try { const bytes = await readFile(join(directory, `${userId}.${match[1]}`)); return new Response(bytes, { headers: { "Content-Type": type[match[1] as keyof typeof type], "Cache-Control": "private, no-store" } }); }
  catch { throw new AccessError("Profile photo not found.", 404); }
}
