// Permissions are an allowlist. Super Admin receives the complete reviewed set.
export const permissionCatalog = [
  "shell.read",
  "admin.manage",
  "crm.leads.read",
  "crm.leads.create",
  "crm.leads.read.team",
  "crm.leads.update",
  "cms.blog.read",
  "cms.blog.edit",
  "cms.blog.publish",
  "cms.blog.design.edit",
  "cms.blog.design.publish",
  "cms.code.edit",
] as const;

export const roleDefinitions = {
  SUPER_ADMIN: {
    name: "Super Admin",
    permissions: permissionCatalog,
    description: "Full access to CMS, CRM and Administration.",
  },
  CMS_MANAGER: {
    name: "CMS Manager",
    permissions: [
      "shell.read",
      "cms.blog.read",
      "cms.blog.edit",
    ],
    description: "View and edit CMS content.",
  },
  CRM_MANAGER: {
    name: "CRM Manager",
    permissions: ["shell.read", "crm.leads.read", "crm.leads.create", "crm.leads.update"],
    description: "View and edit CRM leads.",
  },
} as const;
export type RoleKey = keyof typeof roleDefinitions;

export type PermissionKey = (typeof permissionCatalog)[number];
