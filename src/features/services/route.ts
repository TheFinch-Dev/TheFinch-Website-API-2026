import type { IncomingMessage } from "node:http";
import { readJsonBody } from "../../lib/json-body.ts";
import { AccessError } from "../../lib/errors.ts";
import { messages as m } from "../../lib/messages.ts";
import {
  listServices,
  getService,
  saveService,
  previewService,
  publishService,
  publishedService,
  listServiceTypes,
  getServiceNavigation,
  updateServiceSettings,
  createServiceNavigationGroup,
  updateServiceNavigationGroup,
  createServiceNavigationItem,
  updateServiceNavigationItem,
} from "./service.ts";
import { saveServiceType, deleteServiceTypes } from "./service-types.ts";
import { listDesigns } from "../blog-posts/blog-designs.ts";
import { previewHtml, previewImport } from "../blog-posts/blog-import.ts";

export async function servicesRoute(
  request: IncomingMessage,
  url: URL,
  userId: string,
) {
  const path = url.pathname
    .slice("/v1/services".length)
    .split("/")
    .filter(Boolean);
  if (
    path.length > 3 ||
    path.some((part) => part.length > 191 || !/^[a-zA-Z0-9-]+$/.test(part))
  )
    throw new AccessError(m.notFound, 404);
  if (
    request.method !== "GET" &&
    request.headers.origin !== process.env.AUTH_URL
  )
    throw new AccessError(m.originDenied, 403);
  const body = () =>
    readJsonBody(
      request.iterator({ destroyOnReturn: false }),
      request.headers["content-type"],
      262144,
    );
  if (request.method === "GET" && path.length === 1 && path[0] === "types")
    return { status: 200, body: await listServiceTypes(userId) };
  if (request.method === "POST" && path.length === 1 && path[0] === "types")
    return {
      status: 201,
      body: await saveServiceType(userId, undefined, await body()),
    };
  if (
    request.method === "POST" &&
    path.length === 2 &&
    path[0] === "types" &&
    path[1] === "bulk-delete"
  )
    return {
      status: 200,
      body: await deleteServiceTypes(userId, await body()),
    };
  if (request.method === "PUT" && path.length === 2 && path[0] === "types")
    return {
      status: 200,
      body: await saveServiceType(userId, path[1], await body()),
    };
  if (request.method === "GET" && path.length === 1 && path[0] === "navigation")
    return { status: 200, body: await getServiceNavigation(userId) };
  if (
    request.method === "POST" &&
    path.length === 2 &&
    path[0] === "navigation" &&
    path[1] === "groups"
  )
    return {
      status: 201,
      body: await createServiceNavigationGroup(userId, await body()),
    };
  if (
    request.method === "POST" &&
    path.length === 2 &&
    path[0] === "navigation" &&
    path[1] === "items"
  )
    return {
      status: 201,
      body: await createServiceNavigationItem(userId, await body()),
    };
  if (
    request.method === "PUT" &&
    path.length === 3 &&
    path[0] === "navigation" &&
    path[1] === "groups"
  )
    return {
      status: 200,
      body: await updateServiceNavigationGroup(userId, path[2], await body()),
    };
  if (
    request.method === "PUT" &&
    path.length === 3 &&
    path[0] === "navigation" &&
    path[1] === "items"
  )
    return {
      status: 200,
      body: await updateServiceNavigationItem(userId, path[2], await body()),
    };
  if (request.method === "PUT" && path.length === 2 && path[1] === "settings")
    return {
      status: 200,
      body: await updateServiceSettings(userId, path[0], await body()),
    };
  if (request.method === "GET" && path[0] === "designs" && path.length === 1) {
    await listDesigns(userId, { page: 1 });
    return { status: 200, body: { items: [] } };
  }
  if (
    request.method === "POST" &&
    path.length === 1 &&
    path[0] === "import-preview"
  )
    return { status: 200, body: await previewImport(userId, await body()) };
  if (
    request.method === "POST" &&
    path.length === 1 &&
    path[0] === "html-preview"
  )
    return { status: 200, body: await previewHtml(userId, await body()) };
  if (request.method === "POST" && path[0] === "preview" && path.length === 1)
    return { status: 200, body: await previewService(userId, await body()) };
  if (request.method === "GET" && path.length === 2 && path[1] === "published")
    return { status: 200, body: await publishedService(userId, path[0]) };
  if (request.method === "POST" && path.length === 2 && path[1] === "publish")
    return {
      status: 200,
      body: await publishService(userId, path[0], await body()),
    };
  if (request.method === "GET" && path.length <= 1)
    return {
      status: 200,
      body: path[0]
        ? await getService(userId, path[0])
        : await listServices(userId, Object.fromEntries(url.searchParams)),
    };
  if (request.method === "POST" && !path.length)
    return {
      status: 201,
      body: await saveService(userId, undefined, await body()),
    };
  if (request.method === "PUT" && path.length === 1)
    return {
      status: 200,
      body: await saveService(userId, path[0], await body()),
    };
  throw new AccessError(m.method, 405);
}
