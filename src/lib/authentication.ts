import { betterAuth } from "better-auth";
import { authDatabase } from "./auth-database.ts";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { db } from "./db.ts";
import { emailSchema, passwordSchema, hashToken } from "./auth-validation.ts";
import {
  passwordMinLength,
  passwordMaxLength,
  passwordRules,
} from "./validation.ts";
import { mailTransport, appUrl } from "./mail.ts";
import { enforceRateLimit } from "./rate-limit.ts";
import { trustedIpHeader } from "./login-details.ts";

if (
  !process.env.AUTH_URL ||
  !process.env.AUTH_SECRET ||
  process.env.AUTH_SECRET.length < 32
)
  throw new Error("AUTH_URL and a strong AUTH_SECRET are required.");

async function eligible(userId: string, includeInvitation = false) {
  const user = await db.user.findUnique({ where: { id: userId } });
  return (
    !!user?.authEmailVerified &&
    user.status === "ACTIVE" &&
    !!(
      (await db.roleAssignment.findFirst({ where: { userId } })) ||
      (includeInvitation &&
        (await db.invitation.findFirst({
          where: {
            email: user.email,
            status: "PENDING",
            expiresAt: { gt: new Date() },
          },
        })))
    )
  );
}

export const authentication = betterAuth({
  appName: "TheFinch",
  baseURL: process.env.AUTH_URL,
  secret: process.env.AUTH_SECRET,
  trustedOrigins: process.env.AUTH_URL ? [appUrl()] : [],
  advanced: {
    ipAddress: {
      ipAddressHeaders: trustedIpHeader() ? [trustedIpHeader()!] : [],
    },
  },
  database: authDatabase,
  user: { fields: { emailVerified: "authEmailVerified" } },
  account: { modelName: "authAccount" },
  verification: {
    modelName: "authVerification",
    storeIdentifier: { hash: async (identifier) => hashToken(identifier) },
  },
  session: {
    modelName: "authSession",
    expiresIn: 8 * 60 * 60,
    disableSessionRefresh: true,
    cookieCache: { enabled: false },
  },
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
    requireEmailVerification: true,
    minPasswordLength: passwordMinLength,
    maxPasswordLength: passwordMaxLength,
    revokeSessionsOnPasswordReset: true,
    resetPasswordTokenExpiresIn: 15 * 60,
    async sendResetPassword({ user, url }) {
      await mailTransport().sendMail({
        from: process.env.EMAIL_FROM,
        to: user.email,
        subject: "Reset your TheFinch password",
        text: `Choose your TheFinch password:\n\n${url}\n\nThis single-use link expires in 15 minutes. If you did not request it, ignore this email.`,
      });
    },
  },
  // Auth mutations use our persistent limiter, including direct library endpoints.
  rateLimit: { enabled: false },
  logger: { disabled: true },
  // Let the application boundary redact unexpected failures instead of the router logging error objects.
  onAPIError: { throw: true },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.method !== "POST") return;
      try {
        await enforceRateLimit(db, "authentication:global", 200);
        if (["/sign-in/email", "/request-password-reset"].includes(ctx.path)) {
          if (
            ctx.path === "/sign-in/email" &&
            (typeof ctx.body?.password !== "string" ||
              ctx.body.password.length < 1 ||
              ctx.body.password.length > passwordMaxLength)
          )
            throw new APIError("BAD_REQUEST", {
              message: "Check your email and password.",
            });
          const parsed = emailSchema.safeParse(ctx.body?.email);
          if (!parsed.success)
            throw new APIError("BAD_REQUEST", {
              message: "Check your email and password.",
            });
          ctx.body.email = parsed.data;
          await enforceRateLimit(
            db,
            `authentication:${ctx.path}:${hashToken(parsed.data)}`,
            ctx.path === "/sign-in/email" ? 10 : 5,
          );
          if (ctx.path === "/request-password-reset") {
            const user = await db.user.findUnique({
              where: { email: parsed.data },
            });
            if (!user || !(await eligible(user.id)))
              return ctx.json({
                status: true,
                message:
                  "If this email exists in our system, check your email for the reset link",
              });
            ctx.body.redirectTo = `${appUrl()}/reset-password`;
          }
        }
        if (
          ["/reset-password", "/change-password"].includes(ctx.path) &&
          !passwordSchema.safeParse(ctx.body?.newPassword).success
        )
          throw new APIError("BAD_REQUEST", { message: passwordRules });
        if (ctx.path === "/reset-password") {
          await enforceRateLimit(db, "password-reset:verify", 100);
          const record =
            typeof ctx.body?.token === "string"
              ? await db.authVerification.findFirst({
                  where: {
                    identifier: hashToken(`reset-password:${ctx.body.token}`),
                    expiresAt: { gt: new Date() },
                  },
                })
              : null;
          if (!record || !(await eligible(record.value)))
            throw new APIError("BAD_REQUEST", {
              code: "INVALID_RESET_PASSWORD_TOKEN",
              message: "This password reset link is invalid or expired.",
            });
        }
      } catch (error) {
        if (error instanceof APIError) throw error;
        throw new APIError("TOO_MANY_REQUESTS", {
          message: "Unable to continue. Please try again later.",
        });
      }
    }),
  },
  databaseHooks: {
    session: {
      create: {
        before: async (session) =>
          (await eligible(session.userId, true)) ? { data: session } : false,
      },
    },
  },
});
