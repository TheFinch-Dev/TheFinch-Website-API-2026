import { messages as apiMessages } from "./messages.ts";
import { authentication } from "./authentication.ts";
import { activeUser } from "./access.ts";
import { db } from "./db.ts";
import { AccessError } from "./errors.ts";

export function authSessionCookie() {
  if (!process.env.AUTH_URL) throw new Error("AUTH_URL is required");
  const secure = new URL(process.env.AUTH_URL).protocol === "https:";
  return {
    name: `${secure ? "__Secure-" : ""}better-auth.session_token`,
    options: { httpOnly: true, sameSite: "lax" as const, path: "/", secure },
  };
}

export async function sessionUserId(credential: string | undefined) {
  if (!credential || credential.length > 512 || /[;\r\n]/.test(credential))
    throw new AccessError(apiMessages.signInRequired, 401);
  const session = await authentication.api.getSession({
    headers: new Headers({
      Cookie: `${authSessionCookie().name}=${credential}`,
    }),
    query: { disableCookieCache: true },
  });
  if (!session || new Date(session.session.expiresAt).getTime() <= Date.now())
    throw new AccessError(apiMessages.signInRequired, 401);
  await activeUser(db, session.user.id);
  return session.user.id;
}
