import { z } from "zod";
import { emailSchema } from "./validation.ts";
import { permissionCatalog } from "./roles.ts";
export const nameSchema = z.string().trim().min(1).max(120);
export const roleKeySchema = z.string().trim().min(2).max(80).regex(/^[A-Z][A-Z0-9_]*$/, "Use uppercase letters, numbers and underscores.");
const permissionsSchema = z.array(z.enum(permissionCatalog)).min(1).max(permissionCatalog.length).refine((items) => new Set(items).size === items.length, "Choose each permission once.");
export const invitationInput = z
  .object({ email: emailSchema, roleKey: roleKeySchema })
  .strict();
export const userAccessInput = z
  .object({
    status: z.enum(["ACTIVE", "SUSPENDED"]),
    roles: z
      .array(roleKeySchema)
      .min(1)
      .max(6)
      .refine(
        (roles) => new Set(roles).size === roles.length,
        "Choose each role once.",
      ),
  })
  .strict();
export const roleCreateInput = z.object({
  key: roleKeySchema,
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).default(""),
  permissions: permissionsSchema,
}).strict();
export const roleUpdateInput = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(500).optional(),
  permissions: permissionsSchema,
}).strict();
export const roleUserInput = z.object({
  userId: z.string().trim().min(1).max(191),
  action: z.enum(["assign", "remove"]),
}).strict();
export const adminFilterInput = z.object({
  q: z.string().trim().max(100).default(""),
  status: z.string().max(20).default(""),
});
