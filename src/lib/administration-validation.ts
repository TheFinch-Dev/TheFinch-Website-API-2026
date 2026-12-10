import { z } from "zod";
import { emailSchema } from "./validation.ts";
import { roleDefinitions, type RoleKey } from "./roles.ts";
export const nameSchema = z.string().trim().min(1).max(120);
export const roleKeySchema = z.enum(Object.keys(roleDefinitions) as [RoleKey, ...RoleKey[]]);
export const invitationInput = z.object({ email: emailSchema, roleKey: roleKeySchema }).strict();
export const userAccessInput = z.object({ status: z.enum(["ACTIVE", "SUSPENDED"]), roles: z.array(roleKeySchema).min(1).max(6).refine(roles => new Set(roles).size === roles.length, "Choose each role once.") }).strict();
export const adminFilterInput = z.object({ q: z.string().trim().max(100).default(""), status: z.string().max(20).default("") });
