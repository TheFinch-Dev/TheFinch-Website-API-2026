import { messages as apiMessages } from "../lib/messages.ts";
import { readMedia } from "../features/blog-posts/blog-media-store.ts";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { failure, logFailure } from "../lib/api-response.ts";
import { publicBlog } from "../features/blog-posts/service.ts";
import { messages } from "../lib/messages.ts";
import { readAccess } from "../lib/access.ts";
import { sessionUserId, authSessionCookie } from "../lib/session.ts";
import { AccessError } from "../lib/errors.ts";
import {
  createLead,
  getLead,
  listLeads,
  leadOptions,
  updateLead,
} from "../lib/leads.ts";
import { readJsonBody } from "../lib/json-body.ts";
import { securityHistory } from "../lib/security-history.ts";
import { changeOwnPassword, updateOwnProfile } from "../lib/profile.ts";
import { readOwnAvatar, removeOwnAvatar, uploadOwnAvatar } from "../lib/profile-avatar.ts";
import { appUrl } from "../lib/mail.ts";

import { routeFeature } from "./router.ts";
import { authRequest, sessionDetails } from "./auth-router.ts";
import { adminRoute } from "./admin-router.ts";
import {
  invitationAcceptRoute,
  invitationPreviewRoute,
} from "./invitation-router.ts";

