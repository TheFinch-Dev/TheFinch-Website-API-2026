import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { db } from "../src/lib/db";
import { authentication } from "../src/lib/authentication";
import { sessionUserId } from "../src/lib/session";
import {
  bootstrap,
  acceptInvitation,
  inviteUser,
  changeInvitation,
  hashToken,
} from "../src/lib/administration";
import { resetTestDatabase } from "./data";
import { invitationToken, latestMessage } from "./inbox";

test("invite-only passwords and database session recovery", async (t) => {
  assert.ok(new URL(process.env.DATABASE_URL!).pathname.endsWith("_test"));
  await resetTestDatabase();
  const email = `password-owner-${randomUUID()}@thefinch.test`;
  const password = "A9!bcdef"; // Exactly eight characters exercises the supported minimum.
  const replacement = "Z8!ghijk";
  const base = process.env.AUTH_URL!;
  const post = async (
    path: string,
    body: unknown,
    cookie?: string,
    origin = base,
    extraHeaders: Record<string, string> = {},
  ) => {
    try {
      return await authentication.handler(
        new Request(`${base}/api/auth${path}`, {
          method: "POST",
          headers: {
            Origin: origin,
            "Content-Type": "application/json",
            ...(cookie ? { Cookie: cookie } : {}),
            ...extraHeaders,
          },
          body: JSON.stringify(body),
        }),
      );
    } catch {
      return Response.json(
        { error: "Authentication failed." },
        { status: 500 },
      );
    }
  };
  const login = (address = email, secret = password) =>
    post("/sign-in/email", { email: address, password: secret });
  const cookie = (response: Response) =>
    response.headers
      .getSetCookie()
      .find((value) => value.startsWith("better-auth.session_token="))!
      .split(";")[0];
  const credential = (value: string) => value.slice(value.indexOf("=") + 1);
  let userId = "",
    sessionCookie = "";
  try {
    await t.test(
      "public signup is disabled and anonymous first-owner invitation sets the user's own password",
      async () => {
        assert.ok(
          (await post("/sign-up/email", { email, password, name: "Intruder" }))
            .status >= 400,
        );
        await bootstrap({ email, actor: "test" });
        const token = await invitationToken(email);
        for (const weak of [
          "short",
          "abcdefgh",
          "ABCDEFGH",
          "Abcdefgh",
          "Abcdefg1",
          "abcdef1!",
        ])
          await assert.rejects(acceptInvitation(undefined, token, weak));
        const attempts = await Promise.allSettled([
          acceptInvitation(undefined, token, password),
          acceptInvitation(undefined, token, password),
        ]);
        assert.equal(
          attempts.filter((result) => result.status === "fulfilled").length,
          1,
        );
        const user = await db.user.findUniqueOrThrow({ where: { email } });
        userId = user.id;
        assert.equal(user.authEmailVerified, true);
        assert.equal(await db.roleAssignment.count({ where: { userId } }), 1);
        const account = await db.authAccount.findFirstOrThrow({
          where: { userId },
        });
        assert.ok(account.password && account.password !== password);
        assert.equal(account.providerId, "credential");
        await assert.rejects(
          acceptInvitation(undefined, token, password),
          /already used/,
        );
      },
    );
    await t.test(
      "repeated bootstrap cannot restore revoked role permissions",
      async () => {
        const where = {
          roleKey_permissionKey: {
            roleKey: "CRM_MANAGER",
            permissionKey: "crm.leads.update",
          },
        };
        await db.rolePermission.delete({ where });
        try {
          await assert.rejects(
            bootstrap({ email, actor: "test" }),
            /Bootstrap already completed/,
          );
          assert.equal(
            await db.rolePermission.count({
              where: where.roleKey_permissionKey,
            }),
            0,
          );
        } finally {
          await db.rolePermission.create({ data: where.roleKey_permissionKey });
        }
      },
    );
    await t.test(
      "wrong passwords and cross-origin sign-in fail; real login sets a signed HttpOnly cookie backed by MySQL",
      async () => {
        assert.equal((await login(email, "wrong password")).status, 401);
        assert.equal(
          (
            await post(
              "/sign-in/email",
              { email, password },
              undefined,
              "https://untrusted.test",
            )
          ).status,
          403,
        );
        const response = await login();
        assert.equal(response.status, 200);
        sessionCookie = cookie(response);
        assert.match(response.headers.getSetCookie().join(";"), /HttpOnly/i);
        assert.match(
          response.headers.getSetCookie().join(";"),
          /SameSite=Lax/i,
        );
        assert.equal(await sessionUserId(credential(sessionCookie)), userId);
        assert.equal(await db.authSession.count({ where: { userId } }), 1);
        await assert.rejects(
          sessionUserId(credential(sessionCookie) + "tampered"),
        );
        await assert.rejects(sessionUserId(password));
      },
    );
    await t.test(
      "successful sign-ins retain bounded browser/device details and only configured trusted IPs after logout",
      async () => {
        const previous = process.env.AUTH_TRUSTED_IP_HEADER;
        const before = await db.loginHistory.count({ where: { userId } });
        try {
          delete process.env.AUTH_TRUSTED_IP_HEADER;
          const headers = {
            "x-real-ip": "198.51.100.42",
            "x-forwarded-for": "203.0.113.7",
            "user-agent":
              "Mozilla/5.0 (Windows NT 10.0) Chrome/134.0 Safari/537.36 Edg/134.0",
          };
          assert.equal(
            (
              await post(
                "/sign-in/email",
                { email, password },
                undefined,
                base,
                headers,
              )
            ).status,
            200,
          );
          const first = await db.loginHistory.findFirstOrThrow({
            where: { userId },
            orderBy: { id: "desc" },
          });
          assert.equal(first.ipAddress, null);
          assert.equal(first.browser, "Edge");
          assert.equal(first.device, "Desktop");
          assert.equal(first.operatingSystem, "Windows");
          process.env.AUTH_TRUSTED_IP_HEADER = "x-real-ip";
          const response = await post(
            "/sign-in/email",
            { email, password },
            undefined,
            base,
            headers,
          );
          assert.equal(response.status, 200);
          const second = await db.loginHistory.findFirstOrThrow({
            where: { userId },
            orderBy: { id: "desc" },
          });
          assert.equal(second.ipAddress, "198.51.100.42");
          assert.equal(second.userAgent, headers["user-agent"]);
          assert.equal(
            (await post("/sign-out", {}, cookie(response))).status,
            200,
          );
          assert.equal(
            await db.loginHistory.count({ where: { userId } }),
            before + 2,
          );
          assert.equal((await login(email, "wrong password")).status, 401);
          assert.equal(
            await db.loginHistory.count({ where: { userId } }),
            before + 2,
          );
        } finally {
          if (previous === undefined) delete process.env.AUTH_TRUSTED_IP_HEADER;
          else process.env.AUTH_TRUSTED_IP_HEADER = previous;
        }
      },
    );
    await t.test(
      "failure to write login history rolls back session issuance",
      async () => {
        const sessions = await db.authSession.count({ where: { userId } }),
          events = await db.loginHistory.count({ where: { userId } });
        await db.$executeRawUnsafe(
          "ALTER TABLE LoginHistory ADD CONSTRAINT test_login_history_rollback CHECK (browser <> 'Firefox')",
        );
        try {
          assert.equal(
            (
              await post(
                "/sign-in/email",
                { email, password },
                undefined,
                base,
                { "user-agent": "Firefox/134.0" },
              )
            ).status,
            500,
          );
        } finally {
          await db.$executeRawUnsafe(
            "ALTER TABLE LoginHistory DROP CHECK test_login_history_rollback",
          );
        }
        assert.equal(
          await db.authSession.count({ where: { userId } }),
          sessions,
        );
        assert.equal(
          await db.loginHistory.count({ where: { userId } }),
          events,
        );
        assert.equal(await sessionUserId(credential(sessionCookie)), userId);
      },
    );
    await t.test(
      "direct password changes cannot bypass strength checks or alter existing credentials",
      async () => {
        const before = await db.authAccount.findFirstOrThrow({
          where: { userId },
        });
        assert.equal(
          (
            await post(
              "/change-password",
              { currentPassword: password, newPassword: "abcdefgh" },
              sessionCookie,
            )
          ).status,
          400,
        );
        const after = await db.authAccount.findFirstOrThrow({
          where: { userId },
        });
        assert.ok(
          after.password === before.password,
          "Rejected password change preserves the stored credential",
        );
        assert.equal(await sessionUserId(credential(sessionCookie)), userId);
      },
    );
    await t.test(
      "existing-account invitations cannot overwrite a password or bind a different account",
      async () => {
        const otherEmail = "invite-" + randomUUID() + "@thefinch.test";
        const invite = await inviteUser(userId, {
          email: otherEmail,
          roleKey: "SALESPERSON",
        });
        const token = await invitationToken(otherEmail);
        await assert.rejects(
          acceptInvitation(userId, token, password),
          /verified email/,
        );
        await changeInvitation(userId, invite.id, "revoke");
        await assert.rejects(
          acceptInvitation(undefined, token, password),
          /revoked/,
        );
        const existingToken = hashToken(randomUUID());
        await db.invitation.create({
          data: {
            email,
            pendingEmail: email,
            roleKey: "SALESPERSON",
            tokenHash: hashToken(existingToken),
            expiresAt: new Date(Date.now() + 60000),
            invitedBy: "test",
          },
        });
        await assert.rejects(
          acceptInvitation(undefined, existingToken, replacement),
          /verified email/,
        );
        await assert.rejects(
          acceptInvitation(userId, existingToken),
          /Access already exists/,
        );
        assert.equal(await db.authAccount.count({ where: { userId } }), 1);
      },
    );
    await t.test(
      "unknown reset requests are generic and create no account; existing members receive only hashed expiring reset identifiers",
      async () => {
        const unknown = `unknown-${randomUUID()}@thefinch.test`;
        const missing = await post("/request-password-reset", {
          email: unknown,
        });
        assert.equal(missing.status, 200);
        assert.equal(
          (
            await post("/request-password-reset", {
              email,
              redirectTo: "https://untrusted.test",
            })
          ).status,
          403,
        );
        const known = await post("/request-password-reset", { email });
        assert.equal(known.status, 200);
        assert.deepEqual(await known.json(), await missing.json());
        assert.equal(await db.user.count({ where: { email: unknown } }), 0);
        const message = await latestMessage(
          email,
          "Reset your TheFinch password",
        );
        const token = message.text.match(
          /\/reset-password\/([A-Za-z0-9_-]+)/,
        )![1];
        assert.ok(
          !JSON.stringify(await db.authVerification.findMany()).includes(token),
        );
        const record = await db.authVerification.findFirstOrThrow({
          where: { identifier: hashToken(`reset-password:${token}`) },
        });
        assert.ok(record.expiresAt.getTime() <= Date.now() + 15 * 60000);
        for (const weak of ["short", "abcdefgh", "Abcdefg1", "abcdef1!"])
          assert.equal(
            (await post("/reset-password", { token, newPassword: weak }))
              .status,
            400,
          );
        assert.ok(
          await db.authVerification.findFirst({
            where: { identifier: hashToken(`reset-password:${token}`) },
          }),
        );
        const reused = await post("/reset-password", {
          token,
          newPassword: password,
        });
        assert.equal(reused.status, 400);
        assert.equal((await reused.json()).code, "PASSWORD_RECENTLY_USED");
        assert.ok(
          await db.authVerification.findFirst({
            where: { identifier: hashToken(`reset-password:${token}`) },
          }),
        );
        assert.equal(await sessionUserId(credential(sessionCookie)), userId);
      },
    );
    await t.test(
      "reset rollback preserves password, token and sessions; concurrent reset consumes the link only once and revokes all old sessions",
      async () => {
        const message = await latestMessage(
          email,
          "Reset your TheFinch password",
        );
        const token = message.text.match(
          /\/reset-password\/([A-Za-z0-9_-]+)/,
        )![1];
        const second = await login();
        assert.equal(second.status, 200);
        const secondCookie = cookie(second);
        const account = await db.authAccount.findFirstOrThrow({
          where: { userId },
        });
        const historyCount = await db.passwordHistory.count({
          where: { userId },
        });
        const otherToken = randomUUID();
        await db.authVerification.create({
          data: {
            identifier: hashToken(`reset-password:${otherToken}`),
            value: userId,
            expiresAt: new Date(Date.now() + 60000),
          },
        });
        // Force the credential write to fail after revocation/token consumption inside the library transaction.
        assert.match(account.id, /^[a-z0-9]+$/i);
        assert.match(account.password!, /^[a-f0-9:]+$/i);
        await db.$executeRawUnsafe(
          `ALTER TABLE AuthAccount ADD CONSTRAINT test_password_rollback CHECK (id <> '${account.id}' OR password = '${account.password}')`,
        );
        try {
          assert.equal(
            (await post("/reset-password", { token, newPassword: replacement }))
              .status,
            500,
          );
        } finally {
          await db.$executeRawUnsafe(
            "ALTER TABLE AuthAccount DROP CHECK test_password_rollback",
          );
        }
        assert.equal(
          (
            await db.authAccount.findUniqueOrThrow({
              where: { id: account.id },
            })
          ).password,
          account.password,
        );
        assert.equal(await sessionUserId(credential(sessionCookie)), userId);
        assert.equal(await sessionUserId(credential(secondCookie)), userId);
        assert.ok(
          await db.authVerification.findFirst({
            where: { identifier: hashToken(`reset-password:${token}`) },
          }),
        );
        assert.equal(
          await db.passwordHistory.count({ where: { userId } }),
          historyCount,
        );
        assert.match(userId, /^[a-z0-9]+$/i);
        await db.$executeRawUnsafe(
          `ALTER TABLE PasswordHistory ADD CONSTRAINT test_history_rollback CHECK (reason <> 'RESET')`,
        );
        try {
          assert.equal(
            (await post("/reset-password", { token, newPassword: replacement }))
              .status,
            500,
          );
        } finally {
          await db.$executeRawUnsafe(
            "ALTER TABLE PasswordHistory DROP CHECK test_history_rollback",
          );
        }
        assert.ok(
          (
            await db.authAccount.findUniqueOrThrow({
              where: { id: account.id },
            })
          ).password === account.password,
        );
        assert.equal(await sessionUserId(credential(sessionCookie)), userId);
        assert.ok(
          await db.authVerification.findFirst({
            where: { identifier: hashToken(`reset-password:${token}`) },
          }),
        );
        assert.equal(
          await db.passwordHistory.count({ where: { userId } }),
          historyCount,
        );
        const attempts = await Promise.all([
          post("/reset-password", { token, newPassword: replacement }),
          post("/reset-password", { token, newPassword: replacement }),
        ]);
        assert.equal(
          attempts.filter((response) => response.status === 200).length,
          1,
        );
        assert.equal(
          await db.passwordHistory.count({ where: { userId } }),
          historyCount + 1,
        );
        assert.equal(await db.authSession.count({ where: { userId } }), 0);
        assert.equal(
          await db.authVerification.count({ where: { value: userId } }),
          0,
        );
        assert.equal(
          (
            await post("/reset-password", {
              token: otherToken,
              newPassword: password,
            })
          ).status,
          400,
        );
        await assert.rejects(sessionUserId(credential(sessionCookie)));
        await assert.rejects(sessionUserId(credential(secondCookie)));
        assert.equal((await login()).status, 401);
        assert.equal((await login(email, replacement)).status, 200);
        assert.equal(
          (await post("/reset-password", { token, newPassword: password }))
            .status,
          400,
        );
      },
    );
    await t.test(
      "existing verified passwordless users keep their identity and role through password setup; expired links fail",
      async () => {
        const existing = await db.user.create({
          data: {
            email: `legacy-${randomUUID()}@thefinch.test`,
            authEmailVerified: true,
            emailVerified: new Date(),
          },
        });
        const assignment = await db.roleAssignment.create({
          data: { userId: existing.id, roleKey: "SUPER_ADMIN" },
        });
        assert.equal(
          (await post("/request-password-reset", { email: existing.email }))
            .status,
          200,
        );
        const message = await latestMessage(
          existing.email,
          "Reset your TheFinch password",
        );
        const token = message.text.match(
          /\/reset-password\/([A-Za-z0-9_-]+)/,
        )![1];
        await db.authVerification.updateMany({
          where: { value: existing.id },
          data: { expiresAt: new Date(0) },
        });
        assert.equal(
          (await post("/reset-password", { token, newPassword: password }))
            .status,
          400,
        );
        await db.authVerification.updateMany({
          where: { value: existing.id },
          data: { expiresAt: new Date(Date.now() + 60000) },
        });
        assert.equal(
          (await post("/reset-password", { token, newPassword: password }))
            .status,
          200,
        );
        assert.equal((await login(existing.email)).status, 200);
        assert.equal(
          (
            await db.roleAssignment.findUniqueOrThrow({
              where: { id: assignment.id },
            })
          ).userId,
          existing.id,
        );
        await db.user.update({
          where: { id: existing.id },
          data: { status: "SUSPENDED" },
        });
        assert.ok((await login(existing.email)).status >= 400);
        assert.equal(
          (await post("/request-password-reset", { email: existing.email }))
            .status,
          200,
        );
        assert.equal(
          await db.authVerification.count({ where: { value: existing.id } }),
          0,
        );
      },
    );
    await t.test(
      "password guessing and reset email requests are bounded by persistent account budgets",
      async () => {
        const unknown = `limited-${randomUUID()}@thefinch.test`;
        for (let i = 0; i < 5; i++)
          assert.equal(
            (await post("/request-password-reset", { email: unknown })).status,
            200,
          );
        assert.equal(
          (await post("/request-password-reset", { email: unknown })).status,
          429,
        );
        for (let i = 0; i < 10; i++)
          assert.equal((await login(unknown, password)).status, 401);
        assert.equal((await login(unknown, password)).status, 429);
      },
    );
  } finally {
    await resetTestDatabase();
    await db.$disconnect();
  }
});
