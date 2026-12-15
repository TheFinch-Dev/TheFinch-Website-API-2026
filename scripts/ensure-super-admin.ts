import { emailSchema } from "../src/lib/auth-validation.ts";
import { withAccessChange } from "../src/lib/access.ts";
import {
  createSuperAdminSetupInvitation,
  seedRoles,
} from "../src/lib/administration.ts";
import { db } from "../src/lib/db.ts";

const configuredEmail = process.env.SEED_SUPER_ADMIN_EMAIL;
const email = emailSchema.parse(
  configuredEmail ?? "sarojfinch@yopmail.com",
);

try {
  if (
    process.env.NODE_ENV === "production" &&
    (!configuredEmail || email.endsWith("@yopmail.com"))
  )
    throw new Error(
      "Set SEED_SUPER_ADMIN_EMAIL to a private address before production.",
    );

  const account = await withAccessChange(async (tx) => {
    await seedRoles(tx);
    const user = await tx.user.upsert({
      where: { email },
      create: {
        email,
        name: email.slice(0, email.indexOf("@")),
      },
      update: {},
    });
    if (user.status !== "ACTIVE")
      throw new Error("The configured Super Admin account is suspended.");

    const credential = await tx.authAccount.findFirst({
      where: {
        userId: user.id,
        providerId: "credential",
        password: { not: null },
      },
      select: { id: true },
    });
    await tx.roleAssignment.deleteMany({
      where: { userId: user.id, roleKey: { not: "SUPER_ADMIN" } },
    });
    await tx.roleAssignment.upsert({
      where: {
        userId_roleKey: { userId: user.id, roleKey: "SUPER_ADMIN" },
      },
      create: { userId: user.id, roleKey: "SUPER_ADMIN" },
      update: {},
    });
    return { hasPassword: !!credential };
  });

  if (account.hasPassword) {
    console.log("Super Admin role assignment ensured.");
  } else {
    const setup = await createSuperAdminSetupInvitation(email);
    if (setup && process.env.NODE_ENV !== "production")
      console.log(setup.link);
    if (setup && !setup.delivered && process.env.NODE_ENV === "production")
      throw new Error("The password setup invitation email could not be sent.");
  }
} catch (error) {
  console.error(
    error instanceof Error
      ? `Super Admin setup failed: ${error.message}`
      : "Super Admin setup failed.",
  );
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