export function createApiServer() {
  return createServer(
    { maxHeaderSize: 8192, requestTimeout: 10000, headersTimeout: 10000 },
    async (request, response) => {
      const started = performance.now();
      const requestId = randomUUID();
      let status = 500;
      let route = "unmatched";
      let actorId: string | undefined;
      let body: unknown = {
        error: "The API request failed. Please try again.",
      };
      let raw: Response | undefined;
      let rawBytes: Buffer | undefined;
      try {
        const url = new URL(request.url ?? "/", "http://thefinch-api.internal");
        if (url.pathname.startsWith("/v1/auth/")) {
          route = "/v1/auth/:action";
          raw = await authRequest(request, url);
          status = raw.status;
        } else if (url.pathname === "/v1/session") {
          route = "/v1/session";
          if (request.method !== "GET")
            throw new AccessError(messages.method, 405);
          const token = request.headers.cookie
            ?.split(";")
            .map((value) => value.trim())
            .find((value) => value.startsWith(`${authSessionCookie().name}=`))
            ?.slice(authSessionCookie().name.length + 1);
          body = await sessionDetails(token);
          status = 200;
        } else if (url.pathname === "/v1/profile/avatar") {
          route = "/v1/profile/avatar";
          const token = request.headers.cookie?.split(";").map((value) => value.trim()).find((value) => value.startsWith(`${authSessionCookie().name}=`))?.slice(authSessionCookie().name.length + 1);
          const userId = (actorId = await sessionUserId(token));
          if (request.method === "GET") { raw = await readOwnAvatar(userId); status = raw.status; }
          else {
            if (request.headers.origin !== appUrl()) throw new AccessError(apiMessages.originDenied, 403);
            if (request.method === "PUT") body = await uploadOwnAvatar(userId, await readJsonBody(request.iterator({ destroyOnReturn: false }), request.headers["content-type"], 2_800_000));
            else if (request.method === "DELETE") body = await removeOwnAvatar(userId);
            else { response.setHeader("Allow", "GET, PUT, DELETE"); throw new AccessError(messages.method, 405); }
            status = 200;
          }
        } else if (url.pathname === "/v1/profile" || url.pathname === "/v1/profile/password") {
          route = url.pathname === "/v1/profile/password" ? "/v1/profile/password" : "/v1/profile";
          if (request.method !== "PUT") {
            response.setHeader("Allow", "PUT");
            throw new AccessError(messages.method, 405);
          }
          if (request.headers.origin !== appUrl()) throw new AccessError(apiMessages.originDenied, 403);
          const token = request.headers.cookie?.split(";").map((value) => value.trim()).find((value) => value.startsWith(`${authSessionCookie().name}=`))?.slice(authSessionCookie().name.length + 1);
          const userId = (actorId = await sessionUserId(token));
          const input = await readJsonBody(request.iterator({ destroyOnReturn: false }), request.headers["content-type"]);
          body = url.pathname === "/v1/profile/password" ? await changeOwnPassword(userId, input) : await updateOwnProfile(userId, input);
          status = 200;
        } else if (
          url.pathname === "/v1/admin" ||
          url.pathname.startsWith("/v1/admin/")
        ) {
          route = "/v1/admin/:resource";
          const token = request.headers.cookie
            ?.split(";")
            .map((value) => value.trim())
            .find((value) => value.startsWith(`${authSessionCookie().name}=`))
            ?.slice(authSessionCookie().name.length + 1);
          raw = await adminRoute(
            request,
            url,
            (actorId = await sessionUserId(token)),
          );
          status = raw.status;
        } else if (url.pathname === "/v1/invitations/preview") {
          route = "/v1/invitations/preview";
          if (request.method !== "GET")
            throw new AccessError(messages.method, 405);
          raw = await invitationPreviewRoute(url);
          status = raw.status;
        } else if (url.pathname === "/v1/invitations/accept") {
          route = "/v1/invitations/accept";
          raw = await invitationAcceptRoute(request);
          status = raw.status;
        } else if (url.pathname.startsWith("/v1/blog-media/")) {
          route = "/v1/blog-media/:id";
          if (request.method !== "GET")
            throw new AccessError(messages.method, 405);
          const token = request.headers.cookie
            ?.split(";")
            .map((value) => value.trim())
            .find((value) => value.startsWith(authSessionCookie().name + "="))
            ?.slice(authSessionCookie().name.length + 1);
          raw = await readMedia(
            url.pathname.slice("/v1/blog-media/".length),
            token,
          );
          status = raw.status;
        } else if (
          url.pathname === "/v1/blog" ||
          url.pathname.startsWith("/v1/blog/") ||
          url.pathname === "/v1/services" ||
          url.pathname.startsWith("/v1/services/")
        ) {
          route = "/v1/blog/:resource";
          const token = request.headers.cookie
            ?.split(";")
            .map((value) => value.trim())
            .find((value) => value.startsWith(authSessionCookie().name + "="))
            ?.slice(authSessionCookie().name.length + 1);
          const result = await routeFeature(
            request,
            url,
            (actorId = await sessionUserId(token)),
          );
          if (!result) throw new AccessError(messages.notFound, 404);
          body = result.body;
          status = result.status;
        } else {
          const match =
            /^\/v1\/(access|leads|security-history|public-blog)(?:\/([^/]+))?$/.exec(
              url.pathname,
            );
          if (!match) throw new AccessError(messages.notFound, 404);
          route = "/v1/" + match[1] + (match[2] ? "/:id" : "");
          if (match[1] === "public-blog") {
            if (request.method !== "GET")
              throw new AccessError(messages.method, 405);
            const page = z.coerce
              .number()
              .int()
              .min(1)
              .max(10000)
              .parse(url.searchParams.get("page") ?? 1);
            body = await publicBlog(match[2], page);
            status = 200;
          } else {
            if (
              request.method !== "GET" &&
              !(
                request.method === "POST" &&
                match[1] === "leads" &&
                !match[2]
              ) &&
              !(
                request.method === "PUT" &&
                match[1] === "leads" &&
                match[2] &&
                match[2] !== "options"
              )
            ) {
              response.setHeader(
                "Allow",
                match[1] === "leads"
                  ? match[2]
                    ? "GET, PUT"
                    : "GET, POST"
                  : "GET",
              );
              throw new AccessError(apiMessages.method, 405);
            }
            const token = request.headers.cookie
              ?.split(";")
              .map((value) => value.trim())
              .find((value) => value.startsWith(`${authSessionCookie().name}=`))
              ?.slice(authSessionCookie().name.length + 1);
            const userId = (actorId = await sessionUserId(token));
            if (match[1] === "security-history") {
              if (match[2])
                throw new AccessError(apiMessages.routeNotFound, 404);
              body = await securityHistory(
                userId,
                Object.fromEntries(url.searchParams),
              );
              status = 200;
            } else if (match[1] === "access") {
              if (match[2])
                throw new AccessError(apiMessages.routeNotFound, 404);
              body = await readAccess(userId);
              status = 200;
            } else if (request.method === "PUT") {
              body = await updateLead(
                userId,
                match[2],
                await readJsonBody(
                  request.iterator({ destroyOnReturn: false }),
                  request.headers["content-type"],
                ),
              );
              status = 200;
            } else if (request.method === "POST") {
              const result = await createLead(
                userId,
                await readJsonBody(
                  request.iterator({ destroyOnReturn: false }),
                  request.headers["content-type"],
                ),
              );
              body = result;
              status = result.created ? 201 : 200;
            } else {
              body =
                match[2] === "options"
                  ? await leadOptions(userId, {
                      q: url.searchParams.get("q") ?? "",
                      page: url.searchParams.get("page") ?? "1",
                    })
                  : match[2]
                    ? await getLead(userId, match[2])
                    : await listLeads(
                        userId,
                        Object.fromEntries(url.searchParams),
                      );
              status = 200;
            }
          }
        }
        if (status >= 500)
          await logFailure(undefined, requestId, status, {
            method: request.method,
            path: route,
            userId: actorId,
          });
        if (raw) rawBytes = Buffer.from(await raw.arrayBuffer());
      } catch (error) {
        raw = undefined;
        const result = failure(error, requestId);
        if (result.status >= 500)
          await logFailure(error, requestId, result.status, {
            method: request.method,
            path: route,
            userId: actorId,
          });
        status = result.status;
        body = result.body;
      }
      const durationMs = Number((performance.now() - started).toFixed(2));
      if (status === 413) response.setHeader("Connection", "close");
      request.resume();
      const headers: Record<string, string | string[]> = {
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Request-Id": requestId,
        "Server-Timing": `api;dur=${durationMs}`,
      };
      if (raw) {
        headers["Content-Type"] =
          raw.headers.get("content-type") ?? "application/json";
        const location = raw.headers.get("location");
        if (location) headers.Location = location;
        const referrer = raw.headers.get("referrer-policy");
        if (referrer) headers["Referrer-Policy"] = referrer;
        const cookies = raw.headers.getSetCookie();
        if (cookies.length) headers["Set-Cookie"] = cookies;
        response.writeHead(status, headers);
        response.end(rawBytes);
      } else {
        headers["Content-Type"] = "application/json";
        response.writeHead(status, headers);
        response.end(JSON.stringify(body));
      }
      // Deliberately exclude headers, credentials, query strings, record IDs and error objects.
      console.log(
        JSON.stringify({
          service: "thefinch-api",
          requestId,
          method: ["GET", "POST", "PUT"].includes(request.method ?? "")
            ? request.method
            : "other",
          route,
          status,
          durationMs,
        }),
      );
    },
  );
}
