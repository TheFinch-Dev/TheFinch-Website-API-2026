import { messages as apiMessages } from "../lib/messages.ts";
import type { IncomingMessage } from "node:http";
import { db } from "../lib/db.ts";
import { requirePermission } from "../lib/access.ts";
import {
  inviteUser,
  changeInvitation,
  updateUserAccess,
  createRole,
  deleteRole,
  listRoles,
  roleRecord,
  updateRole,
  roleUsers,
  changeRoleUser,
} from "../lib/administration.ts";
import { AccessError } from "../lib/errors.ts";
import {
  listAdministration,
  administrationRecord,
  adminListKinds,
  type AdminListKind,
} from "../lib/admin-queries.ts";
import { readJsonBody } from "../lib/json-body.ts";

const json = (body: unknown) =>
  Response.json(body, { headers: { "Cache-Control": "private, no-store" } });
const segments = (url: URL) =>
  url.pathname.slice("/v1/admin".length).split("/").filter(Boolean);

export async function adminRoute(
  request: IncomingMessage,
  url: URL,
  userId: string,
) {
  const path = segments(url);
  if (
    path.length > 3 ||
    path.some((part) => part.length > 191 || !/^[a-zA-Z0-9_-]+$/.test(part))
  )
    throw new AccessError(apiMessages.routeNotFound, 404);
  await requirePermission(db, userId, "admin.manage");
  if (request.method === "GET") {
    if (path.length === 1 && path[0] === "roles") return json(await listRoles(userId));
    if (path.length === 2 && path[0] === "roles") return json(await roleRecord(userId, path[1]));
    if (path.length === 3 && path[0] === "roles" && path[2] === "users") return json(await roleUsers(userId, path[1]));
    if (!adminListKinds.includes(path[0] as AdminListKind))
      throw new AccessError(apiMessages.routeNotFound, 404);
    if (path.length === 1)
      return json(
        await listAdministration(
          userId,
          path[0] as AdminListKind,
          Object.fromEntries(url.searchParams),
        ),
      );
    if (path.length === 2)
      return json(
        await administrationRecord(userId, path[0] as AdminListKind, path[1]),
      );
    throw new AccessError(apiMessages.routeNotFound, 404);
  }
  if (request.method === "POST") {
    if (request.headers.origin !== new URL(process.env.AUTH_URL!).origin)
      throw new AccessError(apiMessages.originDenied);
    const body = await readJsonBody(request, request.headers["content-type"]);
    if (path.length === 1 && path[0] === "roles") return json(await createRole(userId, body));
    if (path.length === 2 && path[0] === "roles") return json(await updateRole(userId, path[1], body));
    if (path.length === 3 && path[0] === "roles" && path[2] === "users") return json(await changeRoleUser(userId, path[1], body));
    if (path.length === 1 && path[0] === "invitations")
      return json(await inviteUser(userId, body));
    if (
      path.length === 3 &&
      path[0] === "invitations" &&
      (path[2] === "resend" || path[2] === "revoke")
    )
      return json(await changeInvitation(userId, path[1], path[2]));
    if (path.length === 2 && path[0] === "users")
      return json(await updateUserAccess(userId, path[1], body));
  }
  if (request.method === "DELETE" && path.length === 2 && path[0] === "roles") {
    if (request.headers.origin !== new URL(process.env.AUTH_URL!).origin)
      throw new AccessError(apiMessages.originDenied);
    return json(await deleteRole(userId, path[1]));
  }
  throw new AccessError(apiMessages.routeNotFound, 404);
}
