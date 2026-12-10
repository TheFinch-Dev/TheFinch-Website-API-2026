export const roleDefinitions = {
  SUPER_ADMIN: { name: "Super Admin", permissions: ["shell.read", "admin.manage"], description: "Manage users, roles and audit history." },
  CRM_MANAGER: { name: "CRM Manager", permissions: ["shell.read", "crm.leads.read", "crm.leads.create", "crm.leads.read.team", "crm.leads.update"], description: "Create, edit and assign leads, including the team and unassigned queue, in the CRM." },
  SALESPERSON: { name: "Salesperson", permissions: ["shell.read", "crm.leads.read"], description: "Read assigned leads. No create, edit, assignment or export permissions." },
  MARKETING_ANALYST: { name: "Marketing Analyst", permissions: ["shell.read"], description: "Reporting arrives in its later milestone." },
  CMS_EDITOR: { name: "CMS Editor", permissions: ["shell.read", "cms.blog.read", "cms.blog.edit"], description: "Create, edit and privately preview all blog drafts. Cannot publish." },
  CMS_PUBLISHER: { name: "CMS Publisher", permissions: ["shell.read", "cms.blog.read", "cms.blog.publish"], description: "Review all blog drafts, publish, unpublish and restore revisions." },
  CMS_DESIGNER: { name: "Blog Design Editor", permissions: ["shell.read", "cms.blog.read", "cms.blog.design.edit"], description: "Draft shared Blog templates and sections. Cannot publish shared changes or edit individual posts." },
  CMS_DESIGN_PUBLISHER: { name: "Blog Design Publisher", permissions: ["shell.read", "cms.blog.read", "cms.blog.design.publish"], description: "Review impact and publish shared Blog designs. Cannot edit shared drafts or individual posts." },
} as const;
export type RoleKey = keyof typeof roleDefinitions;
