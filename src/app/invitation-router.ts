import { messages as apiMessages } from "../lib/messages.ts";
import type { IncomingMessage } from "node:http";
import { z } from "zod";
import { acceptInvitation, invitationPreview } from "../lib/administration.ts";
import { appUrl } from "../lib/mail.ts";
import { authSessionCookie, sessionUserId } from "../lib/session.ts";
import { passwordSchema } from "../lib/auth-validation.ts";
import { readJsonBody } from "../lib/json-body.ts";
import { AccessError } from "../lib/errors.ts";

export async function invitationPreviewRoute(url: URL) {
  const token = z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .parse(url.searchParams.get("token"));
  return Response.json(await invitationPreview(token), {
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function invitationAcceptRoute(request: IncomingMessage) {
  if (request.method !== "POST" || request.headers.origin !== appUrl())
    throw new AccessError(apiMessages.originDenied);
  const input = z
    .object({
      token: z.string().regex(/^[a-f0-9]{64}$/),
      password: passwordSchema.optional(),
    })
    .strict()
    .parse(await readJsonBody(request, request.headers["content-type"]));
  const cookie = request.headers.cookie
    ?.split(";")
    .map((value) => value.trim())
    .find((value) => value.startsWith(authSessionCookie().name + "="));
  const token = cookie?.slice(authSessionCookie().name.length + 1);
  const userId = token ? await sessionUserId(token) : undefined;
  return Response.json(
    await acceptInvitation(userId, input.token, input.password),
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
