import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { db } from "../src/lib/db";
import { requirePermission, readAccess } from "../src/lib/access";
import {
  createLead,
  getLead,
  listLeads,
  updateLead,
  leadOptions,
} from "../src/lib/leads";
import {
  updateUserAccess,
  inviteUser,
  changeInvitation,
  acceptInvitation,
  createSuperAdminSetupInvitation,
} from "../src/lib/administration";
import { leadFields } from "../src/lib/lead-validation";
import { resetTestDatabase, seedTestRoles, testUser } from "./data";
import { invitationToken } from "./inbox";

test("direct roles preserve action checks, owner-only reads and live revocation", async (t) => {
  await resetTestDatabase();
  await seedTestRoles();
  try {
    const admin = await testUser("SUPER_ADMIN"),
      manager = await testUser("CRM_MANAGER"),
      sales = await testUser("SALESPERSON"),
      other = await testUser("SALESPERSON");
    let leadId = "";
    const input = {
      submissionId: randomUUID(),
      name: "Owner protected",
      email: "contact@thefinch.test",
      ownerId: sales.id,
    };
    await t.test(
      "Salespeople have read-only assigned access; Managers can read/create/update the team queue",
      async () => {
        const created = await createLead(manager.id, input);
        leadId = created.lead.id;
        await createLead(manager.id, {
          ...input,
          submissionId: randomUUID(),
          ownerId: null,
        });
        assert.equal((await listLeads(manager.id, {})).total, 2);
        assert.equal((await listLeads(sales.id, {})).total, 1);
        assert.equal((await listLeads(other.id, {})).total, 0);
        assert.equal((await getLead(sales.id, leadId)).canEdit, false);
        await assert.rejects(getLead(other.id, leadId));
        for (const view of ["team", "unassigned"])
          await assert.rejects(listLeads(sales.id, { view }));
        await assert.rejects(listLeads(sales.id, { ownerId: other.id }));
        await assert.rejects(createLead(sales.id, input));
        const record = await getLead(manager.id, leadId);
        await assert.rejects(
          updateLead(sales.id, leadId, {
            ...leadFields.parse(
              Object.fromEntries(
                Object.keys(leadFields.shape).map((k) => [
                  k,
                  record[k as keyof typeof record],
                ]),
              ),
            ),
            version: 0,
          }),
        );
        await assert.rejects(requirePermission(db, sales.id, "admin.manage"));
        assert.ok(
          (await readAccess(admin.id)).permissions.includes("crm.leads.read"),
        );
        assert.ok(
          (await readAccess(admin.id)).permissions.includes("cms.blog.read"),
        );
      },
    );
    await t.test(
      "other default roles do not receive CRM permissions",
      async () => {
        for (const role of [
          "MARKETING_ANALYST",
          "CMS_EDITOR",
          "CMS_PUBLISHER",
        ] as const) {
          const user = await testUser(role);
          assert.ok(
            (await readAccess(user.id)).permissions.every(
              (permission) =>
                permission === "shell.read" ||
                permission.startsWith("cms.blog."),
            ),
          );
          await assert.rejects(listLeads(user.id, {}));
          await assert.rejects(getLead(user.id, leadId));
          await assert.rejects(createLead(user.id, input));
        }
      },
    );
    await t.test(
      "retries and concurrent submissions create one record; changed payload and forged fields fail",
      async () => {
        const attempts = await Promise.all([
          createLead(manager.id, input),
          createLead(manager.id, input),
        ]);
        assert.ok(attempts.every((a) => a.lead.id === leadId && !a.created));
        await assert.rejects(
          createLead(manager.id, { ...input, name: "Changed" }),
          /already used/,
        );
        await assert.rejects(
          createLead(manager.id, { ...input, userId: admin.id }),
        );
        await assert.rejects(
          createLead(manager.id, {
            ...input,
            ownerId: admin.id,
            submissionId: randomUUID(),
          }),
        );
      },
    );
    await t.test(
      "passwordless Super Admin setup preserves its single preassigned role",
      async () => {
        const email = `owner-${randomUUID()}@thefinch.test`;
        const user = await db.user.create({
          data: { email, name: "Owner setup" },
        });
        try {
          await db.roleAssignment.create({
            data: { userId: user.id, roleKey: "SUPER_ADMIN" },
          });
          const setup = await createSuperAdminSetupInvitation(email);
          assert.ok(setup?.delivered);
          const token = await invitationToken(email);

          assert.deepEqual(
            await acceptInvitation(undefined, token, "A9!bcdef"),
            { accepted: true },
          );
          assert.deepEqual(
            await db.roleAssignment.findMany({
              where: { userId: user.id },
              select: { roleKey: true },
            }),
            [{ roleKey: "SUPER_ADMIN" }],
          );
          assert.ok(
            await db.authAccount.findUnique({
              where: {
                providerId_accountId: {
                  providerId: "credential",
                  accountId: user.id,
                },
              },
              select: { id: true },
            }),
          );
        } finally {
          await db.invitation.deleteMany({ where: { email } });
          await db.roleAssignment.deleteMany({ where: { userId: user.id } });
          await db.user.delete({ where: { id: user.id } });
        }
      },
    );
    await t.test(
      "ownership changes immediately revoke the previous reader; version conflicts are rejected",
      async () => {
        const record = await getLead(manager.id, leadId),
          values = leadFields.parse(
            Object.fromEntries(
              Object.keys(leadFields.shape).map((k) => [
                k,
                record[k as keyof typeof record],
              ]),
            ),
          );
        await updateLead(manager.id, leadId, {
          ...values,
          ownerId: other.id,
          version: record.version,
        });
        await assert.rejects(getLead(sales.id, leadId));
        assert.equal((await getLead(other.id, leadId)).id, leadId);
        await assert.rejects(
          updateLead(manager.id, leadId, {
            ...values,
            version: record.version,
          }),
          /changed since/,
        );
      },
    );
    await t.test(
      "role and permission revocation and suspension take effect on the next request",
      async () => {
        await db.rolePermission.delete({
          where: {
            roleKey_permissionKey: {
              roleKey: "SALESPERSON",
              permissionKey: "crm.leads.read",
            },
          },
        });
        await assert.rejects(getLead(other.id, leadId));
        await seedTestRoles();
        await db.roleAssignment.deleteMany({ where: { userId: other.id } });
        await assert.rejects(getLead(other.id, leadId));
        await db.roleAssignment.create({
          data: { userId: other.id, roleKey: "SALESPERSON" },
        });
        await updateUserAccess(admin.id, other.id, {
          status: "SUSPENDED",
          roles: ["SALESPERSON"],
        });
        await assert.rejects(getLead(other.id, leadId));
        await assert.rejects(readAccess(other.id));
        assert.ok(
          !(await leadOptions(manager.id)).owners.some(
            (o) => o.id === other.id,
          ),
        );
        await updateUserAccess(admin.id, other.id, {
          status: "ACTIVE",
          roles: ["SALESPERSON"],
        });
        assert.equal((await getLead(other.id, leadId)).id, leadId);
      },
    );
    await t.test(
      "invitations bind one role to the verified recipient and support resend/revoke",
      async () => {
        const email = `invite-${randomUUID()}@thefinch.test`,
          invite = await inviteUser(admin.id, {
            email,
            roleKey: "SALESPERSON",
          });
        const first = await invitationToken(email);
        await changeInvitation(admin.id, invite.id, "resend");
        await assert.rejects(acceptInvitation(undefined, first, "A9!bcdef"));
        const next = await invitationToken(email);
        await assert.rejects(acceptInvitation(manager.id, next, "A9!bcdef"));
        await changeInvitation(admin.id, invite.id, "revoke");
        await assert.rejects(acceptInvitation(undefined, next, "A9!bcdef"));
      },
    );
    await t.test(
      "last-admin protection survives concurrent demotions and records access changes",
      async () => {
        const second = await testUser("SUPER_ADMIN");
        const attempts = await Promise.allSettled([
          updateUserAccess(admin.id, admin.id, {
            status: "SUSPENDED",
            roles: ["SUPER_ADMIN"],
          }),
          updateUserAccess(second.id, second.id, {
            status: "SUSPENDED",
            roles: ["SUPER_ADMIN"],
          }),
        ]);
        assert.equal(
          attempts.filter((a) => a.status === "fulfilled").length,
          1,
        );
        assert.equal(
          await db.user.count({
            where: {
              status: "ACTIVE",
              assignments: { some: { roleKey: "SUPER_ADMIN" } },
            },
          }),
          1,
        );
        assert.ok(
          (await db.auditEvent.count({
            where: { action: "user.access_updated" },
          })) > 0,
        );
      },
    );
  } finally {
    await resetTestDatabase();
    await db.$disconnect();
  }
});
