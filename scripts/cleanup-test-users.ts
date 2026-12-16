import { db } from "../src/lib/db.ts";

const suffix = (process.env.TEST_USER_EMAIL_SUFFIX ?? "@thefinch.test").toLowerCase();
const protectedEmail = process.env.SEED_SUPER_ADMIN_EMAIL?.toLowerCase();
const confirmed = process.argv.includes("--confirm");

if (!suffix.startsWith("@") || suffix.length < 6) throw new Error("TEST_USER_EMAIL_SUFFIX must be an email suffix.");

const candidates = await db.user.findMany({
  where: { email: { endsWith: suffix }, assignments: { none: { roleKey: "SUPER_ADMIN" } } },
  select: { id: true, email: true },
  orderBy: { email: "asc" },
});
const targets = candidates.filter(user => user.email.toLowerCase() !== protectedEmail);

console.log(`${targets.length} test user(s) match ${suffix}.`);
for (const user of targets) console.log(user.email);

if (!confirmed) {
  console.log("Dry run only. To permanently delete these accounts, run: npm run cleanup:test-users -- --confirm");
  await db.$disconnect();
  process.exit(0);
}

const ids = targets.map(user => user.id);
if (ids.length) await db.$transaction(async tx => {
  await tx.authSession.deleteMany({ where: { userId: { in: ids } } });
  await tx.authAccount.deleteMany({ where: { userId: { in: ids } } });
  await tx.loginHistory.deleteMany({ where: { userId: { in: ids } } });
  await tx.passwordHistory.deleteMany({ where: { userId: { in: ids } } });
  await tx.roleAssignment.deleteMany({ where: { userId: { in: ids } } });
  await tx.invitation.deleteMany({ where: { email: { in: targets.map(user => user.email) } } });
  await tx.user.deleteMany({ where: { id: { in: ids } } });
});
console.log(`Deleted ${ids.length} test user(s).`);
await db.$disconnect();
