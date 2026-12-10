import type { IncomingMessage } from "node:http";
import { db } from "../lib/db.ts";
import { requirePermission } from "../lib/access.ts";
import { inviteUser, changeInvitation, updateUserAccess } from "../lib/administration.ts";
import { AccessError } from "../lib/errors.ts";
import { roleDefinitions } from "../lib/roles.ts";
import { listAdministration, administrationRecord, adminListKinds, type AdminListKind } from "../lib/admin-queries.ts";
import { readJsonBody } from "../lib/json-body.ts";

const json = (body: unknown) => Response.json(body, { headers: { "Cache-Control": "private, no-store" } });
const segments = (url: URL) => url.pathname.slice("/v1/admin".length).split("/").filter(Boolean).map(decodeURIComponent);

export async function adminRoute(request: IncomingMessage, url: URL, userId: string) {
  const path = segments(url);
  await requirePermission(db, userId, "admin.manage");
  if (request.method === "GET") {
    if (path.length === 1 && path[0] === "roles") return json(roleDefinitions);
    if (!adminListKinds.includes(path[0] as AdminListKind)) throw new AccessError("Not found.", 404);
    if (path.length === 1) return json(await listAdministration(userId, path[0] as AdminListKind, Object.fromEntries(url.searchParams)));
    if (path.length === 2) return json(await administrationRecord(userId, path[0] as AdminListKind, path[1]));
    throw new AccessError("Not found.", 404);
  }
  if (request.method === "POST") {
    if (request.headers.origin !== new URL(process.env.AUTH_URL!).origin) throw new AccessError("Request origin denied.");
    const body = await readJsonBody(request, request.headers["content-type"]);
    if (path.length === 1 && path[0] === "invitations") return json(await inviteUser(userId, body));
    if (path.length === 3 && path[0] === "invitations" && (path[2] === "resend" || path[2] === "revoke")) return json(await changeInvitation(userId, path[1], path[2]));
    if (path.length === 2 && path[0] === "users") return json(await updateUserAccess(userId, path[1], body));
  }
  throw new AccessError("Not found.", 404);
}
