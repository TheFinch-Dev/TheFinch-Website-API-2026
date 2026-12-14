import { z } from "zod";
import { emailSchema } from "./validation.ts";

export const leadStatuses = {
  NEW_INQUIRY: "New Inquiry",
  CONTACTED: "Contacted",
  NURTURE: "Nurture",
} as const;
export const leadIntents = {
  LAUNCH: "Launch",
  REDESIGN: "Redesign",
  OPTIMISE: "Optimise",
  BUILD: "Build",
} as const;
export const leadSources = {
  ORGANIC_SEARCH: "Organic Search",
  GOOGLE_ADS: "Google Ads",
  LINKEDIN: "LinkedIn",
  DIRECT: "Direct",
  REFERRAL: "Referral",
  EMAIL: "Email",
  CLUTCH: "Clutch",
  OTHER: "Other",
} as const;
export const leadId = z.string().min(1).max(191);
const status = z.enum(["NEW_INQUIRY", "CONTACTED", "NURTURE"]);
const intent = z.enum(["LAUNCH", "REDESIGN", "OPTIMISE", "BUILD"]);
const source = z.enum([
  "ORGANIC_SEARCH",
  "GOOGLE_ADS",
  "LINKEDIN",
  "DIRECT",
  "REFERRAL",
  "EMAIL",
  "CLUTCH",
  "OTHER",
]);
const text = (limit: number) => z.string().trim().max(limit).default("");
export const leadFields = z
  .object({
    name: z.string().trim().min(1).max(120),
    email: emailSchema,
    phone: text(40),
    company: text(160),
    service: text(120),
    description: text(4000),
    contactWebsite: text(500).refine((value) => {
      if (!value) return true;
      try {
        const url = new URL(value);
        return (
          ["http:", "https:"].includes(url.protocol) &&
          !url.username &&
          !url.password
        );
      } catch {
        return false;
      }
    }, "Use a website URL beginning with https:// or http://."),
    country: text(100),
    contactRole: text(120),
    intent: intent.nullable().default(null),
    budget: text(160),
    timeline: text(160),
    notes: text(4000),
    ownerId: leadId.nullable().default(null),
    status: status.default("NEW_INQUIRY"),
    reportedSource: source.nullable().default(null),
    reportedCampaign: text(160),
  })
  .strict();
export type LeadValues = z.infer<typeof leadFields>;
export const createLeadInput = leadFields
  .extend({ submissionId: z.uuid().toLowerCase() })
  .strict();
export const updateLeadInput = leadFields
  .extend({ version: z.number().int().min(0) })
  .strict();
export const leadOwnerQuery = z
  .object({
    q: text(100),
    page: z.coerce.number().int().min(1).max(10000).default(1),
  })
  .strict();
export const leadListInput = z
  .object({
    q: text(100),
    service: text(120),
    country: text(100),
    status: status.optional(),
    reportedSource: source.optional(),
    ownerId: leadId.optional(),
    view: z.enum(["mine", "team", "unassigned"]).optional(),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    sort: z
      .enum(["createdAt", "name", "company", "updatedAt"])
      .default("createdAt"),
    direction: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict();
