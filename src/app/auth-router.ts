import { messages as apiMessages } from "../lib/messages.ts";
import type { IncomingMessage } from "node:http";
import { authentication } from "../lib/authentication.ts";
import { appUrl } from "../lib/mail.ts";
import { authSessionCookie, sessionUserId } from "../lib/session.ts";
import { db } from "../lib/db.ts";
import { AccessError } from "../lib/errors.ts";
import { readJsonBody } from "../lib/json-body.ts";

const authPaths = [
  "/sign-in/email",
  "/sign-out",
  "/get-session",
  "/request-password-reset",
  "/reset-password",
  "/sign-up/email",
];
function allowedAuthPath(path: string) {
  return (
    authPaths.includes(path) || /^\/reset-password\/[A-Za-z0-9_-]+$/.test(path)
  );
}
function trustedHeaders(request: IncomingMessage) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (
      ["host", "content-length", "connection", "transfer-encoding"].includes(
        name,
      ) ||
      value === undefined
    )
      continue;
    headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  return headers;
}

export async function authRequest(request: IncomingMessage, url: URL) {
  const path = url.pathname.slice("/v1/auth".length);
  if (!allowedAuthPath(path) || !["GET", "POST"].includes(request.method ?? ""))
    throw new AccessError(apiMessages.routeNotFound, 404);
  const headers = trustedHeaders(request);
  let body: string | undefined;
  if (request.method === "POST") {
    const parsed = await readJsonBody(request, headers.get("content-type"));
    body = JSON.stringify(parsed);
  }
  const target = new URL(`/api/auth${path}${url.search}`, appUrl());
  const authRequest = new Request(target, {
    method: request.method,
    headers,
    ...(body === undefined ? {} : { body }),
  });
  const response = await authentication.handler(authRequest);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

export async function sessionDetails(token: string | undefined) {
  const userId = await sessionUserId(token);
  const session = await authentication.api.getSession({
    headers: new Headers({ Cookie: `${authSessionCookie().name}=${token}` }),
    query: { disableCookieCache: true },
  });
  if (!session || session.user.id !== userId)
    throw new AccessError(apiMessages.signInRequired, 401);
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      image: true,
      status: true,
      assignments: {
        select: {
          id: true,
          roleKey: true,
          role: {
            select: {
              key: true,
              name: true,
              permissions: { select: { permissionKey: true } },
            },
          },
        },
      },
    },
  });
  if (!user || user.status !== "ACTIVE")
    throw new AccessError(apiMessages.inactiveAccount, 401);
  return {
    user,
    session: { id: session.session.id, expiresAt: session.session.expiresAt },
  };
}
