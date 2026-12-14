import { createHash } from "node:crypto";
export { emailSchema, passwordSchema } from "./validation.ts";
export const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");
