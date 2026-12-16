import { db } from "../src/lib/db.ts";
import { seedRoles } from "../src/lib/administration.ts";
const confirm = process.argv.includes("--confirm");
const cms = ["CMS_EDITOR", "CMS_PUBLISHER", "CMS_DESIGNER", "CMS_DESIGN_PUBLISHER"];
const crm = ["SALESPERSON", "MARKETING_ANALYST"];
const obsolete = [...cms, ...crm];
const assignments = await db.roleAssignment.findMany({ where: { roleKey: { in: obsolete } }, select: { userId: true, roleKey: true } });
console.log(`${assignments.length} assignment(s) will move to CMS Manager or CRM Manager.`);
if (!confirm) { console.log("Dry run only. Run: npx tsx --env-file=.env scripts/normalize-roles.ts --confirm"); await db.$disconnect(); process.exit(0); }
await db.$transaction(async tx => { await seedRoles(tx); for (const assignment of assignments) { const roleKey = cms.includes(assignment.roleKey) ? "CMS_MANAGER" : "CRM_MANAGER"; await tx.roleAssignment.upsert({ where: { userId_roleKey: { userId: assignment.userId, roleKey } }, create: { userId: assignment.userId, roleKey }, update: {} }); } await tx.roleAssignment.deleteMany({ where: { roleKey: { in: obsolete } } }); await tx.rolePermission.deleteMany({ where: { roleKey: { in: obsolete } } }); await tx.role.deleteMany({ where: { key: { in: obsolete } } }); });
console.log("Roles normalized."); await db.$disconnect();
