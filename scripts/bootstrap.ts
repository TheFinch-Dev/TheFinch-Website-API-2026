import { bootstrap, retryBootstrap } from "../src/lib/administration";
import { db } from "../src/lib/db";
try {
  if (process.argv.includes("--resend-owner")) {
    const result = await retryBootstrap(
      process.env.BOOTSTRAP_ADMIN_EMAIL ?? "",
      process.env.BOOTSTRAP_ACTOR ?? "",
    );
    console.log(
      result.delivered
        ? "Owner invitation resent to the configured inbox."
        : "Owner invitation delivery failed. Check SMTP and retry.",
    );
  } else {
    const result = await bootstrap({
      email: process.env.BOOTSTRAP_ADMIN_EMAIL ?? "",
      actor: process.env.BOOTSTRAP_ACTOR ?? "",
    });
    console.log(
      result.delivered
        ? "First-admin invitation created. Accept the owner invitation in the configured inbox."
        : "First-admin invitation created, but email delivery failed. Start the inbox and run npm run bootstrap -- --resend-owner.",
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Bootstrap failed");
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
